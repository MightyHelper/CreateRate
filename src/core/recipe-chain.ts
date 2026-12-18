import { addPlantConstraint, createPlant, resourceKey } from "../plant.ts";
import type { Plant, PlantConnection, PortRef, Resource } from "../plant.ts";
import { ingredientConnectionAccepts, recipeOutputPorts } from "../recipe-queries.ts";
import type { Ingredient, Recipe } from "../recipes.ts";
import { calculateTiming, requiredOperatingConditions } from "../timing.ts";

const chainRpm = 256;
const chainStackSize = 1;
const chainComponentLimit = 250;

type Producer = { recipe: Recipe; resource: Resource; timed: boolean };
type Swap = { output: PlantConnection; componentIds: Set<string>; connectionIds: Set<string> };
type Path = { resources: Set<string>; recipes: Set<string> };

export function createRecipeChainPlanner(recipes: Recipe[]) {
  const byItem = new Map<string, Producer[]>();
  for (const recipe of recipes) {
    let timed = true;
    try { calculateTiming(recipe, chainRpm, chainStackSize); }
    catch { timed = false; }
    for (const { resource, amount } of recipeOutputPorts(recipe)) {
      if (!(amount > 0)) continue;
      const key = `${resource.type}:${resource.id}`;
      const entries = byItem.get(key) ?? [];
      entries.push({ recipe, resource, timed });
      byItem.set(key, entries);
    }
  }

  function producers(resource: Resource, inputs?: Ingredient[], path: Path = emptyPath()) {
    const key = resourceKey(resource);
    const ids = inputs ? new Set([resource.id, ...(resource.alternatives ?? [])]) : [resource.id];
    const matches = [...ids].flatMap((id) => byItem.get(`${resource.type}:${id}`) ?? [])
      .filter((entry) => inputs ? ingredientConnectionAccepts(inputs, resource, entry.resource) : resourceKey(entry.resource) === key);
    const loops = (entry: Producer) => entry.recipe.inputs.some((input) =>
      [entry.resource, resource].some((output) => ingredientConnectionAccepts(entry.recipe.inputs, input, output)) ||
      path.resources.has(resourceKey(input)));
    return matches.sort((a, b) =>
      Number(loops(a)) - Number(loops(b)) ||
      Number(a.recipe.conditional === true) - Number(b.recipe.conditional === true) ||
      Number(b.timed) - Number(a.timed) ||
      Number(resourceKey(b.recipe.output) === resourceKey(b.resource)) - Number(resourceKey(a.recipe.output) === resourceKey(a.resource)) ||
      a.recipe.inputs.length - b.recipe.inputs.length ||
      a.recipe.id.localeCompare(b.recipe.id));
  }

  function alternatives(resource: Resource) {
    return producers(resource).map(({ recipe }) => recipe);
  }

  function build(target: Resource, perMinute: number, createId: (prefix: string) => string, recipeId?: string) {
    if (!Number.isFinite(perMinute) || perMinute <= 0) throw new Error("Target rate must be greater than zero");
    const demand: PortRef = { componentId: createId("sink"), direction: "input", resource: target };
    const chain = grow(demand, createId, emptyPath(), recipeId);
    chain.plant.components.push({ id: demand.componentId, kind: "demand", resource: target });
    chain.depths.set(demand.componentId, -1);
    chain.plant = addPlantConstraint(chain.plant, {
      id: createId("constraint"), target: { kind: "port-rate", port: demand }, kind: "bound", relation: "equals", value: perMinute,
    });
    return { ...chain, targetId: demand.componentId };
  }

  function swapOptions(plant: Plant, processId: string, branch = inspectBranch(plant, processId)) {
    if (!branch) return undefined;
    const current = plant.components.find(({ id }) => id === processId);
    const path = downstreamPath(plant, branch.output.to.componentId);
    const options = producers(branch.output.from.resource, undefined, path)
      .filter(({ recipe }) => current?.kind === "process" && recipe.id !== current.recipeId && !path.recipes.has(recipe.id))
      .map(({ recipe }) => recipe);
    return options.length ? { resource: branch.output.from.resource, recipes: options } : undefined;
  }

  function swap(plant: Plant, processId: string, recipeId: string, createId: (prefix: string) => string) {
    const branch = inspectBranch(plant, processId);
    if (!branch || !swapOptions(plant, processId, branch)?.recipes.some(({ id }) => id === recipeId)) {
      throw new Error("This branch cannot be swapped without changing other flows or constraints");
    }
    const chain = grow(branch.output.to, createId, downstreamPath(plant, branch.output.to.componentId), recipeId, branch.output);
    const next = {
      ...plant,
      components: [...plant.components.filter(({ id }) => !branch.componentIds.has(id)), ...chain.plant.components],
      connections: [...plant.connections.filter(({ id }) => !branch.connectionIds.has(id) && id !== branch.output.id), ...chain.plant.connections],
      constraints: [...plant.constraints.filter(({ target }) =>
        target.kind === "connection-rate" ? !branch.connectionIds.has(target.connectionId) :
          !branch.componentIds.has(target.kind === "port-rate" ? target.port.componentId : target.componentId)), ...chain.plant.constraints],
    };
    return { ...chain, plant: next, removedComponentIds: branch.componentIds };
  }

  function inspectBranch(plant: Plant, processId: string): Swap | undefined {
    const components = new Map(plant.components.map((component) => [component.id, component]));
    if (components.get(processId)?.kind !== "process") return undefined;
    const outputs = plant.connections.filter(({ from, secondary }) => from.componentId === processId && !secondary);
    if (outputs.length !== 1) return undefined;
    const output = outputs[0];
    const componentIds = new Set<string>();
    const connectionIds = new Set<string>();
    function visit(id: string, outgoingId: string): boolean {
      if (componentIds.has(id)) return false;
      const component = components.get(id);
      if (!component || (component.kind !== "process" && component.kind !== "supply")) return false;
      componentIds.add(id);
      for (const edge of plant.connections) {
        if (edge.from.componentId === id && edge.id !== outgoingId) {
          const sink = components.get(edge.to.componentId);
          if (!edge.secondary || sink?.kind !== "demand" || componentIds.has(sink.id) ||
            plant.connections.some((other) => other.id !== edge.id && other.to.componentId === sink.id)) return false;
          componentIds.add(sink.id);
          connectionIds.add(edge.id);
        }
        if (edge.to.componentId === id) {
          connectionIds.add(edge.id);
          if (!visit(edge.from.componentId, edge.id)) return false;
        }
      }
      return true;
    }
    if (!visit(processId, output.id) || componentIds.has(output.to.componentId)) return undefined;
    for (const constraint of plant.constraints) {
      const { kind, target } = constraint;
      if (target.kind === "connection-rate") {
        if (connectionIds.has(target.connectionId)) return undefined;
        continue;
      }
      const id = target.kind === "port-rate" ? target.port.componentId : target.componentId;
      if (!componentIds.has(id)) continue;
      if (kind !== "bound" || constraint.relation !== "equals" ||
        !(target.kind === "rpm" && constraint.value === chainRpm || target.kind === "stack-size" && constraint.value === chainStackSize)) return undefined;
    }
    return { output, componentIds, connectionIds };
  }

  function downstreamPath(plant: Plant, start: string): Path {
    const path = emptyPath();
    const visited = new Set<string>();
    const pending = [start];
    while (pending.length) {
      const id = pending.pop()!;
      if (visited.has(id)) continue;
      visited.add(id);
      const component = plant.components.find((node) => node.id === id);
      if (component?.kind === "process") path.recipes.add(component.recipeId);
      for (const { from, to, secondary } of plant.connections) {
        if (from.componentId !== id || secondary) continue;
        path.resources.add(resourceKey(from.resource));
        pending.push(to.componentId);
      }
    }
    return path;
  }

  function grow(target: PortRef, createId: (prefix: string) => string, path: Path, recipeId?: string, replacement?: PlantConnection) {
    const plant = createPlant("recipe-chain");
    const depths = new Map<string, number>();
    const cycleInputs = new Set<string>();
    const add = (component: Plant["components"][number], depth: number) => {
      if (plant.components.length >= chainComponentLimit) throw new Error(`Recipe chain exceeds ${chainComponentLimit} nodes; choose a different recipe`);
      plant.components.push(component);
      depths.set(component.id, depth);
    };
    const connect = (id: string, resource: Resource, to: PortRef, edge?: PlantConnection, secondary?: true) => {
      plant.connections.push({ id: edge?.id ?? createId("flow"), from: { componentId: id, direction: "output", resource }, to, ...(secondary ? { secondary } : {}) });
    };

    function expand(to: PortRef, depth: number, ancestors: Path, inputs?: Ingredient[], chosen?: string, edge?: PlantConnection): string {
      const wanted = edge?.from.resource ?? to.resource;
      const key = resourceKey(wanted);
      const matches = producers(wanted, edge ? undefined : inputs, ancestors);
      const available = ancestors.resources.has(key) ? [] : matches.filter(({ recipe, resource }) =>
        !ancestors.recipes.has(recipe.id) && !ancestors.resources.has(resourceKey(resource)));
      const producer = chosen === undefined ? available[0] : available.find(({ recipe }) => recipe.id === chosen);
      if (!producer) {
        if (chosen !== undefined) throw new Error(`Recipe ${chosen} cannot produce ${wanted.id} here`);
        if (ancestors.resources.has(key) || matches.length) cycleInputs.add(wanted.id);
        const id = createId("source");
        add({ id, kind: "supply", resource: wanted }, depth);
        connect(id, wanted, to);
        return id;
      }
      const { recipe, resource } = producer;
      const id = createId("process");
      add({ id, kind: "process", recipeId: recipe.id }, depth);
      connect(id, resource, to, edge);
      const path = {
        resources: new Set([...ancestors.resources, key, resourceKey(resource)]),
        recipes: new Set([...ancestors.recipes, recipe.id]),
      };
      for (const condition of requiredOperatingConditions(recipe)) {
        plant.constraints.push({
          id: createId("constraint"), kind: "bound", relation: "equals",
          target: { kind: condition === "rpm" ? "rpm" : "stack-size", componentId: id },
          value: condition === "rpm" ? chainRpm : chainStackSize,
        });
      }
      for (const input of recipe.inputs) {
        const { type, id: inputId, alternatives, nbt } = input;
        const inputResource = { type, id: inputId, ...(alternatives ? { alternatives } : {}), ...(nbt ? { nbt } : {}) };
        expand({ componentId: id, direction: "input", resource: inputResource }, depth + 1, path, recipe.inputs);
      }
      for (const output of recipeOutputPorts(recipe)) {
        if (resourceKey(output.resource) === resourceKey(resource)) continue;
        const sink = createId("sink");
        add({ id: sink, kind: "demand", resource: output.resource }, depth - 1);
        connect(id, output.resource, { componentId: sink, direction: "input", resource: output.resource }, undefined, true);
      }
      return id;
    }

    const rootId = expand(target, 0, path, undefined, recipeId, replacement);
    return { plant, depths, rootId, cycleInputs: [...cycleInputs] };
  }

  return { alternatives, build, swapOptions, swap };
}

function emptyPath(): Path {
  return { resources: new Set(), recipes: new Set() };
}
