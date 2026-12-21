import { strict as assert } from "node:assert";
import { test } from "node:test";
import { deletePlantFlow, deletePlantSelection, repairInvalidPlantSelfConnections } from "../src/core/plant-editing.ts";
import { analyzePlantRates, plantProcessMetrics } from "../src/core/plant-analysis.ts";
import { setPlantExactConstraints } from "../src/core/plant-constraints.ts";
import { parsePlantTransferYaml, plantTransferYaml } from "../src/core/plant-transfer.ts";
import { createRecipeChainPlanner } from "../src/core/recipe-chain.ts";
import { resourceKey, setPlantConnectionChannels } from "../src/plant.ts";
import type { Plant, Resource } from "../src/plant.ts";
import { listRecipes } from "../src/recipes.ts";
import type { Recipe } from "../src/recipes.ts";
import type { ChainTargetResponse, ChainWorkerRequest } from "../src/ui/recipe-chain-worker.ts";

const resource = { type: "item" as const, id: "minecraft:iron_ingot" };
const port = (componentId: string, direction: "input" | "output") => ({ componentId, direction, resource });
const plant: Plant = { id: "test", components: [
  { id: "process", kind: "process", recipeId: "recipe" },
  { id: "pool", kind: "pool", resource },
  { id: "sink", kind: "demand", resource },
], connections: [
  { id: "in", from: port("process", "output"), to: port("pool", "input") },
  { id: "out", from: port("pool", "output"), to: port("sink", "input") },
], constraints: [] };
let counter = 0;
const createId = (prefix: string) => `${prefix}-${counter++}`;
const bypassed = deletePlantSelection(plant, ["pool"], createId);
assert.equal(bypassed.mergedPools, 1);
assert.equal(bypassed.plant.connections.length, 1);
assert.equal(bypassed.plant.connections[0].to.componentId, "sink");
const productionTarget: Plant["constraints"][number] = { id: "production-target", target: { kind: "port-rate", port: port("process", "output") }, kind: "bound", relation: "equals", value: 4 };
const sinkDeleted = deletePlantSelection({ ...bypassed.plant, constraints: [
  productionTarget,
  { ...productionTarget, id: "demand-rate", target: { kind: "port-rate", port: port("sink", "input") } },
  { ...productionTarget, id: "flow-rate", target: { kind: "connection-rate", connectionId: bypassed.plant.connections[0].id } },
] }, ["sink"], createId);
assert.equal(sinkDeleted.deleted, 1);
assert.deepEqual(sinkDeleted.removedComponentIds, ["sink"]);
assert.deepEqual(sinkDeleted.plant.components.map(({ id }) => id), ["process"]);
assert.deepEqual(sinkDeleted.plant.connections, []);
assert.deepEqual(sinkDeleted.plant.constraints, [productionTarget]);
const danglingPool = { ...plant, components: plant.components.slice(0, 2), connections: plant.connections.slice(0, 1) };
const poolDeleted = deletePlantSelection(danglingPool, ["pool"], createId);
assert.deepEqual(poolDeleted.removedComponentIds, ["pool"]);
assert.deepEqual(poolDeleted.plant.connections, []);
assert.throws(() => deletePlantFlow(bypassed.plant, bypassed.plant.connections[0].id), /only destination/);
const removed = deletePlantSelection(plant, ["process"], createId);
assert.ok(removed.removedComponentIds.includes("process"));
assert.ok(!removed.plant.components.some(({ id }) => id === "process"));
const chained: Plant = { id: "chain", components: [
  { id: "upstream", kind: "process", recipeId: "up" },
  { id: "downstream", kind: "process", recipeId: "down" },
], connections: [{ id: "link", from: port("upstream", "output"), to: port("downstream", "input") }], constraints: [] };
const chainResult = deletePlantSelection(chained, ["downstream"], createId);
assert.equal(chainResult.plant.connections[0].from.componentId, "upstream");
assert.ok(chainResult.plant.components.some((component) => component.kind === "demand" && component.id === chainResult.plant.connections[0].to.componentId));

const choice = { type: "item" as const, id: "#forge:ingots" };
const alternative: Plant = { ...chained, connections: [{ ...chained.connections[0], to: { componentId: "downstream", direction: "input", resource: choice } }], constraints: [
  { id: "limit", kind: "bound", relation: "equals", value: 5, target: { kind: "port-rate", port: { componentId: "downstream", direction: "input", resource: choice } } },
] };
const alternativeResult = deletePlantSelection(alternative, ["downstream"], createId);
const redirected = alternativeResult.plant.connections[0];
assert.deepEqual(redirected.to.resource, resource);
assert.ok(alternativeResult.plant.constraints.some((constraint) => constraint.id === "limit" && constraint.target.kind === "port-rate" && constraint.target.port.componentId === redirected.to.componentId && constraint.target.port.resource.id === resource.id));
const gold = { type: "item" as const, id: "minecraft:gold_ingot" };
const multiple: Plant = { ...alternative, components: [...alternative.components, { id: "other", kind: "process", recipeId: "other" }], connections: [...alternative.connections, { id: "gold", from: { componentId: "other", direction: "output", resource: gold }, to: { componentId: "downstream", direction: "input", resource: choice } }] };
assert.throws(() => deletePlantSelection(multiple, ["downstream"], createId), /multiple alternative resources/);

const { addPlantRecipe } = await import("../src/core/plant-editing.ts");
const repeatedOutput = { id: "repeated", inputs: [], output: resource, outputAmount: 1, outputs: [{ resource, amount: 2, chance: 0.5 }, { resource, amount: 3, chance: 0.25 }] };
const repeatedResult = addPlantRecipe({ id: "empty", components: [], connections: [], constraints: [] }, repeatedOutput as never, createId);
assert.equal(repeatedResult.createdComponents.filter((component) => component.kind === "demand").length, 1);
assert.equal(repeatedResult.plant.connections.length, 1);

const { expandPlantBoundary } = await import("../src/core/plant-editing.ts");
for (const kind of ["supply", "demand"] as const) {
  const junction = { id: "junction", kind, resource };
  const ends = ["one", "two"].map((id) => ({ id, kind: "process" as const, recipeId: id }));
  const connections = ends.map(({ id }) => ({ id: `edge-${id}`, from: port(kind === "supply" ? "junction" : id, "output"), to: port(kind === "supply" ? id : "junction", "input"), secondary: id === "two" }));
  const constraints: Plant["constraints"] = connections.map(({ id }) => ({ id: `constraint-${id}`, kind: "bound", relation: "at-most", value: 10, target: { kind: "connection-rate", connectionId: id } }));
  constraints.push({ id: "port-constraint", kind: "bound", relation: "at-most", value: 20, target: { kind: "port-rate", port: port("junction", kind === "supply" ? "output" : "input") } });
  const graph: Plant = { id: kind, components: [junction, ...ends], connections, constraints };
  const expanded = expandPlantBoundary(graph, "junction", { id: "recipe", inputs: [{ ...resource, amount: 1 }], output: resource, outputAmount: 1, outputs: [{ resource, amount: 1 }] } as never, { createId, resourcesMatch: (a, b) => a.type === b.type && a.id === b.id, findRecipe: () => ({ inputs: [{ ...resource, amount: 1 }] } as never) });
  for (const edge of connections) {
    const kept = expanded.plant.connections.find(({ id }) => id === edge.id);
    assert.ok(kept);
    assert.equal(kept.secondary, edge.secondary);
    assert.ok(expanded.plant.constraints.some((constraint) => constraint.id === `constraint-${edge.id}`));
  }
  assert.ok(expanded.plant.constraints.some((constraint) => constraint.id === "port-constraint" && constraint.target.kind === "port-rate" && constraint.target.port.componentId === expanded.processId));
}

