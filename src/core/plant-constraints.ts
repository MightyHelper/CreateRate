import { addPlantConstraint, removePlantConstraint, resourceKey } from "../plant.ts";
import type { Plant, PlantComponent, PlantConstraint, PlantQuantityRef, Resource } from "../plant.ts";
import type { Recipe } from "../recipes.ts";
import { requiredOperatingConditions, supportsKineticConstraints } from "../timing.ts";
import { validateConstraintSet } from "./constraint-validation.ts";
import { isGeneratedOperatingConstraint } from "./recipe-defaults.ts";
export { validateConstraintSet } from "./constraint-validation.ts";
import { recipeOutputPorts } from "../recipe-queries.ts";

type Bound = Extract<PlantConstraint, { kind: "bound" }>;

export function constraintTargetsFor(component: PlantComponent, recipe?: Recipe): PlantQuantityRef[] {
  if (component.kind !== "process") {
    if (component.kind === "pool") return (["input", "output"] as const).map((direction) => ({
      kind: "port-rate" as const,
      port: { componentId: component.id, direction, resource: component.resource },
    }));
    return [{ kind: "port-rate", port: { componentId: component.id, direction: component.kind === "supply" ? "output" : "input", resource: component.resource } }];
  }
  const kinetic = !recipe || supportsKineticConstraints(recipe);
  const conditions = recipe ? requiredOperatingConditions(recipe) : [];
  const targets: PlantQuantityRef[] = [
    ...(kinetic ? [{ kind: "rpm" as const, componentId: component.id }] : []),
    { kind: "machine-count", componentId: component.id },
    ...(kinetic ? [{ kind: "stress" as const, componentId: component.id }] : []),
    ...(conditions.includes("stackSize") ? [{ kind: "stack-size" as const, componentId: component.id }] : []),
  ];
  for (const input of recipe?.inputs ?? []) targets.push({ kind: "port-rate", port: { componentId: component.id, direction: "input", resource: input } });
  for (const output of recipeOutputPorts(recipe)) {
    targets.push({ kind: "port-rate", port: { componentId: component.id, direction: "output", resource: output.resource } });
  }
  return targets;
}

export function replacePlantConstraints(plant: Plant, target: PlantQuantityRef, replacements: PlantConstraint[]): Plant {
  let next = plant;
  for (const constraint of plant.constraints.filter((item) => samePlantQuantity(target, item.target))) next = removePlantConstraint(next, constraint.id);
  for (const constraint of replacements) next = addPlantConstraint(next, constraint);
  return next;
}

export function savePlantConstraintSet(plant: Plant, target: PlantQuantityRef, values: {
  exact?: number; minimum?: number; maximum?: number; integer: boolean; powerOfTwo: boolean;
  exactExpression?: string; minimumExpression?: string; maximumExpression?: string;
}, createId: (prefix: string) => string): Plant {
  const integer = values.integer || isDiscretePlantQuantity(target);
  validateConstraintSet(values.exact, values.minimum, values.maximum, integer, values.powerOfTwo);
  const bounds: [Bound["relation"], number | undefined, string | undefined][] = [
    ["equals", values.exact, values.exactExpression],
    ["at-least", values.minimum, values.minimumExpression],
    ["at-most", values.maximum, values.maximumExpression],
  ];
  const desired = [
    ...bounds.flatMap(([relation, value, expression]) => value === undefined ? [] : [{
      kind: "bound" as const, relation, value, ...(expression !== undefined ? { expression } : {}),
    }]),
    ...(integer ? [{ kind: "integer" as const }] : []),
    ...(values.powerOfTwo ? [{ kind: "power-of-two" as const }] : []),
  ];
  const current = plant.constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
  if (current.length === desired.length && desired.every((next) => current.some((constraint) =>
    !isGeneratedOperatingConstraint(constraint) && constraint.kind === next.kind &&
    (next.kind !== "bound" || constraint.kind === "bound" && constraint.relation === next.relation &&
      constraint.value === next.value && constraint.expression === next.expression)))) return plant;
  return replacePlantConstraints(plant, target, desired.map((constraint) => ({ ...constraint, id: createId("constraint"), target })));
}

export function setPlantExactConstraints(plant: Plant, targets: readonly PlantQuantityRef[], exact: number, createId: (prefix: string) => string, exactExpression?: string): Plant {
  return targets.reduce((next, target) => {
    const current = plant.constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
    const bound = (relation: "at-least" | "at-most", stronger: (a: number, b: number) => boolean) => {
      let strongest: Bound | undefined;
      for (const constraint of current) {
        if (constraint.kind !== "bound" || constraint.relation !== relation) continue;
        if (!strongest || stronger(constraint.value, strongest.value) ||
          (constraint.value === strongest.value && !strongest.expression && constraint.expression)) strongest = constraint;
      }
      return strongest;
    };
    const minimum = bound("at-least", (a, b) => a > b);
    const maximum = bound("at-most", (a, b) => a < b);
    return savePlantConstraintSet(next, target, {
      exact, exactExpression,
      minimum: minimum?.value, minimumExpression: minimum?.expression,
      maximum: maximum?.value, maximumExpression: maximum?.expression,
      integer: current.some(({ kind }) => kind === "integer"),
      powerOfTwo: current.some(({ kind }) => kind === "power-of-two"),
    }, createId);
  }, plant);
}

export function isDiscretePlantQuantity(target: PlantQuantityRef): boolean {
  return target.kind === "machine-count" || target.kind === "stack-size";
}

export function samePlantQuantity(a: PlantQuantityRef, b: PlantQuantityRef): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === "port-rate" && b.kind === "port-rate") return a.port.componentId === b.port.componentId && a.port.direction === b.port.direction && resourceKey(a.port.resource) === resourceKey(b.port.resource);
  if (a.kind === "connection-rate" && b.kind === "connection-rate") return a.connectionId === b.connectionId;
  return "componentId" in a && "componentId" in b && a.componentId === b.componentId;
}

export function constraintUnit(target: PlantQuantityRef, plant: Plant): string {
  if (target.kind === "rpm") return "RPM";
  if (target.kind === "machine-count") return "machines";
  if (target.kind === "stack-size") return "items/stack";
  if (target.kind === "stress") return "SU";
  const resource: Resource | undefined = target.kind === "port-rate" ? target.port.resource
    : target.kind === "connection-rate" ? plant.connections.find(({ id }) => id === target.connectionId)?.from.resource
      : undefined;
  return resource?.type === "fluid" ? "mB/min" : "items/min";
}
