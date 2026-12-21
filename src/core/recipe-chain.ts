import { addPlantConstraint, createPlant, resourceKey } from "../plant.ts";
import type { Plant, PlantConnection, PortRef, Resource } from "../plant.ts";
import { strictlyLess } from "../plant-analysis.ts";
import { ingredientAccepts, ingredientConnectionAccepts, ingredientForPort, recipeOutputPorts } from "../recipe-queries.ts";
import type { Ingredient, Recipe } from "../recipes.ts";
import { calculateTiming, requiredOperatingConditions } from "../timing.ts";
import { analyzePlantRates } from "./plant-analysis.ts";
import { byproductPrefix, defaultRecipeRpm, defaultRecipeStackSize, generatedByproductSinkId, isGeneratedByproductOutlet, isGeneratedOperatingConstraint, operatingPrefix } from "./recipe-defaults.ts";

const chainComponentLimit = 250;
const searchDepth = 8;
const searchLimit = 6000;

class RecipeChainTooLarge extends Error {}

type Producer = { recipe: Recipe; resource: Resource; timed: boolean; amount: number; outputCount: number };
export type RecipeChainRoute = { cost: number; nodes: number; searchLimited?: true; cycleStopped?: true; rawResource?: Resource; production?: { producer: Producer; inputs: RecipeChainRoute[]; partial: boolean } };
export type RecipeChainRules = Readonly<Record<string, string | null>>;
type Route = RecipeChainRoute;
type SearchResult = Route | { blocked: Set<string> };
type SearchBudget = { remaining: number };
type RouteSearch = (wanted: Resource, ancestors: Resource[], budget: SearchBudget, parentInputs?: Ingredient[]) => SearchResult;
type Swap = { output: PlantConnection; componentIds: Set<string>; connectionIds: Set<string> };
type SwapAssessment = { reason: string } | { resource: Resource; recipes: Recipe[]; branch: Swap };
type Path = { resources: Map<string, Resource>; recipes: Set<string> };