const { duplicatePlantSelection } = await import("../src/core/plant-editing.ts");
const variantGraph: Plant = { id: "variant", components: [
  { id: "producer", kind: "process", recipeId: "producer" },
  { id: "consumer", kind: "process", recipeId: "consumer" },
], connections: [{ id: "secondary", from: port("producer", "output"), to: port("consumer", "input"), secondary: true }], constraints: [] };
const recipes = new Map([
  ["producer", { id: "producer", inputs: [], output: resource, outputAmount: 1, outputs: [{ resource, amount: 1 }] }],
  ["consumer", { id: "consumer", inputs: [{ ...choice, amount: 1, alternatives: [resource.id] }], output: resource, outputAmount: 1, outputs: [{ resource, amount: 1 }] }],
]);
const copied = duplicatePlantSelection(variantGraph, ["producer", "consumer"], { createId, findRecipe: (id) => recipes.get(id) as never });
const copyConsumer = copied.componentIdMap.get("consumer")!;
const copyProducer = copied.componentIdMap.get("producer")!;
const copiedEdge = copied.plant.connections.find((edge) => edge.from.componentId === copyProducer && edge.to.componentId === copyConsumer);
assert.equal(copiedEdge?.secondary, true);
assert.equal(copied.plant.connections.filter((edge) => edge.to.componentId === copyConsumer).length, 1);

const { togglePlantConnection } = await import("../src/plant.ts");
const { splitPlantConnection } = await import("../src/core/plant-editing.ts");
assert.throws(() => togglePlantConnection(chained, { ...chained.connections[0], id: "toggle" }), /only destination/);
const secondFlow: Plant = { ...chained, components: [...chained.components, { id: "other-sink", kind: "demand", resource }], connections: [...chained.connections, { id: "second", from: port("upstream", "output"), to: port("other-sink", "input") }] };
assert.equal(togglePlantConnection(secondFlow, { ...chained.connections[0], id: "toggle" }).connected, false);
const split = splitPlantConnection(alternative, "link", createId);
const splitSupply = split.plant.components.find(({ id }) => id === split.supplyId);
assert.ok(splitSupply?.kind === "supply");
assert.deepEqual(splitSupply.resource, resource);
const splitDownstream = split.plant.connections.find(({ id }) => id === split.secondConnectionId)!;
assert.deepEqual(splitDownstream.from.resource, resource);
assert.deepEqual(splitDownstream.to.resource, choice);

const separateInputs: Plant = { id: "separate", components: [
  { id: "up1", kind: "process", recipeId: "up" }, { id: "up2", kind: "process", recipeId: "up" }, { id: "consumer", kind: "process", recipeId: "consumer" },
], connections: [
  { id: "first", from: port("up1", "output"), to: port("consumer", "input") },
  { id: "second", from: port("up2", "output"), to: { componentId: "consumer", direction: "input", resource: choice } },
], constraints: [
  { id: "first-rate", kind: "bound", relation: "equals", value: 5, target: { kind: "port-rate", port: port("consumer", "input") } },
  { id: "second-rate", kind: "bound", relation: "equals", value: 7, target: { kind: "port-rate", port: { componentId: "consumer", direction: "input", resource: choice } } },
] };
const separateResult = deletePlantSelection(separateInputs, ["consumer"], createId);
const firstConstraint = separateResult.plant.constraints.find(({ id }) => id === "first-rate")!;
const secondConstraint = separateResult.plant.constraints.find(({ id }) => id === "second-rate")!;
assert.ok(firstConstraint.target.kind === "port-rate" && secondConstraint.target.kind === "port-rate");
assert.notEqual(firstConstraint.target.port.componentId, secondConstraint.target.port.componentId);

const overlappingRecipe = { id: "consumer", inputs: [{ ...resource, amount: 1 }, { ...choice, amount: 1, alternatives: [resource.id] }], output: resource, outputAmount: 1, outputs: [{ resource, amount: 1 }] };
const overlappingRecipes = new Map(recipes);
overlappingRecipes.set("consumer", overlappingRecipe);
const overlappingCopy = duplicatePlantSelection(variantGraph, ["producer", "consumer"], { createId, findRecipe: (id) => overlappingRecipes.get(id) as never });
const overlappingConsumer = overlappingCopy.componentIdMap.get("consumer")!;
const copiedInputs = overlappingCopy.plant.connections.filter((edge) => edge.to.componentId === overlappingConsumer);
assert.equal(copiedInputs.length, 2);
assert.deepEqual(new Set(copiedInputs.map((edge) => edge.to.resource.id)), new Set([resource.id, choice.id]));

const { addPlantRecipeAtPort, addPlantRecipeAtBoundary } = await import("../src/core/plant-editing.ts");
const { resourcesMatch } = await import("../src/recipe-queries.ts");
const inputA = { type: "item" as const, id: "#a", alternatives: [resource.id], amount: 1 };
const inputB = { type: "item" as const, id: "#b", alternatives: [resource.id, gold.id], amount: 1 };
const recipeWithOverlap = { id: "overlap", inputs: [inputA, inputB], output: resource, outputAmount: 1, outputs: [{ resource, amount: 1 }] };
const goldSource: Plant = { id: "source", components: [{ id: "gold-source", kind: "supply", resource: gold }], connections: [], constraints: [] };
const matchDependencies = { createId, resourcesMatch: (a: typeof resource, b: typeof resource) => resourcesMatch(a, b, {}, {}), findRecipe: (id: string) => ({ inputs: [{ ...(id === "downstream" ? ironOnly : tagged), amount: 1 }] } as never) };
const insertedAtPort = addPlantRecipeAtPort(goldSource, recipeWithOverlap as never, { componentId: "gold-source", direction: "output", resource: gold }, matchDependencies);
const insertedAtSource = addPlantRecipeAtBoundary(goldSource, "gold-source", recipeWithOverlap as never, matchDependencies);
for (const result of [insertedAtPort, insertedAtSource]) {
  const inputs = result.plant.connections.filter((edge) => edge.to.componentId === result.processId);
  assert.equal(inputs.filter((edge) => edge.to.resource.id === inputA.id).length, 1);
  assert.equal(inputs.filter((edge) => edge.to.resource.id === inputB.id).length, 1);
  assert.equal(inputs.find((edge) => edge.to.resource.id === inputB.id)?.from.componentId, "gold-source");
}
const goldDemand: Plant = { id: "demand", components: [{ id: "up", kind: "process", recipeId: "up" }, { id: "gold-demand", kind: "demand", resource: gold }], connections: [{ id: "gold-flow", from: { componentId: "up", direction: "output", resource: gold }, to: { componentId: "gold-demand", direction: "input", resource: gold } }], constraints: [] };
const expandedOverlap = expandPlantBoundary(goldDemand, "gold-demand", recipeWithOverlap as never, matchDependencies);
const expandedInputs = expandedOverlap.plant.connections.filter((edge) => edge.to.componentId === expandedOverlap.processId);
assert.equal(expandedInputs.filter((edge) => edge.to.resource.id === inputA.id).length, 1);
assert.equal(expandedInputs.filter((edge) => edge.to.resource.id === inputB.id).length, 1);
assert.equal(expandedInputs.find((edge) => edge.to.resource.id === inputB.id)?.id, "gold-flow");
const choiceSource: Plant = { id: "choice-source", components: [{ id: "choice-source", kind: "supply", resource: inputB }], connections: [], constraints: [] };
const insertedChoice = addPlantRecipeAtBoundary(choiceSource, "choice-source", recipeWithOverlap as never, matchDependencies);
assert.equal(insertedChoice.plant.connections.find((edge) => edge.from.componentId === "choice-source")?.to.resource.id, inputB.id);

