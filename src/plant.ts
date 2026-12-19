import type { Ingredient } from "./recipes.ts";
import { canonicalNbt } from "./resource-nbt.ts";

export type Resource = Pick<Ingredient, "type" | "id" | "alternatives" | "nbt">;
export type PortRef = { componentId: string; direction: "input" | "output"; resource: Resource };

export type PlantComponent =
  | { id: string; kind: "process"; recipeId: string }
  | { id: string; kind: "supply"; resource: Resource }
  | { id: string; kind: "demand"; resource: Resource }
  | { id: string; kind: "pool"; resource: Resource };

export type PlantConnection = { id: string; from: PortRef; to: PortRef; secondary?: boolean; channels?: number };
export type PlantQuantityRef =
  | { kind: "port-rate"; port: PortRef }
  | { kind: "connection-rate"; connectionId: string }
  | { kind: "rpm" | "stack-size" | "machine-count" | "stress"; componentId: string };
export type PlantConstraint = {
  id: string;
  target: PlantQuantityRef;
} & (
  | { kind: "bound"; relation: "equals" | "at-least" | "at-most"; value: number; expression?: string }
  | { kind: "integer" | "power-of-two" }
);

export type Plant = {
  id: string;
  components: PlantComponent[];
  connections: PlantConnection[];
  constraints: PlantConstraint[];
};

export function createPlant(id: string): Plant {
  if (!id.trim()) throw new Error("Plant id cannot be empty");
  return { id, components: [], connections: [], constraints: [] };
}

export function addPlantComponent(plant: Plant, component: PlantComponent): Plant {
  if (plant.components.some((existing) => existing.id === component.id)) {
    throw new Error(`Plant component already exists: ${component.id}`);
  }
  return { ...plant, components: [...plant.components, component] };
}

export function removePlantComponent(plant: Plant, componentId: string): Plant {
  const removedConnections = new Set(plant.connections
    .filter((connection) => connection.from.componentId === componentId || connection.to.componentId === componentId)
    .map(({ id }) => id));
  return {
    ...plant,
    components: plant.components.filter((component) => component.id !== componentId),
    connections: plant.connections.filter(({ id }) => !removedConnections.has(id)),
    constraints: plant.constraints.filter((constraint) =>
      !constraintTargets(constraint, componentId) &&
      !(constraint.target.kind === "connection-rate" && removedConnections.has(constraint.target.connectionId))),
  };
}

export function connectPlantPorts(plant: Plant, connection: PlantConnection): Plant {
  validateChannels(connection.channels);
  if (plant.connections.some((existing) => existing.id === connection.id)) {
    throw new Error(`Plant connection already exists: ${connection.id}`);
  }
  if (connection.from.direction !== "output" || connection.to.direction !== "input") {
    throw new Error("Plant connections must go from an output port to an input port");
  }
  const source = plant.components.find(({ id }) => id === connection.from.componentId);
  const target = plant.components.find(({ id }) => id === connection.to.componentId);
  if (!source || !target) {
    throw new Error("Both connected components must exist in the plant");
  }
  if (source.id === target.id && source.kind !== "process") {
    throw new Error("Only a process can connect its output to its own input");
  }
  if (resourceKey(connection.from.resource) !== resourceKey(connection.to.resource) && target?.kind !== "process") {
    throw new Error("Connected ports must carry the same resource");
  }
  return { ...plant, connections: [...plant.connections, connection] };
}

export function togglePlantConnection(plant: Plant, connection: PlantConnection): { plant: Plant; connected: boolean } {
  const samePort = (a: PortRef, b: PortRef) =>
    a.componentId === b.componentId && a.direction === b.direction && resourceKey(a.resource) === resourceKey(b.resource);
  const existing = plant.connections.find((edge) => samePort(edge.from, connection.from) && samePort(edge.to, connection.to));
  return existing
    ? { plant: deletePlantConnection(plant, existing.id), connected: false }
    : { plant: connectPlantPorts(plant, connection), connected: true };
}