export function createRecipeChainPlanner(recipes: Recipe[]) {
  const byItem = new Map<string, Producer[]>();
  const defaults = new Map<string, Route>();
  const automaticProducers = new Map<string, Producer[]>();
  for (const recipe of recipes) {
    let timed = true;
    try { calculateTiming(recipe, defaultRecipeRpm, defaultRecipeStackSize); }
    catch { timed = false; }
    const outputs = recipeOutputPorts(recipe);
    for (const { resource, amount } of outputs) {
      if (!(amount > 0)) continue;
      const key = `${resource.type}:${resource.id}`;
      const entries = byItem.get(key) ?? [];
      entries.push({ recipe, resource, timed, amount, outputCount: outputs.length });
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

  function followsPreference(rules: RecipeChainRules, key: string, { recipe, resource }: Producer) {
    return (rules[key] ?? rules[resourceKey(resource)]) === recipe.id;
  }

  function stoppedResource(wanted: Resource, rules: RecipeChainRules, inputs?: Ingredient[]) {
    const rule = rules[resourceKey(wanted)];
    if (rule === null) return wanted;
    if (rule !== undefined || !inputs) return undefined;
    return wanted.alternatives?.map((id) => ({ type: wanted.type, id, ...(wanted.nbt ? { nbt: wanted.nbt } : {}) })).find((resource) =>
      rules[resourceKey(resource)] === null && ingredientConnectionAccepts(inputs, wanted, resource));
  }

  function createRouteSearch(rules: RecipeChainRules, explicit?: Path) {
    const hasRules = Object.keys(rules).length > 0;
    const memo = new Map<string, SearchResult>();
    const producersByPort = explicit ? new Map<string, Producer[]>() : automaticProducers;
    const downstream = explicit ? [...explicit.resources.values()] : [];
    const matchesExplicitPath = (option: Resource) => downstream.some((resource) => ingredientAccepts(option, resource));
    function search(wanted: Resource, ancestors: Resource[], budget: SearchBudget, parentInputs?: Ingredient[]): SearchResult {
      const key = resourceKey(wanted);
      const raw = rawRoute(wanted);
      const stopped = hasRules ? stoppedResource(wanted, rules, parentInputs) : undefined;
      if (stopped) return { ...raw, rawResource: stopped };
      const explicitCycle = matchesExplicitPath(wanted) ? { ...raw, cycleStopped: true as const } : undefined;
      if (explicitCycle && !wanted.alternatives?.length) return explicitCycle;
      const repeated = ancestors.filter((ancestor) => ingredientAccepts(wanted, ancestor)).map(resourceKey);
      const stop: SearchResult = repeated.length ? { blocked: new Set(repeated) } : raw;
      if (repeated.includes(key) && !wanted.alternatives?.length) return stop;
      const input = parentInputs && ingredientForPort(parentInputs, wanted);
      const portKey = JSON.stringify([key, wanted.alternatives, input && [resourceKey(input), input.alternatives]]);
      const memoKey = JSON.stringify([
        portKey, ancestors.map((ancestor) => [resourceKey(ancestor), ancestor.alternatives]), budget.remaining,
      ]);
      const cached = memo.get(memoKey);
      if (cached) return cached;

      const blocked = new Set(repeated);
      let candidates = producersByPort.get(portKey);
      if (!candidates) {
        candidates = producers(wanted, parentInputs, explicit);
        producersByPort.set(portKey, candidates);
      }
      const transformations = new Set<string>();
      const preferred = (producer: Producer) => followsPreference(rules, key, producer);
      const ordered = hasRules ? [...candidates].sort((a, b) => Number(preferred(b)) - Number(preferred(a))) : candidates;
      const choices = ordered.filter((producer) => {
        const { recipe, resource, amount, outputCount, timed } = producer;
        if (explicit?.recipes.has(recipe.id)) return false;
        const outputKey = resourceKey(resource);
        if (rules[outputKey] === null) return false;
        if (matchesExplicitPath(resource) || ancestors.some((ancestor) => resourceKey(ancestor) === outputKey)) {
          blocked.add(outputKey);
          return false;
        }
        if (preferred(producer)) return true;
        if (explicitCycle && recipe.inputs.some((input) =>
          input.amount >= amount && ingredientAccepts(input, resource) && matchesExplicitPath(input))) return false;
        if (recipe.inputs.some((input) => resourceKey(input) === outputKey)) return false;
        const [input] = recipe.inputs;
        if (recipe.inputs.length === 1 && input.amount >= amount && ingredientAccepts(input, resource)) return false;
        const dependencies = ancestors.filter((ancestor) => !explicit?.resources.has(resourceKey(ancestor)) &&
          recipe.inputs.some((input) => resourceKey(input) === resourceKey(ancestor)));
        if (dependencies.length) {
          for (const dependency of dependencies) blocked.add(resourceKey(dependency));
          return false;
        }
        const transformation = JSON.stringify([outputKey, amount, outputCount, recipe.inputs, !ancestors.length && timed]);
        if (transformations.has(transformation)) return false;
        transformations.add(transformation);
        return true;
      });
      const limited: Route = { ...raw, cost: 2 * raw.cost, searchLimited: true };
      const count = ancestors.length < searchDepth ? Math.min(budget.remaining, choices.length) : 0;
      let best: Route | undefined;
      let bestUntimed: Route | undefined;
      let bestPartial: Route | undefined;
      let bestPreferred: Route | undefined;
      for (const [index, producer] of choices.slice(0, count).entries()) {
        const { recipe, resource, amount, timed, outputCount } = producer;
        const outputKey = resourceKey(resource);
        const usePreference = preferred(producer);
        budget.remaining--;
        const share = Math.floor(budget.remaining / (count - index));
        const upstreamBudget = { remaining: share };
        const branches = searchInputs(search, recipe.inputs, [...ancestors, resource], upstreamBudget);
        const inputs = usePreference ? branches.map((result, index) =>
          "blocked" in result ? { ...rawRoute(recipe.inputs[index]), cycleStopped: true as const } : result) : branches;
        budget.remaining -= share - upstreamBudget.remaining;
        if (!inputs.every((input): input is Route => !("blocked" in input))) {
          for (const input of inputs) if ("blocked" in input) {
            for (const dependency of input.blocked) if (dependency !== outputKey) blocked.add(dependency);
          }
          continue;
        }
        const nodes = outputCount + inputs.reduce((sum, input) => sum + input.nodes, 0);
        if (nodes > chainComponentLimit) continue;
        const byproduct = outputKey !== resourceKey(recipe.output);
        const cost = (inputs.reduce((sum, input, index) => sum + input.cost * recipe.inputs[index].amount, 0) + 0.1) / amount;
        if (!usePreference && ancestors.length && byproduct && cost > raw.cost) continue;
        const partial = inputs.some(isPartial);
        const route = { cost, nodes, production: { producer, inputs, partial } };
        if (usePreference) {
          if (!bestPreferred || cost < bestPreferred.cost) bestPreferred = route;
        } else if (explicit && !partial) {
          const result = bestPreferred ?? route;
          memo.set(memoKey, result);
          return result;
        } else if (partial) {
          if (!bestPartial || cost < bestPartial.cost) bestPartial = route;
        } else if (!ancestors.length && !timed) {
          if (!bestUntimed || cost < bestUntimed.cost) bestUntimed = route;
        } else if (!best || cost < best.cost) {
          best = route;
        }
      }
      const acceptableRaw = ancestors.length && wanted.id.startsWith("#") && !blocked.size;
      const automatic = best ?? bestUntimed ?? bestPartial;
      const result = bestPreferred ?? (acceptableRaw && (!automatic || automatic.cost > raw.cost) && count === choices.length
        ? raw
        : automatic ?? (count < choices.length && explicitCycle ? limited
          : explicitCycle ?? (blocked.size ? { blocked } : count < choices.length ? limited : raw)));
      memo.set(memoKey, result);
      return result;
    }
    return search;
  }

  function defaultRoute(target: Resource, rules: RecipeChainRules = {}) {
    const targetKey = resourceKey(target);
    const cacheable = !Object.keys(rules).length;
    const cached = cacheable && defaults.get(targetKey);
    if (cached) return cached;
    const result = createRouteSearch(rules)(target, [], { remaining: searchLimit });
    const route = "blocked" in result ? { cost: 1, nodes: 1 } : result;
    if (cacheable) defaults.set(targetKey, route);
    return route;
  }

  function alternatives(resource: Resource, route = defaultRoute(resource)) {
    const choices = producers(resource);
    const preferred = route.production?.producer;
    const ordered = preferred ? [preferred, ...choices.filter((choice) => choice !== preferred)] : choices;
    return ordered.map(({ recipe }) => recipe);
  }

  function build(target: Resource, perMinute: number, createId: (prefix: string) => string, recipeId?: string, automaticRoute?: RecipeChainRoute, rules: RecipeChainRules = {}) {
    if (!Number.isFinite(perMinute) || perMinute <= 0) throw new Error("Target rate must be greater than zero");
    const demand: PortRef = { componentId: createId("sink"), direction: "input", resource: target };
    const chain = grow(demand, createId, emptyPath(), rules, recipeId, undefined, recipeId === undefined ? automaticRoute ?? defaultRoute(target, rules) : undefined);
    chain.plant.components.push({ id: demand.componentId, kind: "demand", resource: target });
    chain.depths.set(demand.componentId, -1);
    chain.plant = addPlantConstraint(chain.plant, {
      id: createId("constraint"), target: { kind: "port-rate", port: demand }, kind: "bound", relation: "equals", value: perMinute,
    });
    const pooled = poolSharedFlows(chain.plant, chain.depths, demand.componentId, createId, chain.recipes, rules);
    const supplied = new Set(pooled.plant.components.flatMap((component) => component.kind === "supply" ? [component.resource.id] : []));
    return {
      ...pooled, rootId: chain.rootId, targetId: demand.componentId,
      cycleInputs: chain.cycleInputs.filter((id) => supplied.has(id)),
      searchLimitedInputs: chain.searchLimitedInputs.filter((id) => supplied.has(id)),
    };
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

  function stopOptions(plant: Plant, processId: string) {
    if (!plant.components.some(({ id, kind }) => id === processId && kind === "process")) return undefined;
    const primary = plant.connections.filter(({ from, secondary }) => from.componentId === processId && !secondary);
    return primary.length === 1 ? inspectBranch(plant, primary[0]) : undefined;
  }

  function stop(plant: Plant, processId: string, createId: (prefix: string) => string) {
    const branch = stopOptions(plant, processId);
    if (!branch) throw new Error("The branch needs one primary output.");
    if ("reason" in branch) throw new Error(branch.reason);
    return replaceBranch(plant, branch, createId, {}, undefined, rawRoute(branch.output.from.resource));
  }

  function swap(plant: Plant, processId: string, recipeId: string, createId: (prefix: string) => string, rules: RecipeChainRules = {}) {
    const assessment = assessSwap(plant, processId);
    if (!assessment) throw new Error("No alternative recipe is available here");
    if ("reason" in assessment) throw new Error(assessment.reason);
    if (!assessment.recipes.some(({ id }) => id === recipeId)) throw new Error("This recipe is not available as a replacement");
    return replaceBranch(plant, assessment.branch, createId, rules, recipeId);
  }

  function replaceBranch(plant: Plant, branch: Swap, createId: (prefix: string) => string, rules: RecipeChainRules, recipeId?: string, route?: Route) {
    const chain = grow(branch.output.to, createId, downstreamPath(plant, branch.output.to.componentId), rules, recipeId, branch.output, route);
    const next = {
      ...plant,
      components: [...plant.components.filter(({ id }) => !branch.componentIds.has(id)), ...chain.plant.components],
      connections: [...plant.connections.filter(({ id }) => !branch.connectionIds.has(id) && id !== branch.output.id), ...chain.plant.connections],
      constraints: [...plant.constraints.filter(({ target }) =>
        target.kind === "connection-rate" ? !branch.connectionIds.has(target.connectionId) :
          !branch.componentIds.has(target.kind === "port-rate" ? target.port.componentId : target.componentId)), ...chain.plant.constraints],
    };
    return {
      plant: next, depths: chain.depths, rootId: chain.rootId, removedComponentIds: branch.componentIds,
      cycleInputs: chain.cycleInputs, searchLimitedInputs: chain.searchLimitedInputs,
    };
  }

  function inspectBranch(plant: Plant, output: PlantConnection): Swap | { reason: string } {
    const components = new Map(plant.components.map((component) => [component.id, component]));
    const incoming = new Map<string, PlantConnection[]>();
    const outgoing = new Map<string, PlantConnection[]>();
    for (const edge of plant.connections) {
      const inlets = incoming.get(edge.to.componentId) ?? [];
      const outlets = outgoing.get(edge.from.componentId) ?? [];
      inlets.push(edge);
      outlets.push(edge);
      incoming.set(edge.to.componentId, inlets);
      outgoing.set(edge.from.componentId, outlets);
    }
    const componentIds = new Set<string>();
    const connectionIds = new Set<string>();
    function visit(id: string): boolean {
      if (componentIds.has(id)) return true;
      const component = components.get(id);
      if (!component || component.kind === "demand") return false;
      componentIds.add(id);
      return (incoming.get(id) ?? []).every(({ from }) => visit(from.componentId));
    }
    const notExclusive = { reason: "The upstream branch isn't exclusive to this output." };
    if (!visit(output.from.componentId) || componentIds.has(output.to.componentId)) return notExclusive;

    const isExclusiveSink = (edge: PlantConnection) => isGeneratedByproductOutlet(edge) &&
      components.get(edge.to.componentId)?.kind === "demand" && incoming.get(edge.to.componentId)?.length === 1 &&
      !outgoing.has(edge.to.componentId);
    const disposal = new Set<string>();
    for (const id of componentIds) {
      for (const edge of outgoing.get(id) ?? []) {
        const next = edge.to.componentId;
        if (edge.id === output.id || componentIds.has(next)) continue;
        if (isExclusiveSink(edge)) {
          const routed = (outgoing.get(id) ?? []).some((other) => other.id !== edge.id &&
            !other.secondary && resourceKey(other.from.resource) === resourceKey(edge.from.resource));
          if (routed) return notExclusive;
          disposal.add(next);
        } else if (components.get(next)?.kind === "pool") {
          const outlets = outgoing.get(next) ?? [];
          if (!(incoming.get(next) ?? []).every(({ from, secondary, id }) =>
            secondary && id.startsWith(`${byproductPrefix}-`) && componentIds.has(from.componentId)) ||
            !outlets.length || !outlets.every(isExclusiveSink)) return notExclusive;
          disposal.add(next);
          for (const outlet of outlets) disposal.add(outlet.to.componentId);
        } else return notExclusive;
      }
    }
    for (const id of disposal) componentIds.add(id);
    for (const edge of plant.connections) {
      if (componentIds.has(edge.from.componentId) && componentIds.has(edge.to.componentId)) connectionIds.add(edge.id);
    }
    if (plant.connections.some(({ id, channels }) => channels !== undefined && connectionIds.has(id))) {
      return { reason: "The branch has a channel cap." };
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
      for (const edge of plant.connections) {
        if (edge.from.componentId !== id) continue;
        if (edge.secondary && (!edge.id.startsWith(`${byproductPrefix}-`) || isGeneratedByproductOutlet(edge))) continue;
        if (id !== start || component?.kind !== "pool") path.resources.set(resourceKey(edge.from.resource), edge.from.resource);
        pending.push(edge.to.componentId);
      }
    }
    return path;
  }

  function grow(target: PortRef, createId: (prefix: string) => string, path: Path, rules: RecipeChainRules, recipeId?: string, replacement?: PlantConnection, route?: Route) {
    const plant = createPlant("recipe-chain");
    const recipes = new Map<string, Recipe>();
    const depths = new Map<string, number>();
    const cycleInputs = new Set<string>();
    const searchLimitedInputs = new Set<string>();
    const add = (component: Plant["components"][number], depth: number) => {
      if (plant.components.length >= chainComponentLimit) throw new RecipeChainTooLarge(`Recipe chain exceeds ${chainComponentLimit} nodes; choose a different recipe`);
      plant.components.push(component);
      depths.set(component.id, depth);
    };
    const connect = (id: string, resource: Resource, to: PortRef, connectionId = createId("flow"), options?: Pick<PlantConnection, "secondary" | "channels">) => {
      const { secondary, channels } = options ?? {};
      plant.connections.push({ id: connectionId, from: { componentId: id, direction: "output", resource }, to, ...(secondary ? { secondary } : {}), ...(channels === undefined ? {} : { channels }) });
    };

    function expand(to: PortRef, depth: number, chosen?: string, edge?: PlantConnection, route?: Route): string {
      const wanted = edge?.from.resource ?? to.resource;
      const key = resourceKey(wanted);
      const producer = route?.production?.producer ?? (chosen === undefined || path.resources.has(key) ? undefined :
        producers(wanted).find(({ recipe }) => recipe.id === chosen && !path.recipes.has(recipe.id)));
      if (!producer) {
        if (chosen !== undefined) throw new Error(`Recipe ${chosen} cannot produce ${wanted.id} here`);
        if (route?.cycleStopped) cycleInputs.add(wanted.id);
        if (route?.searchLimited) searchLimitedInputs.add(wanted.id);
        const id = createId("source");
        const resource = route?.rawResource ?? wanted;
        add({ id, kind: "supply", resource }, depth);
        connect(id, resource, to, edge?.id, { channels: edge?.channels });
        return id;
      }
      const { recipe, resource } = producer;
      recipes.set(recipe.id, recipe);
      const id = createId("process");
      add({ id, kind: "process", recipeId: recipe.id }, depth);
      connect(id, resource, to, edge?.id, { channels: edge?.channels });
      for (const condition of requiredOperatingConditions(recipe)) {
        plant.constraints.push({
          id: createId(operatingPrefix), kind: "bound", relation: "equals",
          target: { kind: condition === "rpm" ? "rpm" : "stack-size", componentId: id },
          value: condition === "rpm" ? defaultRecipeRpm : defaultRecipeStackSize,
        });
      }
      const explicit = route ? undefined : {
        resources: new Map(path.resources).set(key, resource),
        recipes: new Set([...path.recipes, recipe.id]),
      };
      const search = explicit && createRouteSearch(rules, explicit);
      const inputRoutes = search ? searchInputs(search, recipe.inputs, [resource], { remaining: searchLimit }) : route?.production?.inputs;
      for (const [index, input] of recipe.inputs.entries()) {
        const { type, id: inputId, alternatives, nbt } = input;
        const inputResource = { type, id: inputId, ...(alternatives ? { alternatives } : {}), ...(nbt ? { nbt } : {}) };
        const result = inputRoutes?.[index];
        if (result && "blocked" in result) cycleInputs.add(input.id);
        expand({ componentId: id, direction: "input", resource: inputResource }, depth + 1, undefined, undefined,
          result && !("blocked" in result) ? result : undefined);
      }
      for (const output of recipeOutputPorts(recipe)) {
        if (resourceKey(output.resource) === resourceKey(resource)) continue;
        const connectionId = createId(byproductPrefix);
        const sink = generatedByproductSinkId(connectionId);
        add({ id: sink, kind: "demand", resource: output.resource }, depth - 1);
        connect(id, output.resource, { componentId: sink, direction: "input", resource: output.resource }, connectionId, { secondary: true });
      }
      return id;
    }

    const rootId = expand(target, 0, recipeId, replacement, route);
    return { plant, depths, rootId, cycleInputs: [...cycleInputs], searchLimitedInputs: [...searchLimitedInputs], recipes };
  }

  return { alternatives, build, swapOptions, swap, stopOptions, stop, defaultRoute, defaultRecipe: (target: Resource) => defaultRoute(target).production?.producer.recipe };
}

function poolSharedFlows(plant: Plant, depths: Map<string, number>, targetId: string, createId: (prefix: string) => string, recipes: Map<string, Recipe>, rules: RecipeChainRules) {
  const priorities = new Map<string, number>();
  for (const edge of plant.connections) {
    const key = resourceKey(edge.from.resource);
    const depth = isGeneratedByproductOutlet(edge) ? Infinity : depths.get(edge.to.componentId)!;
    priorities.set(key, Math.min(priorities.get(key) ?? Infinity, depth));
  }

  for (const [key] of [...priorities].sort((a, b) => a[1] - b[1])) {
    const edges = plant.connections.filter((edge) => resourceKey(edge.from.resource) === key &&
      (!(key in rules) || !isGeneratedByproductOutlet(edge)));
    if (edges.length < 2) continue;
    const primary = edges.filter((edge) => !isGeneratedByproductOutlet(edge));
    const byproducts = edges.filter(isGeneratedByproductOutlet);
    const primaryIds = new Set(primary.map(({ from }) => from.componentId));
    const primaryRoutes = new Set(plant.components.flatMap((node) => primaryIds.has(node.id)
      ? [node.kind === "process" ? node.recipeId : undefined] : []));
    if (primaryRoutes.size > 1) continue;
    const resource = (primary[0] ?? byproducts[0]).from.resource;
    const poolId = createId("pool");
    const port = (componentId: string, direction: PortRef["direction"]): PortRef => ({ componentId, direction, resource });
    const poolInput = port(poolId, "input");
    const poolOutput = port(poolId, "output");
    const edgeIds = new Set(edges.map(({ id }) => id));
    const existing = plant.connections.filter(({ id }) => !edgeIds.has(id));
    const outlets = [...new Map(primary.map(({ id, to }) => [
      JSON.stringify([to.componentId, resourceKey(to.resource)]), { id, from: poolOutput, to },
    ])).values()];
    const recycled = byproducts.map((edge) => ({ ...edge, to: poolInput }));
    const reusedIds = new Set(recycled.map(({ id }) => id));
    let originalRates: Map<string, number> | undefined;
    const tryPool = (main?: PlantConnection, excess = false, reuseByproducts = true) => {
      const connections = [...existing, ...outlets, ...(reuseByproducts ? recycled : byproducts)];
      const components: Plant["components"] = [...plant.components, { id: poolId, kind: "pool", resource }];
      if (main) connections.push({ ...main, id: createId("flow"), to: poolInput });
      if (excess) {
        const edge = createId(byproductPrefix);
        const sink = generatedByproductSinkId(edge);
        components.push({ id: sink, kind: "demand", resource });
        connections.push({ id: edge, from: poolOutput, to: port(sink, "input"), secondary: true });
      }
      const candidate = pruneChain({ ...plant, components, connections }, targetId);
      if (candidate.components.length > chainComponentLimit) return false;
      const inputs = candidate.connections.filter(({ to }) => to.componentId === poolId);
      const outputs = candidate.connections.filter(({ from }) => from.componentId === poolId);
      if (!inputs.length || !outputs.length || (inputs.length === 1 && outputs.length === 1 && (!inputs[0].secondary || excess))) return false;
      const layout = pooledDepths(candidate, targetId);
      if (!layout) return false;
      const analysis = analyzePlantRates(candidate, recipes);
      if (analysis.status !== "balanced" ||
          analysis.portRates.some(({ rate }) => rate.state !== "conflict" && (rate.surplus ?? 0) > 0)) return false;
      if (outlets.length && inputs.some(({ id }) => reusedIds.has(id))) {
        originalRates ??= new Map(analyzePlantRates(plant, recipes).connectionRates.flatMap(({ connectionId, rate }) =>
          rate.state === "derived" || rate.state === "constrained" ? [[connectionId, rate.perMinute]] : []));
        for (const { connectionId, rate } of analysis.connectionRates) {
          if (!reusedIds.has(connectionId)) continue;
          const original = originalRates.get(connectionId);
          if (original === undefined || (rate.state !== "derived" && rate.state !== "constrained") ||
              strictlyLess(original, rate.perMinute)) return false;
        }
      }
      plant = candidate;
      depths = layout;
      return true;
    };
    if (primary.length && byproducts.length && tryPool()) continue;
    if (primary.some((edge) => tryPool(edge))) continue;
    if (byproducts.length && primary.length > 1 && primary.some((edge) => tryPool(edge, false, false))) continue;
    if (byproducts.length) tryPool(undefined, true);
  }
  return { plant, depths };
}

function pruneChain(plant: Plant, targetId: string): Plant {
  const active = new Set([targetId]);
  const pending = [targetId];
  while (pending.length) {
    const id = pending.pop()!;
    for (const { from, to, secondary } of plant.connections) {
      if (secondary || to.componentId !== id || active.has(from.componentId)) continue;
      active.add(from.componentId);
      pending.push(from.componentId);
    }
  }
  const outlets = new Set(plant.components.filter(({ kind }) => kind === "pool" || kind === "demand").map(({ id }) => id));
  pending.push(...active);
  while (pending.length) {
    const id = pending.pop()!;
    for (const { from, to } of plant.connections) {
      if (from.componentId !== id || active.has(to.componentId) || !outlets.has(to.componentId)) continue;
      active.add(to.componentId);
      pending.push(to.componentId);
    }
  }
  return {
    ...plant,
    components: plant.components.filter(({ id }) => active.has(id)),
    connections: plant.connections.filter(({ from, to }) => active.has(from.componentId) && active.has(to.componentId)),
    constraints: plant.constraints.filter(({ target }) =>
      target.kind === "port-rate" ? active.has(target.port.componentId) :
        target.kind !== "connection-rate" && active.has(target.componentId)),
  };
}

function pooledDepths(plant: Plant, targetId: string) {
  const order: string[] = [];
  const inDegrees = new Map(plant.components.map(({ id }) => [id, 0]));
  const downstream = new Map<string, string[]>();
  for (const { from, to } of plant.connections) {
    inDegrees.set(to.componentId, inDegrees.get(to.componentId)! + 1);
    const outlets = downstream.get(from.componentId) ?? [];
    outlets.push(to.componentId);
    downstream.set(from.componentId, outlets);
  }
  for (const [id, degree] of inDegrees) if (!degree) order.push(id);
  for (const id of order) {
    for (const next of downstream.get(id) ?? []) {
      const degree = inDegrees.get(next)! - 1;
      inDegrees.set(next, degree);
      if (!degree) order.push(next);
    }
  }
  if (order.length !== plant.components.length) return undefined;

  const depths = new Map([[targetId, -1]]);
  for (const id of order.slice().reverse()) {
    const known = (downstream.get(id) ?? []).flatMap((next) => depths.has(next) ? [depths.get(next)!] : []);
    if (known.length) depths.set(id, Math.max(...known) + 1);
  }
  for (const id of order) {
    for (const next of downstream.get(id) ?? []) {
      if (depths.has(id) && next !== targetId &&
          (!depths.has(next) || depths.get(next)! >= depths.get(id)!)) depths.set(next, depths.get(id)! - 1);
    }
  }
  return new Map(plant.components.map(({ id }) => [id, depths.get(id)!]));
}

function searchInputs(search: RouteSearch, inputs: Ingredient[], ancestors: Resource[], budget: SearchBudget) {
  const searchInput = (input: Ingredient, share: number) => {
    const inputBudget = { remaining: share };
    const result = search(input, ancestors, inputBudget, inputs);
    budget.remaining -= share - inputBudget.remaining;
    return { result, share };
  };
  const branches = inputs.map((input, index) => searchInput(input, Math.ceil(budget.remaining / (inputs.length - index))));
  return branches.map(({ result, share }, index) => {
    if ("blocked" in result || !isPartial(result) || budget.remaining <= share) return result;
    const retry = searchInput(inputs[index], budget.remaining).result;
    return "blocked" in retry || !isPartial(retry) || retry.cost < result.cost ? retry : result;
  });
}

function isPartial(route: Route) {
  return route.searchLimited === true || route.production?.partial === true;
}

function rawRoute(resource: Resource): Route {
  return { cost: resource.type === "fluid" ? 1 / 1000 : 1, nodes: 1 };
}

function emptyPath(): Path {
  return { resources: new Map(), recipes: new Set() };
}