const { addPlantBoundaryAtPort, canAttachPlantResource } = await import("../src/core/plant-editing.ts");
const tagged = { type: "item" as const, id: "#metal", alternatives: [resource.id] };
const taggedSource: Plant = { id: "tagged", components: [{ id: "tagged-source", kind: "supply", resource: tagged }], connections: [], constraints: [] };
const taggedOutput = { componentId: "tagged-source", direction: "output" as const, resource: tagged };
assert.equal(canAttachPlantResource(taggedSource, resource, taggedOutput, matchDependencies.findRecipe), false);
assert.throws(() => addPlantBoundaryAtPort(taggedSource, "demand", resource, taggedOutput, matchDependencies), /Choose an item/);
const processGraph: Plant = { id: "process", components: [{ id: "process", kind: "process", recipeId: "r" }], connections: [], constraints: [] };
const processChoice = { componentId: "process", direction: "input" as const, resource: tagged };
assert.equal(canAttachPlantResource(processGraph, resource, processChoice, matchDependencies.findRecipe), true);
assert.equal(addPlantBoundaryAtPort(processGraph, "supply", resource, processChoice, matchDependencies).plant.connections.length, 1);

const selfLoop: Plant = { id: "loop", components: [{ id: "loop-process", kind: "process", recipeId: "r" }], connections: [{ id: "loop-edge", from: port("loop-process", "output"), to: port("loop-process", "input") }], constraints: [{ id: "loop-rate", kind: "bound", relation: "equals", value: 5, target: { kind: "connection-rate", connectionId: "loop-edge" } }] };
const removedLoop = deletePlantSelection(selfLoop, ["loop-process"], createId).plant;
assert.deepEqual(removedLoop.components, []);
assert.deepEqual(removedLoop.connections, []);
assert.deepEqual(removedLoop.constraints, []);
const loopAndExternal: Plant = { ...selfLoop, components: [...selfLoop.components, { id: "upstream-loop", kind: "process", recipeId: "up" }, { id: "downstream-loop", kind: "process", recipeId: "down" }], connections: [
  ...selfLoop.connections,
  { id: "external-in", from: port("upstream-loop", "output"), to: port("loop-process", "input") },
  { id: "external-out", from: port("loop-process", "output"), to: port("downstream-loop", "input") },
] };
const removedMixed = deletePlantSelection(loopAndExternal, ["loop-process"], createId).plant;
assert.deepEqual(new Set(removedMixed.connections.map(({ id }) => id)), new Set(["external-in", "external-out"]));
assert.equal(removedMixed.constraints.length, 0);
assert.equal(removedMixed.components.filter((component) => component.kind === "demand").length, 1);
assert.equal(removedMixed.components.filter((component) => component.kind === "supply").length, 1);

const replacementSource = { id: "existing-iron", kind: "supply" as const, resource };
const retainedFlow = { id: "downstream-flow", from: port("upstream", "output"), to: port("downstream", "input"), channels: 2 };
const existingFlow = { id: "existing-flow", from: port(replacementSource.id, "output"), to: port("other-pool", "input") };
const downstreamRate = { id: "flow-rate", kind: "bound", relation: "equals", value: 5, target: { kind: "connection-rate", connectionId: retainedFlow.id } } as const;
const reusePlant: Plant = { ...chained, components: [...chained.components, replacementSource,
  { id: "other-pool", kind: "pool", resource },
], connections: [retainedFlow, existingFlow], constraints: [downstreamRate] };

test("deleting a process reuses an unconstrained matching supply without replacing flows", () => {
  const result = deletePlantSelection(reusePlant, ["upstream"], createId);
  assert.deepEqual(result.processes[0].result.createdOutputs, []);
  assert.deepEqual(result.plant.components.filter(({ kind }) => kind === "supply"), [replacementSource]);
  assert.deepEqual(result.plant.connections, [{ ...retainedFlow, from: port(replacementSource.id, "output") }, existingFlow]);
  assert.deepEqual(result.plant.constraints, [downstreamRate]);
});

test("deleting a process generates a readable source ID and adds a suffix only on collision", () => {
  const plant = { ...reusePlant, components: reusePlant.components.filter(({ kind }) => kind !== "supply"), connections: [retainedFlow] };
  const result = deletePlantSelection(plant, ["upstream"], createId);
  assert.equal(result.plant.connections[0].from.componentId, "Iron ingot source");
  const collision: Plant = { ...plant, components: [...plant.components,
    { id: "Iron ingot source", kind: "pool", resource },
    { id: "Iron ingot source 2", kind: "process", recipeId: "up" },
    { ...replacementSource, resource: { ...resource, nbt: { variant: "other" } } },
  ] };
  const renamed = deletePlantSelection(collision, ["upstream"], createId);
  assert.equal(renamed.plant.connections[0].from.componentId, "Iron ingot source 3");
});

test("deleting a process keeps constrained output ports separate", () => {
  for (const id of ["upstream", replacementSource.id]) {
    const rate = { id: "port-limit", kind: "bound", relation: "at-most", value: 10, target: { kind: "port-rate", port: port(id, "output") } } as const;
    const result = deletePlantSelection({ ...reusePlant, constraints: [rate] }, ["upstream"], createId);
    const name = "Iron ingot source";
    assert.equal(result.plant.connections[0].from.componentId, name);
    assert.deepEqual(result.plant.constraints, [{ ...rate, target: { ...rate.target, port: port(id === "upstream" ? name : id, "output") } }]);
  }
});

test("deleting a process does not reuse a supply selected for deletion", () => {
  for (const ids of [["upstream", replacementSource.id], [replacementSource.id, "upstream"]]) {
    const result = deletePlantSelection(reusePlant, ids, createId);
    assert.deepEqual(result.plant.connections, [{ ...retainedFlow, from: port("Iron ingot source", "output") }]);
  }
});

test("batch deletion reserves source names even after the original component is pruned", () => {
  const oldSource = { ...replacementSource, id: "Iron ingot source" };
  const plant: Plant = { ...reusePlant, components: [...chained.components, oldSource,
    { id: "old-consumer", kind: "process", recipeId: "down" },
  ], connections: [retainedFlow, { ...existingFlow, from: port(oldSource.id, "output"), to: port("old-consumer", "input") }] };
  for (const ids of [["old-consumer", "upstream"], ["old-consumer", "upstream", oldSource.id]]) {
    const result = deletePlantSelection(plant, ids, createId);
    assert.deepEqual(result.plant.connections, [{ ...retainedFlow, from: port("Iron ingot source 2", "output") }]);
    assert.ok(result.removedComponentIds.includes(oldSource.id));
  }
});

test("batch deletion does not prune a standalone source through a selected downstream process", () => {
  const plant: Plant = { ...reusePlant, connections: [retainedFlow] };
  const result = deletePlantSelection(plant, ["upstream", "downstream"], createId);
  assert.ok(result.plant.components.some(({ id }) => id === replacementSource.id));
  assert.ok(!result.removedComponentIds.includes(replacementSource.id));
  assert.deepEqual(result.plant.connections, []);
});

test("deleting a process keeps flows to the same input port on separate sources", () => {
  const coincidentFlow = { ...existingFlow, to: retainedFlow.to };
  const plant = { ...reusePlant, connections: [retainedFlow, coincidentFlow] };
  const result = deletePlantSelection(plant, ["upstream"], createId);
  assert.deepEqual(result.plant.connections, [
    { ...retainedFlow, from: port("Iron ingot source", "output") },
    coincidentFlow,
  ]);
  assert.deepEqual(result.plant.constraints, [downstreamRate]);
});

