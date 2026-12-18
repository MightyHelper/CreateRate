import { addPlantConstraint, createPlant, resourceKey } from "../plant.ts";
import type { Plant, PlantConnection, PortRef, Resource } from "../plant.ts";
import { ingredientAccepts, ingredientConnectionAccepts, recipeOutputPorts } from "../recipe-queries.ts";
import type { Ingredient, Recipe } from "../recipes.ts";
import { calculateTiming, requiredOperatingConditions } from "../timing.ts";
import { byproductPrefix, defaultRecipeRpm, defaultRecipeStackSize, generatedByproductSinkId, isGeneratedByproductOutlet, isGeneratedOperatingConstraint, operatingPrefix } from "./recipe-defaults.ts";

const chainComponentLimit = 250;

class RecipeChainTooLarge extends Error {}

type Producer = { recipe: Recipe; resource: Resource; timed: boolean };
type Swap = { output: PlantConnection; componentIds: Set<string>; connectionIds: Set<string> };
type SwapAssessment = { reason: string } | { resource: Resource; recipes: Recipe[]; branch: Swap };
type Path = { resources: Set<string>; recipes: Set<string> };

export function createRecipeChainPlanner(recipes: Recipe[]) {
  const byItem = new Map<string, Producer[]>();
  const defaults = new Map<string, Producer>();
  for (const recipe of recipes) {
    let timed = true;
    try { calculateTiming(recipe, defaultRecipeRpm, defaultRecipeStackSize); }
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

  function preferredProducer(target: Resource, choices: Producer[]) {
    if (choices.length < 2) return choices[0];
    const key = resourceKey(target);
    const cached = defaults.get(key);
    if (cached) return cached;
    const port: PortRef = { componentId: "target", direction: "input", resource: target };
    let index = 0;
    const ranked = [...choices].sort((a, b) => Number(b.timed) - Number(a.timed));
    let preferred: Producer | undefined;
    for (const choice of ranked) {
      if (preferred?.timed && !choice.timed) break;
      try {
        const { plant } = grow(port, (prefix) => `${prefix}-${++index}`, emptyPath(), choice.recipe.id);
        preferred ??= choice;
        if (!plant.components.some((component) => component.kind === "supply" && ingredientAccepts(component.resource, target))) {
          preferred = choice;
          break;
        }
      } catch (error) {
        if (!(error instanceof RecipeChainTooLarge)) throw error;
      }
    }
    preferred ??= ranked[0];
    defaults.set(key, preferred);
    return preferred;
  }

  function alternatives(resource: Resource) {
    const choices = producers(resource);
    const preferred = preferredProducer(resource, choices);
    return preferred ? [preferred, ...choices.filter((choice) => choice !== preferred)].map(({ recipe }) => recipe) : [];
  }

  function build(target: Resource, perMinute: number, createId: (prefix: string) => string, recipeId?: string) {
    if (!Number.isFinite(perMinute) || perMinute <= 0) throw new Error("Target rate must be greater than zero");
    const demand: PortRef = { componentId: createId("sink"), direction: "input", resource: target };
    const chain = grow(demand, createId, emptyPath(), recipeId ?? preferredProducer(target, producers(target))?.recipe.id);
    chain.plant.components.push({ id: demand.componentId, kind: "demand", resource: target });
    chain.depths.set(demand.componentId, -1);
    chain.plant = addPlantConstraint(chain.plant, {
      id: createId("constraint"), target: { kind: "port-rate", port: demand }, kind: "bound", relation: "equals", value: perMinute,
    });
    return { ...chain, targetId: demand.componentId };
  }

  function assessSwap(plant: Plant, processId: string): SwapAssessment | undefined {
    const current = plant.components.find(({ id }) => id === processId);
    if (current?.kind !== "process") return undefined;
    const outlets = plant.connections.filter(({ from }) => from.componentId === processId);
    const primary = outlets.filter(({ secondary }) => !secondary);
    const candidates = primary.length === 1 ? primary : outlets;
    for (const output of candidates) {
      const resource = output.from.resource;
      const path = downstreamPath(plant, output.to.componentId);
      const recipes = producers(resource, undefined, path)
        .filter(({ recipe }) => recipe.id !== current.recipeId && !path.recipes.has(recipe.id))
        .map(({ recipe }) => recipe);
      if (!recipes.length) continue;
      if (primary.length !== 1) return { reason: "The branch needs one primary output." };
      const branch = inspectBranch(plant, output);
      return "reason" in branch ? branch : { resource, recipes, branch };
    }
    return undefined;
  }

  function swapOptions(plant: Plant, processId: string) {
    const assessment = assessSwap(plant, processId);
    if (!assessment || "reason" in assessment) return assessment;
    return { resource: assessment.resource, recipes: assessment.recipes };
  }

  function swap(plant: Plant, processId: string, recipeId: string, createId: (prefix: string) => string) {
    const assessment = assessSwap(plant, processId);
    if (!assessment) throw new Error("No alternative recipe is available here");
    if ("reason" in assessment) throw new Error(assessment.reason);
    if (!assessment.recipes.some(({ id }) => id === recipeId)) throw new Error("This recipe is not available as a replacement");
    const { branch } = assessment;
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

  function inspectBranch(plant: Plant, output: PlantConnection): Swap | { reason: string } {
    const components = new Map(plant.components.map((component) => [component.id, component]));
    const componentIds = new Set<string>();
    const connectionIds = new Set<string>();
    function visit(id: string, outgoing: PlantConnection): boolean {
      if (componentIds.has(id)) return false;
      const component = components.get(id);
      if (!component || (component.kind !== "process" && component.kind !== "supply")) return false;
      componentIds.add(id);
      for (const edge of plant.connections) {
        if (edge.from.componentId === id && edge.id !== outgoing.id) {
          const sink = components.get(edge.to.componentId);
          if (!isGeneratedByproductOutlet(edge) ||
            resourceKey(edge.from.resource) === resourceKey(outgoing.from.resource) ||
            sink?.kind !== "demand" || componentIds.has(sink.id) ||
            plant.connections.some((other) => other.id !== edge.id && other.to.componentId === sink.id)) return false;
          componentIds.add(sink.id);
          connectionIds.add(edge.id);
        }
        if (edge.to.componentId === id) {
          connectionIds.add(edge.id);
          if (!visit(edge.from.componentId, edge)) return false;
        }
      }
      return true;
    }
    if (!visit(output.from.componentId, output) || componentIds.has(output.to.componentId)) {
      return { reason: "The upstream branch isn't exclusive to this output." };
    }
    for (const constraint of plant.constraints) {
      const { target } = constraint;
      if (target.kind === "connection-rate") {
        if (!connectionIds.has(target.connectionId)) continue;
        return { reason: "The branch has a custom flow constraint." };
      }
      const id = target.kind === "port-rate" ? target.port.componentId : target.componentId;
      if (!componentIds.has(id)) continue;
      if (!isGeneratedOperatingConstraint(constraint)) {
        return { reason: "The branch has a custom constraint." };
      }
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
      if (plant.components.length >= chainComponentLimit) throw new RecipeChainTooLarge(`Recipe chain exceeds ${chainComponentLimit} nodes; choose a different recipe`);
      plant.components.push(component);
      depths.set(component.id, depth);
    };
    const connect = (id: string, resource: Resource, to: PortRef, connectionId = createId("flow"), secondary?: true) => {
      plant.connections.push({ id: connectionId, from: { componentId: id, direction: "output", resource }, to, ...(secondary ? { secondary } : {}) });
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
      connect(id, resource, to, edge?.id);
      const path = {
        resources: new Set([...ancestors.resources, key, resourceKey(resource)]),
        recipes: new Set([...ancestors.recipes, recipe.id]),
      };
      for (const condition of requiredOperatingConditions(recipe)) {
        plant.constraints.push({
          id: createId(operatingPrefix), kind: "bound", relation: "equals",
          target: { kind: condition === "rpm" ? "rpm" : "stack-size", componentId: id },
          value: condition === "rpm" ? defaultRecipeRpm : defaultRecipeStackSize,
        });
      }
      for (const input of recipe.inputs) {
        const { type, id: inputId, alternatives, nbt } = input;
        const inputResource = { type, id: inputId, ...(alternatives ? { alternatives } : {}), ...(nbt ? { nbt } : {}) };
        expand({ componentId: id, direction: "input", resource: inputResource }, depth + 1, path, recipe.inputs);
      }
      for (const output of recipeOutputPorts(recipe)) {
        if (resourceKey(output.resource) === resourceKey(resource)) continue;
        const connectionId = createId(byproductPrefix);
        const sink = generatedByproductSinkId(connectionId);
        add({ id: sink, kind: "demand", resource: output.resource }, depth - 1);
        connect(id, output.resource, { componentId: sink, direction: "input", resource: output.resource }, connectionId, true);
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