export function redirectPlantConnectionTarget(plant: Plant, connectionId: string, target: PortRef): Plant {
  const connection = plant.connections.find(({ id }) => id === connectionId);
  if (!connection) throw new Error(`Unknown plant connection: ${connectionId}`);
  if (target.direction !== "input") throw new Error("A connection target must be an input port");
  if (!plant.components.some(({ id }) => id === target.componentId)) throw new Error("Target component must exist in the plant");
  if (resourceKey(connection.from.resource) !== resourceKey(target.resource)) throw new Error("Connected ports must carry the same resource");
  return {
    ...plant,
    connections: plant.connections.map((current) => current.id === connectionId ? { ...current, to: target } : current),
  };
}

export function disconnectPlantPorts(plant: Plant, connectionId: string): Plant {
  return {
    ...plant,
    connections: plant.connections.filter(({ id }) => id !== connectionId),
    constraints: plant.constraints.filter((constraint) =>
      constraint.target.kind !== "connection-rate" || constraint.target.connectionId !== connectionId),
  };
}

export function deletePlantConnection(plant: Plant, connectionId: string): Plant {
  const connection = plant.connections.find(({ id }) => id === connectionId);
  if (!connection) throw new Error(`Unknown plant connection: ${connectionId}`);
  const source = plant.components.find(({ id }) => id === connection.from.componentId);
  const destinations = plant.connections.filter((candidate) =>
    candidate.from.componentId === connection.from.componentId &&
    candidate.from.direction === connection.from.direction &&
    resourceKey(candidate.from.resource) === resourceKey(connection.from.resource));
  if (source?.kind === "process" && destinations.length <= 1) {
    throw new Error("Cannot delete the only destination of a process output");
  }
  return disconnectPlantPorts(plant, connectionId);
}

export function setPlantConnectionSecondary(plant: Plant, connectionId: string, secondary: boolean): Plant {
  if (!plant.connections.some(({ id }) => id === connectionId)) throw new Error(`Unknown plant connection: ${connectionId}`);
  return {
    ...plant,
    connections: plant.connections.map((connection) => connection.id === connectionId
      ? { ...connection, secondary }
      : connection),
  };
}

export function setPlantConnectionChannels(plant: Plant, connectionId: string, channels?: number): Plant {
  validateChannels(channels);
  if (!plant.connections.some(({ id }) => id === connectionId)) throw new Error(`Unknown plant connection: ${connectionId}`);
  return {
    ...plant,
    connections: plant.connections.map((connection) => {
      if (connection.id !== connectionId) return connection;
      const { channels: _, ...rest } = connection;
      return channels === undefined ? rest : { ...rest, channels };
    }),
  };
}

function validateChannels(channels: number | undefined) {
  if (channels !== undefined && (!Number.isSafeInteger(channels) || channels < 1)) {
    throw new Error("Channels must be a positive whole number");
  }
}

export function addPlantConstraint(plant: Plant, constraint: PlantConstraint): Plant {
  if (plant.constraints.some((existing) => existing.id === constraint.id)) {
    throw new Error(`Plant constraint already exists: ${constraint.id}`);
  }
  validateConstraint(constraint);
  return { ...plant, constraints: [...plant.constraints, constraint] };
}

export function updatePlantConstraint(plant: Plant, constraint: PlantConstraint): Plant {
  if (!plant.constraints.some(({ id }) => id === constraint.id)) {
    throw new Error(`Unknown plant constraint: ${constraint.id}`);
  }
  validateConstraint(constraint);
  return {
    ...plant,
    constraints: plant.constraints.map((existing) => existing.id === constraint.id ? constraint : existing),
  };
}

export function removePlantConstraint(plant: Plant, constraintId: string): Plant {
  return { ...plant, constraints: plant.constraints.filter(({ id }) => id !== constraintId) };
}

export function resourceKey(resource: Resource): string {
  return `${resource.type}:${resource.id}${resource.nbt ? `:${canonicalNbt(resource.nbt)}` : ""}`;
}

function constraintTargets(constraint: PlantConstraint, componentId: string): boolean {
  if (constraint.target.kind === "port-rate") return constraint.target.port.componentId === componentId;
  if (constraint.target.kind === "connection-rate") return false;
  return constraint.target.componentId === componentId;
}

function validateConstraint(constraint: PlantConstraint): void {
  if (constraint.kind !== "bound") return;
  if (!Number.isFinite(constraint.value) || constraint.value < 0) {
    throw new Error("Plant constraint value must be a finite, non-negative number");
  }
}