const { recipesForPlantBoundary } = await import("../src/core/plant-editing.ts");
const taggedDemand = { id: "tag-demand", kind: "demand" as const, resource: tagged };
const taggedDemandPlant: Plant = { id: "tagged-demand", components: [taggedDemand], connections: [], constraints: [] };
const ironRecipe = { id: "iron", inputs: [], output: resource, outputAmount: 1, outputs: [{ resource, amount: 1 }] };
assert.equal(recipesForPlantBoundary([ironRecipe as never], taggedDemand, matchDependencies.resourcesMatch, "produce").length, 0);
assert.throws(() => addPlantRecipeAtBoundary(taggedDemandPlant, taggedDemand.id, ironRecipe as never, matchDependencies), /does not match/);
assert.throws(() => addPlantRecipeAtPort(taggedDemandPlant, ironRecipe as never, { componentId: taggedDemand.id, direction: "input", resource: tagged }, matchDependencies), /does not match/);
const matchingTagRecipe = { ...ironRecipe, output: tagged, outputs: [{ resource: tagged, amount: 1 }] };
assert.equal(recipesForPlantBoundary([matchingTagRecipe as never], taggedDemand, matchDependencies.resourcesMatch, "produce").length, 1);
assert.equal(addPlantRecipeAtBoundary(taggedDemandPlant, taggedDemand.id, matchingTagRecipe as never, matchDependencies).plant.connections.length, 1);
const processInputGraph: Plant = { id: "target-process", components: [{ id: "target", kind: "process", recipeId: "r" }], connections: [], constraints: [] };
assert.equal(addPlantRecipeAtPort(processInputGraph, ironRecipe as never, { componentId: "target", direction: "input", resource: tagged }, matchDependencies).plant.connections.length, 1);
const broadSource = { id: "broad-source", kind: "supply" as const, resource: { type: "item" as const, id: "#broad", alternatives: [resource.id, gold.id] } };
const ironOnly = { type: "item" as const, id: "#iron-only", alternatives: [resource.id] };
const restrictedGraph: Plant = { id: "restricted", components: [broadSource, { id: "downstream", kind: "process", recipeId: "downstream" }], connections: [{ id: "restricted-flow", from: { componentId: broadSource.id, direction: "output", resource: broadSource.resource }, to: { componentId: "downstream", direction: "input", resource: ironOnly } }], constraints: [] };
const goldRecipe = { ...ironRecipe, id: "gold", output: gold, outputs: [{ resource: gold, amount: 1 }] };
const canProduceForExistingFlows = (candidate: typeof resource) => matchDependencies.resourcesMatch(candidate, broadSource.resource) && restrictedGraph.connections.every((edge) => canAttachPlantResource(restrictedGraph, candidate, edge.to, matchDependencies.findRecipe));
assert.equal(recipesForPlantBoundary([ironRecipe as never, goldRecipe as never], broadSource, matchDependencies.resourcesMatch, "produce", canProduceForExistingFlows).length, 1);

const oldPaint = { type: "fluid" as const, id: "railways:paint" };
const paintRecipe = { id: "paint", inputs: [{ ...oldPaint, nbt: { Color: "yellow" }, amount: 1 }, { ...oldPaint, nbt: { Color: "green" }, amount: 1 }], output: { ...oldPaint, nbt: { Color: "chartreuse" } }, outputAmount: 1 };
const legacyPlant = { id: "legacy", components: [{ id: "p", kind: "process" as const, recipeId: "paint" }], connections: [{ id: "loop", from: { componentId: "p", direction: "output" as const, resource: oldPaint }, to: { componentId: "p", direction: "input" as const, resource: oldPaint } }], constraints: [{ id: "rate", kind: "bound" as const, relation: "equals" as const, value: 1, target: { kind: "connection-rate" as const, connectionId: "loop" } }] };
const protectedLegacy = repairInvalidPlantSelfConnections(legacyPlant, { createId, findRecipe: () => paintRecipe as never });
assert.deepEqual(protectedLegacy.plant, legacyPlant);
assert.deepEqual(protectedLegacy.removedConnectionIds, []);
assert.throws(() => expandPlantBoundary(restrictedGraph, broadSource.id, goldRecipe as never, matchDependencies), /does not match/);
assert.ok(expandPlantBoundary(restrictedGraph, broadSource.id, ironRecipe as never, matchDependencies).plant.connections.some(({ id }) => id === "restricted-flow"));

const { mergePlantResourceComponents } = await import("../src/core/plant-editing.ts");
for (const kind of ["supply", "demand"] as const) {
  const direction = kind === "supply" ? "output" as const : "input" as const;
  const source = { id: "merge-a", kind, resource }, target = { id: "merge-b", kind, resource };
  const targetPort = { componentId: target.id, direction, resource };
  const constrained: Plant = { id: "merge", components: [source, target], connections: [], constraints: [{ id: "rate", kind: "bound", relation: "equals", value: 5, target: { kind: "port-rate", port: targetPort } }] };
  assert.throws(() => mergePlantResourceComponents(constrained, source.id, target.id, createId), /port-rate constraints/);
  assert.throws(() => mergePlantResourceComponents(constrained, target.id, source.id, createId), /port-rate constraints/);
  assert.equal(constrained.components.length, 2);
}
const mergePlant: Plant = { id: "merge-flow", components: [{ id: "a", kind: "supply", resource }, { id: "b", kind: "supply", resource }, { id: "d", kind: "demand", resource }], connections: [{ id: "flow", from: port("a", "output"), to: port("d", "input") }], constraints: [{ id: "flow-limit", kind: "bound", relation: "at-most", value: 5, target: { kind: "connection-rate", connectionId: "flow" } }] };
const merged = mergePlantResourceComponents(mergePlant, "a", "b", createId);
assert.equal(merged.connections[0].from.componentId, "b");
assert.deepEqual(merged.constraints, mergePlant.constraints);
assert.equal(mergePlantResourceComponents(mergePlant, "a", "a", createId), mergePlant);

const standalone = { id: "standalone", kind: "supply" as const, resource };
const standaloneConstraint: Plant["constraints"][number] = { id: "standalone-rate", kind: "bound", relation: "equals", value: 8, target: { kind: "port-rate", port: port("standalone", "output") } };
const withStandalone: Plant = { ...plant, components: [...plant.components, standalone], constraints: [standaloneConstraint] };
const noOp = deletePlantSelection(withStandalone, [], createId);
assert.deepEqual(noOp.plant, withStandalone);
const deleteWithStandalone = deletePlantSelection({ ...bypassed.plant, components: [...bypassed.plant.components, standalone], constraints: [standaloneConstraint] }, ["sink"], createId);
assert.equal(deleteWithStandalone.deleted, 1);
assert.ok(deleteWithStandalone.plant.components.some(({ id }) => id === "standalone"));
assert.ok(deleteWithStandalone.plant.constraints.some(({ id }) => id === "standalone-rate"));
const { deletePlantFlow: deleteFlow } = await import("../src/core/plant-editing.ts");
const flowGraph: Plant = { id: "flow", components: [{ id: "source", kind: "supply", resource }, { id: "sink-flow", kind: "demand", resource }, standalone], connections: [{ id: "flow-to-delete", from: port("source", "output"), to: port("sink-flow", "input") }], constraints: [standaloneConstraint] };
const flowDeleted = deleteFlow(flowGraph, "flow-to-delete");
assert.deepEqual(flowDeleted.plant.components.map(({ id }) => id), ["standalone"]);
assert.deepEqual(flowDeleted.plant.constraints, [standaloneConstraint]);

const mixedSources: Plant = { id: "mixed-sources", components: [
  { id: "upstream", kind: "process", recipeId: "up" }, { id: "supply", kind: "supply", resource }, { id: "consumer", kind: "process", recipeId: "down" },
], connections: [
  { id: "process-in", from: port("upstream", "output"), to: port("consumer", "input") },
  { id: "supply-in", from: port("supply", "output"), to: port("consumer", "input") },
], constraints: [{ id: "aggregate", kind: "bound", relation: "equals", value: 10, target: { kind: "port-rate", port: port("consumer", "input") } }] };
assert.throws(() => deletePlantSelection(mixedSources, ["consumer"], createId), /only some of its flows/);
assert.equal(mixedSources.connections.length, 2);
const mixedDestinations: Plant = { id: "mixed-destinations", components: [
  { id: "producer", kind: "process", recipeId: "up" }, { id: "downstream", kind: "process", recipeId: "down" }, { id: "demand", kind: "demand", resource },
], connections: [
  { id: "process-out", from: port("producer", "output"), to: port("downstream", "input") },
  { id: "demand-out", from: port("producer", "output"), to: port("demand", "input") },
], constraints: [{ id: "aggregate", kind: "bound", relation: "equals", value: 10, target: { kind: "port-rate", port: port("producer", "output") } }] };
assert.throws(() => deletePlantSelection(mixedDestinations, ["producer"], createId), /only some of its flows/);

const constrainedFlow: Plant = { ...chained, constraints: [
  { id: "flow-exact", kind: "bound", relation: "equals", value: 5, target: { kind: "connection-rate", connectionId: "link" } },
  { id: "flow-integer", kind: "integer", target: { kind: "connection-rate", connectionId: "link" } },
] };
const constrainedSplit = splitPlantConnection(constrainedFlow, "link", createId);
for (const connectionId of [constrainedSplit.firstConnectionId, constrainedSplit.secondConnectionId]) {
  const constraints = constrainedSplit.plant.constraints.filter((constraint) => constraint.target.kind === "connection-rate" && constraint.target.connectionId === connectionId);
  assert.ok(constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 5));
  assert.ok(constraints.some((constraint) => constraint.kind === "integer"));
}
assert.equal(new Set(constrainedSplit.plant.constraints.map(({ id }) => id)).size, constrainedSplit.plant.constraints.length);

// Inserting and bypassing a Storage pool keeps one continuous constrained flow.
const { bypassPlantPool, insertPoolInPlantConnection } = await import("../src/core/plant-editing.ts");
const poolInsertion = insertPoolInPlantConnection(constrainedFlow, "link", createId);
const insertedConstraints = poolInsertion.plant.constraints.filter((constraint) => constraint.target.kind === "connection-rate");
assert.equal(insertedConstraints.length, 2);
assert.ok(insertedConstraints.every((constraint) => constraint.target.kind === "connection-rate" && constraint.target.connectionId === poolInsertion.firstConnectionId));
const poolRemoval = bypassPlantPool(poolInsertion.plant, poolInsertion.poolId, createId);
assert.ok(poolRemoval);
assert.equal(poolRemoval.connections.length, 1);
assert.equal(poolRemoval.constraints.length, 2);
assert.ok(poolRemoval.constraints.every((constraint) => constraint.target.kind === "connection-rate" && constraint.target.connectionId === poolRemoval.connections[0].id));
assert.ok(poolRemoval.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 5));
assert.ok(poolRemoval.constraints.some((constraint) => constraint.kind === "integer"));

const loopRecipe = { id: "loop-recipe", inputs: [{ ...resource, amount: 1 }], output: gold, outputAmount: 1, outputs: [{ resource: gold, amount: 1 }] };
const incompatibleLoop: Plant = { id: "loop-repair", components: [{ id: "p", kind: "process", recipeId: "loop-recipe" }], connections: [{ id: "bad-loop", from: { componentId: "p", direction: "output", resource: gold }, to: { componentId: "p", direction: "input", resource } }], constraints: [{ id: "loop-rate", kind: "bound", relation: "equals", value: 1, target: { kind: "connection-rate", connectionId: "bad-loop" } }] };
const repaired = repairInvalidPlantSelfConnections(incompatibleLoop, { createId, findRecipe: () => loopRecipe as never });
assert.deepEqual(repaired.removedConnectionIds, ["bad-loop"]);
assert.equal(repaired.createdComponents.filter((component) => component.kind === "demand").length, 1);
assert.ok(!repaired.plant.constraints.some(({ id }) => id === "loop-rate"));
const alternativeLoopRecipe = { ...loopRecipe, inputs: [{ type: "item" as const, id: "#metals", alternatives: [resource.id, gold.id], amount: 1 }] };
const alternativeLoop: Plant = { ...incompatibleLoop, connections: [{ ...incompatibleLoop.connections[0], to: { componentId: "p", direction: "input", resource: alternativeLoopRecipe.inputs[0] } }] };
assert.deepEqual(repairInvalidPlantSelfConnections(alternativeLoop, { createId, findRecipe: () => alternativeLoopRecipe as never }).removedConnectionIds, []);

const item = (id: string): Resource => ({ type: "item", id });
const make = (id: string, output: Resource, inputs: Recipe["inputs"], outputs: Recipe["outputs"] = [{ resource: output, amount: 1 }]): Recipe =>
  ({ id, output, inputs, outputs, outputAmount: 1, machine: "mechanical_press", method: "pressing" });
const sinkDeletedRecipe = make("recipe", resource, []);
const reopened = repairInvalidPlantSelfConnections(sinkDeleted.plant, { createId, findRecipe: () => sinkDeletedRecipe });
assert.deepEqual(reopened.plant, sinkDeleted.plant);
const sinkDeletedAnalysis = analyzePlantRates(reopened.plant, new Map([[sinkDeletedRecipe.id, sinkDeletedRecipe]]));
assert.equal(sinkDeletedAnalysis.status, "conflicting");
assert.ok(sinkDeletedAnalysis.issues.length > 0);
const sheet = item("sheet"), ore = item("ore"), slag = item("slag"), stone = item("stone"), sand = item("sand");
const metal = { ...item("#metal"), alternatives: [gold.id, resource.id] };
const press = make("press", sheet, [{ ...metal, amount: 2 }]);
const smelt = make("a-smelt", resource, [{ ...ore, amount: 3 }], [{ resource, amount: 2, chance: 0.5 }, { resource: slag, amount: 2 }]);
const wash = make("b-wash", resource, [{ ...sand, amount: 4 }]);
const dig = make("dig", ore, [{ ...stone, amount: 2 }]);
const recycle = make("recycle", stone, [{ ...sheet, amount: 1 }]);
const chainRecipes = [press, smelt, wash, dig, recycle];
const planner = createRecipeChainPlanner(chainRecipes);
const planned = planner.build(sheet, 60, createId, press.id);
const automaticSheet = planner.build(sheet, 60, createId);
const replies: ChainTargetResponse[] = [];
const workerScope = {
  onmessage: (_event: { data: ChainWorkerRequest }) => {},
  postMessage: (message: ChainTargetResponse) => replies.push(structuredClone(message)),
};
Object.defineProperty(globalThis, "self", { configurable: true, value: workerScope });
try {
  await import("../src/ui/recipe-chain-worker.ts");
  workerScope.onmessage({ data: { recipes: structuredClone(chainRecipes) } });
  workerScope.onmessage({ data: { id: 1, target: sheet } });
  workerScope.onmessage({ data: { id: 2, target: sheet, rules: { [resourceKey(resource)]: null } } });
} finally {
  Reflect.deleteProperty(globalThis, "self");
}
const [workerReply] = replies;
assert.equal(workerReply.id, 1);
assert.ok(!("error" in workerReply));
assert.deepEqual(workerReply.options, [{ id: press.id, method: press.method }]);
const workerRoute = workerReply.route;
const stoppedReply = replies[1];
assert.ok(!("error" in stoppedReply));
const stoppedWorkerPlan = planner.build(sheet, 60, createId, undefined, stoppedReply.route, { [resourceKey(resource)]: null });
assert.deepEqual(stoppedWorkerPlan.plant.components.filter(({ kind }) => kind === "process").map(({ recipeId }) => recipeId), [press.id]);
assert.ok(stoppedWorkerPlan.plant.components.some((node) => node.kind === "supply" && node.resource.id === resource.id));
const workerPlan = createRecipeChainPlanner([]).build(sheet, 60, createId, undefined, workerRoute);
assert.deepEqual(
  workerPlan.plant.components.map((node) => node.kind === "process" ? node.recipeId : node.kind),
  automaticSheet.plant.components.map((node) => node.kind === "process" ? node.recipeId : node.kind),
);
assert.ok(automaticSheet.plant.components.some((component) => component.kind === "process" && component.recipeId === wash.id));
assert.ok(!automaticSheet.plant.components.some((component) => component.kind === "process" && component.recipeId === recycle.id));
assert.deepEqual(planner.alternatives(resource).map(({ id }) => id), [wash.id, smelt.id]);
const defaultMetal = planner.build(resource, 60, createId);
assert.ok(defaultMetal.plant.components.some((component) => component.id === defaultMetal.rootId && component.kind === "process" && component.recipeId === wash.id));
assert.deepEqual(defaultMetal.cycleInputs, []);
const preferredWithCycle = planner.build(sheet, 60, createId, undefined, undefined, { [resourceKey(resource)]: smelt.id });
assert.ok(preferredWithCycle.plant.components.some((node) => node.kind === "process" && node.recipeId === smelt.id));
assert.ok(!preferredWithCycle.plant.components.some((node) => node.kind === "process" && node.recipeId === recycle.id));
assert.ok(preferredWithCycle.cycleInputs.length > 0);
const untimed = { ...wash, id: "craft", machine: "crafting_table" };
const conditionalTimed = { ...wash, conditional: true };
const timingPreference = createRecipeChainPlanner([untimed, conditionalTimed]);
assert.deepEqual(timingPreference.alternatives(resource).map(({ id }) => id), [conditionalTimed.id, untimed.id]);
const costlyOre = make("costly-ore", ore, [{ ...stone, amount: 32 }]);
const inputCostPlanner = createRecipeChainPlanner([smelt, wash, costlyOre]);
assert.equal(inputCostPlanner.defaultRecipe(resource)?.id, wash.id);
const duplicate = make("duplicate", sheet, [{ ...sheet, amount: 1 }], [{ resource: sheet, amount: 2 }]);
const duplication = createRecipeChainPlanner([duplicate]);
assert.deepEqual(duplication.alternatives(sheet).map(({ id }) => id), [duplicate.id]);
assert.equal(duplication.defaultRecipe(sheet), undefined);
assert.deepEqual(duplication.build(sheet, 60, createId, duplicate.id).cycleInputs, [sheet.id]);
const stoppedDuplicate = duplication.build(sheet, 60, createId, duplicate.id, undefined, { [resourceKey(sheet)]: null });
assert.ok(stoppedDuplicate.plant.components.some((node) => node.kind === "process" && node.recipeId === duplicate.id));
assert.ok(stoppedDuplicate.plant.components.some((node) => node.kind === "supply" && node.resource.id === sheet.id));
assert.deepEqual(stoppedDuplicate.cycleInputs, [], "an explicit stop should take precedence over a cycle warning");
const exchangeSheet = make("exchange-sheet", sheet, [{ ...item("#sheet-inputs"), alternatives: [sheet.id, ore.id], amount: 1 }]);
const exchanged = createRecipeChainPlanner([exchangeSheet, dig]).build(sheet, 60, createId, exchangeSheet.id, undefined, { [resourceKey(ore)]: dig.id });
assert.ok(exchanged.plant.components.some((node) => node.kind === "process" && node.recipeId === dig.id),
  "a cyclic option must not block a preferred producer for a different option");
assert.ok(exchanged.plant.connections.some(({ from, to }) => from.resource.id === ore.id && to.componentId === exchanged.rootId));
assert.deepEqual(exchanged.cycleInputs, []);
const brick = item("brick"), wall = item("wall");
const cutWall = make("cut-wall", wall, [{ ...brick, amount: 1 }]);
const reclaimStone = make("reclaim-stone", stone, [{ ...item("#stone-variants"), amount: 1, alternatives: [stone.id, wall.id] }]);
const cutStone = make("cut-stone", brick, [{ ...stone, amount: 1 }]);
const disc = make("disc", sheet, [{ ...stone, amount: 1 }]);
const stonePlanner = createRecipeChainPlanner([disc, cutStone, cutWall, reclaimStone]);
const stonePlan = stonePlanner.build(sheet, 60, createId);
assert.deepEqual(stonePlan.plant.components.filter((node) => node.kind === "process").map((node) => node.recipeId), [disc.id]);
assert.deepEqual(stonePlan.plant.components.filter((node) => node.kind === "supply").map((node) => node.resource.id), [stone.id]);
assert.equal(stonePlanner.defaultRecipe(stone), undefined);
assert.deepEqual(stonePlanner.alternatives(stone).map(({ id }) => id), [reclaimStone.id]);
const levels = Array.from({ length: 12 }, (_, index) => item(`level-${index}`));
const deepRecipes = levels.slice(1).map((level, index) => make(level.id, level, [{ ...levels[index], amount: 1 }]));
const deepPlan = createRecipeChainPlanner(deepRecipes).build(levels[11], 60, createId);
assert.ok(deepPlan.searchLimitedInputs.length > 0);
assert.ok(deepPlan.searchLimitedInputs.every((id) => deepRecipes.some((recipe) => recipe.output.id === id)));
assert.deepEqual(deepPlan.cycleInputs, []);
assert.ok(planner.build(resource, 60, createId, smelt.id).cycleInputs.includes(metal.id));
assert.deepEqual(planned.cycleInputs, [sheet.id]);
const lookup = new Map(chainRecipes.map((entry) => [entry.id, entry]));
const analysis = analyzePlantRates(planned.plant, lookup);
assert.equal(analysis.status, "balanced", analysis.issues.join("; "));
const rateOn = (graph: Plant, resource: Resource) => {
  const connection = graph.connections.find(({ from }) => from.resource.id === resource.id)!;
  const rate = analyzePlantRates(graph, lookup).connectionRates.find(({ connectionId }) => connectionId === connection.id)?.rate;
  return rate?.state === "derived" || rate?.state === "constrained" ? rate.perMinute : undefined;
};
assert.equal(rateOn(planned.plant, resource), 120);
assert.equal(rateOn(planned.plant, ore), 360);
assert.equal(rateOn(planned.plant, slag), 240);
const smeltNode = planned.plant.components.find((component) => component.kind === "process" && component.recipeId === smelt.id)!;
assert.ok((plantProcessMetrics(planned.plant, smeltNode.id, smelt, analysis).machineCount ?? 0) > 0);
const downstreamFlow = planned.plant.connections.find(({ from }) => from.componentId === smeltNode.id && from.resource.id === resource.id)!;
const swapped = planner.swap(planned.plant, smeltNode.id, wash.id, createId);
assert.equal(swapped.plant.connections.find(({ id }) => id === downstreamFlow.id)?.to, downstreamFlow.to);
assert.ok(swapped.plant.components.some(({ id }) => id === planned.rootId));
assert.ok(!swapped.plant.components.some(({ id }) => id === smeltNode.id));
assert.deepEqual(swapped.plant.constraints.filter(({ target }) => target.kind === "port-rate"), planned.plant.constraints.filter(({ target }) => target.kind === "port-rate"));
assert.equal(rateOn(swapped.plant, resource), 120);
assert.equal(rateOn(swapped.plant, sand), 480);
assert.deepEqual(swapped.cycleInputs, []);
const stoppedBranch = planner.stop(setPlantConnectionChannels(planned.plant, downstreamFlow.id, 3), smeltNode.id, createId);
assert.deepEqual(stoppedBranch.plant.components.find(({ id }) => id === stoppedBranch.rootId), { id: stoppedBranch.rootId, kind: "supply", resource });
assert.deepEqual(stoppedBranch.plant.connections.find(({ id }) => id === downstreamFlow.id), {
  ...downstreamFlow, from: { ...downstreamFlow.from, componentId: stoppedBranch.rootId }, channels: 3,
});
assert.deepEqual(stoppedBranch.plant.constraints.filter(({ target }) => target.kind === "port-rate"), planned.plant.constraints.filter(({ target }) => target.kind === "port-rate"));
assert.equal(analyzePlantRates(stoppedBranch.plant, lookup).status, "balanced");
assert.ok(stoppedBranch.removedComponentIds.has(smeltNode.id));
assert.ok(!stoppedBranch.plant.components.some((node) => node.kind === "process" && node.recipeId === dig.id));
const upstreamFlow = planned.plant.connections.find(({ to }) => to.componentId === smeltNode.id)!;
const upstreamCapped = setPlantConnectionChannels(planned.plant, upstreamFlow.id, 3);
assert.deepEqual(planner.swapOptions(upstreamCapped, smeltNode.id), { reason: "The branch has a channel cap." });
assert.throws(() => planner.swap(upstreamCapped, smeltNode.id, wash.id, createId), /channel cap/);
assert.throws(() => planner.stop(upstreamCapped, smeltNode.id, createId), /channel cap/);
const downstreamCapped = setPlantConnectionChannels(planned.plant, downstreamFlow.id, 3);
assert.equal(planner.swap(downstreamCapped, smeltNode.id, wash.id, createId).plant.connections.find(({ id }) => id === downstreamFlow.id)?.channels, 3);
const manual = addPlantRecipe({ id: "manual", components: [], connections: [], constraints: [] }, wash, createId);
assert.deepEqual(planner.swapOptions(manual.plant, manual.processId), { resource, recipes: [smelt] });
const manuallySetRpm = setPlantExactConstraints(manual.plant, [{ kind: "rpm", componentId: manual.processId }], 256, createId);
assert.deepEqual(planner.swapOptions(manuallySetRpm, manual.processId), { reason: "The branch has a custom constraint." });

const leftPlate = item("left-plate"), rightPlate = item("right-plate"), assembly = item("assembly");
const makeLeftPlate = make("left-plate", leftPlate, [{ ...metal, amount: 1 }]);
const makeRightPlate = make("right-plate", rightPlate, [{ ...resource, amount: 2 }]);
const joinPlates = make("join-plates", assembly, [{ ...leftPlate, amount: 1 }, { ...rightPlate, amount: 1 }]);
const routePlanner = createRecipeChainPlanner([joinPlates, makeLeftPlate, makeRightPlate, wash, smelt, dig]);
const routeRules = { [resourceKey(resource)]: smelt.id };
const processRecipes = (graph: Plant) => graph.components.flatMap((node) => node.kind === "process" ? [node.recipeId] : []);
const ordinaryPlates = routePlanner.build(assembly, 60, createId);
assert.ok(processRecipes(ordinaryPlates.plant).includes(wash.id));
const preferredPlates = routePlanner.build(assembly, 60, createId, undefined, undefined, routeRules);
assert.ok(processRecipes(preferredPlates.plant).includes(smelt.id));
assert.ok(!processRecipes(preferredPlates.plant).includes(wash.id));
assert.ok(processRecipes(routePlanner.build(assembly, 60, createId).plant).includes(wash.id), "rules must not affect later automatic plans");
const explicitPlates = routePlanner.build(assembly, 60, createId, joinPlates.id, undefined, routeRules);
assert.ok(processRecipes(explicitPlates.plant).includes(smelt.id));
assert.ok(!processRecipes(explicitPlates.plant).includes(wash.id));
const stoppedPlates = routePlanner.build(assembly, 60, createId, joinPlates.id, undefined, { [resourceKey(resource)]: null });
assert.deepEqual(processRecipes(stoppedPlates.plant), [joinPlates.id, makeLeftPlate.id, makeRightPlate.id]);
assert.deepEqual(stoppedPlates.cycleInputs, []);
assert.ok(stoppedPlates.plant.components.some((node) => node.kind === "supply" && node.resource.id === resource.id));
console.log("Plan chain rules: preferences follow repeated inputs, and stop replaces upstream production with a raw input");
const duplicateChain = (graph: Plant) =>
  duplicatePlantSelection(graph, graph.components.map(({ id }) => id), { createId, findRecipe: (id) => lookup.get(id) });
const plannedCopy = duplicateChain(planned.plant);
const copiedSmelt = plannedCopy.componentIdMap.get(smeltNode.id)!;
const importedCopy = parsePlantTransferYaml(plantTransferYaml(plannedCopy.plant, "graph", { positions: {}, portOrder: {} })).plant;
assert.deepEqual(planner.swapOptions(importedCopy, copiedSmelt), { resource, recipes: [wash] });
const swappedCopy = planner.swap(plannedCopy.plant, copiedSmelt, wash.id, createId);
assert.ok(swappedCopy.plant.components.some(({ id }) => id === smeltNode.id));
assert.ok(!swappedCopy.plant.components.some(({ id }) => id === copiedSmelt));
const oreNode = planned.plant.components.find((component) => component.kind === "process" && component.recipeId === dig.id)!;
const customCount = setPlantExactConstraints(planned.plant, [{ kind: "machine-count", componentId: oreNode.id }], 30, createId);
const defaultValueButCustom = setPlantExactConstraints(planned.plant, [{ kind: "rpm", componentId: oreNode.id }], 256, createId);
for (const protectedPlant of [customCount, defaultValueButCustom]) {
  assert.deepEqual(planner.swapOptions(protectedPlant, smeltNode.id), { reason: "The branch has a custom constraint." });
  assert.throws(() => planner.swap(protectedPlant, smeltNode.id, wash.id, createId), /custom constraint/);
  const copy = duplicateChain(protectedPlant);
  assert.deepEqual(planner.swapOptions(copy.plant, copy.componentIdMap.get(smeltNode.id)!), { reason: "The branch has a custom constraint." });
}

const extraSink = { id: "extra-sink", kind: "demand" as const, resource };
const secondSink: Plant = { ...planned.plant, components: [...planned.plant.components, extraSink], connections: [...planned.plant.connections, {
  id: "manual-secondary", from: downstreamFlow.from, to: { componentId: extraSink.id, direction: "input", resource }, secondary: true,
}] };
assert.deepEqual(planner.swapOptions(secondSink, smeltNode.id), { reason: "The upstream branch isn't exclusive to this output." });
assert.throws(() => planner.swap(secondSink, smeltNode.id, wash.id, createId), /isn't exclusive/);

const oreSink = { id: "ore-sink", kind: "demand" as const, resource: ore };
const sharedInput: Plant = { ...planned.plant, components: [...planned.plant.components, oreSink], connections: [...planned.plant.connections, {
  id: "shared-input", from: { componentId: oreNode.id, direction: "output", resource: ore }, to: { componentId: oreSink.id, direction: "input", resource: ore },
}] };
assert.deepEqual(planner.swapOptions(sharedInput, smeltNode.id), { reason: "The upstream branch isn't exclusive to this output." });

const raw = planner.build(sand, 20, createId);
assert.deepEqual(raw.plant.components.map(({ kind }) => kind), ["supply", "demand"]);
assert.equal(rateOn(raw.plant, sand), 20);
assert.throws(() => planner.build(sand, 0, createId), /greater than zero/);
assert.throws(() => planner.build(sand, 20, createId, smelt.id), /cannot produce/);

const left = item("left"), right = item("right"), shared = item("shared");
const assemble = make("assemble", sheet, [{ ...left, amount: 1 }, { ...right, amount: 1 }]);
const makeLeft = make("make-left", left, [{ ...shared, amount: 1 }]);
const makeRight = make("make-right", right, [{ ...shared, amount: 2 }]);
const makeShared = make("make-shared", shared, [{ ...ore, amount: 1 }]);
const alternateShared = make("z-alternate-shared", shared, [{ ...ore, amount: 2 }]);

function checkSharedPlan(recipes: Recipe[], incoming: Array<[string, number]>, outgoing: Array<[string, number]>) {
  const chainPlanner = createRecipeChainPlanner(recipes);
  const plan = chainPlanner.build(sheet, 60, createId);
  const { plant, depths } = plan;
  const lookup = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  const analysis = analyzePlantRates(plant, lookup);
  assert.equal(analysis.status, "balanced", analysis.issues.join("; "));
  assert.deepEqual([...depths.keys()].sort(), plant.components.map(({ id }) => id).sort());
  const pools = plant.components.filter((node) => node.kind === "pool" && node.resource.id === shared.id);
  assert.equal(pools.length, 1);
  const [pool] = pools;
  const endpoint = (id: string, connectionId: string): [string, number] => {
    const node = plant.components.find((node) => node.id === id)!;
    const rate = analysis.connectionRates.find((entry) => entry.connectionId === connectionId)?.rate;
    assert.ok(rate?.state === "derived" || rate?.state === "constrained");
    return [node.kind === "process" ? node.recipeId : node.kind, rate.perMinute];
  };
  assert.deepEqual(plant.connections.filter(({ to }) => to.componentId === pool.id)
    .map(({ from, id }) => endpoint(from.componentId, id)).sort(), incoming.sort());
  assert.deepEqual(plant.connections.filter(({ from }) => from.componentId === pool.id)
    .map(({ to, id }) => endpoint(to.componentId, id)).sort(), outgoing.sort());
  return { chainPlanner, plan, lookup };
}

const fork = [[makeLeft.id, 60], [makeRight.id, 120]] satisfies Array<[string, number]>;
const sharedPlan = checkSharedPlan([assemble, makeLeft, makeRight, makeShared, alternateShared], [[makeShared.id, 180]], fork);
const sharedProcess = sharedPlan.plan.plant.components.find((node) => node.kind === "process" && node.recipeId === makeShared.id)!;
assert.deepEqual(sharedPlan.chainPlanner.swapOptions(sharedPlan.plan.plant, sharedProcess.id), { resource: shared, recipes: [alternateShared] });
const sharedSwap = sharedPlan.chainPlanner.swap(sharedPlan.plan.plant, sharedProcess.id, alternateShared.id, createId);
assert.equal(analyzePlantRates(sharedSwap.plant, sharedPlan.lookup).status, "balanced");
checkSharedPlan([assemble, makeLeft, makeRight], [["supply", 180]], fork);

const leftWithByproduct = (amount: number) => make("left-with-byproduct", left, [{ ...stone, amount: 12 }], [
  { resource: left, amount: 1 }, { resource: shared, amount },
]);
const surplus = leftWithByproduct(3);
const surplusPlan = checkSharedPlan([assemble, surplus, makeRight, makeShared],
  [[surplus.id, 180]], [[makeRight.id, 120], ["demand", 60]]);
assert.ok(!surplusPlan.plan.plant.components.some((node) => node.kind === "process" && node.recipeId === makeShared.id));
assert.ok(!surplusPlan.plan.plant.components.some((node) => node.kind === "supply" && node.resource.id === ore.id));

const exact = leftWithByproduct(2);
checkSharedPlan([assemble, exact, makeRight, makeShared], [[exact.id, 120]], [[makeRight.id, 120]]);
const deficit = leftWithByproduct(1);
checkSharedPlan([assemble, deficit, makeRight], [[deficit.id, 60], ["supply", 60]], [[makeRight.id, 120]]);
checkSharedPlan([assemble, deficit, makeRight, makeShared], [[deficit.id, 60], [makeShared.id, 60]], [[makeRight.id, 120]]);

const rightWithByproduct = make("right-with-byproduct", right, [{ ...sand, amount: 1 }], [
  { resource: right, amount: 1 }, { resource: shared, amount: 4 },
]);
checkSharedPlan([assemble, deficit, rightWithByproduct], [[deficit.id, 60], [rightWithByproduct.id, 240]], [["demand", 300]]);

assert.ok(!planned.plant.components.some(({ kind }) => kind === "pool"));

const realRecipes = listRecipes();
const realPlanner = createRecipeChainPlanner(realRecipes);
const realLookup = new Map(realRecipes.map((recipe) => [recipe.id, recipe]));
const blackCap = item("railways:black_conductor_cap");
const dyeBlackCap = "railways:dying_existing_cap_black";
const capPlan = realPlanner.build(blackCap, 1, createId, dyeBlackCap);
assert.deepEqual(processRecipes(capPlan.plant).filter((id) => id.includes("dying_existing_cap_")), [dyeBlackCap],
  "recoloring an interchangeable cap must not introduce more recolors");
const recolorsOnly = createRecipeChainPlanner(realRecipes.filter(({ id }) => id.includes("dying_existing_cap_")));
const rawCapPlan = recolorsOnly.build(blackCap, 1, createId, dyeBlackCap);
const capInput = rawCapPlan.plant.connections.find(({ to }) => to.componentId === rawCapPlan.rootId && to.resource.id === "#railways:conductor_caps");
assert.ok(capInput && rawCapPlan.plant.components.some(({ id, kind }) => id === capInput.from.componentId && kind === "supply"));
const blackSeat = item("create:black_seat"), redSeat = item("create:red_seat"), blueSeat = item("create:blue_seat");
const recolorBlackSeat = "create:crafting/kinetics/black_seat_from_other_seat";
const recolorRedSeat = "create:crafting/kinetics/red_seat_from_other_seat";
const craftBlueSeat = "create:crafting/kinetics/blue_seat";
const seatPlanner = createRecipeChainPlanner([recolorBlackSeat, recolorRedSeat, craftBlueSeat].map((id) => realLookup.get(id)!));
const seatRules = { [resourceKey(redSeat)]: recolorRedSeat };
const seatPlan = seatPlanner.build(blackSeat, 1, createId, recolorBlackSeat, undefined, seatRules);
assert.deepEqual(processRecipes(seatPlan.plant), [recolorBlackSeat, recolorRedSeat, craftBlueSeat]);
const redSeatProcess = seatPlan.plant.components.find((node) => node.kind === "process" && node.recipeId === recolorRedSeat)!;
assert.ok(seatPlan.plant.connections.some(({ from, to }) => from.resource.id === blueSeat.id && to.componentId === redSeatProcess.id));
assert.deepEqual(seatPlan.cycleInputs, []);
const arm = realPlanner.build(item("create:mechanical_arm"), 1, createId);
const lava = arm.plant.components.find((node) => node.kind === "process" && node.recipeId === "createrate:natural/dripstone_lava");
assert.ok(lava);
const lavaSwap = realPlanner.swap(arm.plant, lava.id, "create:mixing/lava_from_cobble", createId);
const lavaMixerInput = lavaSwap.plant.connections.find(({ to }) => to.componentId === lavaSwap.rootId);
assert.ok(lavaMixerInput);
assert.ok(lavaSwap.plant.components.some((node) => node.id === lavaMixerInput.from.componentId &&
  node.kind === "process" && node.recipeId === "createrate:drilling/cobblestone_generator"));
assert.deepEqual(lavaSwap.searchLimitedInputs, []);

for (const [target, pooledItem] of [
  ["minecraft:powered_rail", "create:experience_nugget"],
  ["create:fluid_pipe", "minecraft:copper_ingot"],
]) {
  const plan = realPlanner.build(item(target), 60, createId);
  const pool = plan.plant.components.find((node) => node.kind === "pool" && node.resource.id === pooledItem);
  assert.ok(pool, pooledItem);
  const options = realPlanner.swapOptions(plan.plant, plan.rootId);
  assert.ok(options && !("reason" in options), JSON.stringify(options));
  const replaced = realPlanner.swap(plan.plant, plan.rootId, options.recipes[0].id, createId);
  assert.ok(replaced.removedComponentIds.has(pool.id));
  assert.equal(analyzePlantRates(replaced.plant, realLookup).status, "balanced");
}
