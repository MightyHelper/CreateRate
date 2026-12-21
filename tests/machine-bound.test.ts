#!/usr/bin/env -S node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { addPlantRecipe, analyzePlantRates, capacityForRecipe, createPlant, feasibleTimingsForRecipe, getRecipe, parsePlantTransferYaml, plantTransferYaml, recipesProducing, timingForRecipe } from "../src/core.ts";
import { resourceKey, setPlantConnectionChannels } from "../src/plant.ts";
import type { Plant, PlantConnection } from "../src/plant.ts";
import type { RateValue } from "../src/plant-analysis.ts";
import { plantProcessMetrics } from "../src/core/plant-analysis.ts";
import { summarizeEquipment } from "../src/ui/plant-summaries.ts";
import { defaultRateDisplayUnits } from "../src/core/rate-units.ts";
import { machineCountDisplay, stressQuantity } from "../src/ui/quantity-display.ts";
import { flowThroughput, transportRpmByProcess } from "../src/core/transport-throughput.ts";
import { listRecipes } from "../src/recipes.ts";
import { createRecipeChainPlanner } from "../src/core/recipe-chain.ts";
import machineLayoutRules from "../data/machine-layout-rules.json";

const plant = parsePlantTransferYaml(readFileSync(new URL("../tests/resources/machine-bound.yaml", import.meta.url), "utf8")).plant;
const process = plant.components.find((component) => component.kind === "process" && component.recipeId === "create:mixing/andesite_alloy");
assert.ok(process && process.kind === "process");
plant.constraints = plant.constraints.filter((constraint) => !(constraint.target.kind === "machine-count" && constraint.target.componentId === process.id));
plant.constraints.push({ id: "rate-cap", kind: "bound", relation: "at-most", value: 10,
  target: { kind: "port-rate", port: { componentId: "sink-7a4f615b-b895-4ea5-b006-27e942944425", direction: "input", resource: { type: "item", id: "create:andesite_alloy" } } } });
const recipe = getRecipe(process.recipeId);
assert.ok(recipe);
const analysis = analyzePlantRates(plant);
const metrics = plantProcessMetrics(plant, process.id, recipe, analysis);
assert.equal(metrics.machineCountIsMaximum, true);
assert.equal(metrics.machineCount, 1);

let nextId = 0;
const added = addPlantRecipe(createPlant("default-rpm"), recipe, (prefix) => `${prefix}-${nextId++}`);
assert.ok(added.plant.constraints.some((constraint) => constraint.target.kind === "rpm" && constraint.target.componentId === added.processId && constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 256));

const brewing = getRecipe("minecraft:brewing/lingering/strong_strength");
assert.ok(brewing);
const brewingPlant = addPlantRecipe(createPlant("brewing"), brewing, (prefix) => `${prefix}-${nextId++}`).plant;
const exportedBrewing = parsePlantTransferYaml(plantTransferYaml(brewingPlant, "full", { positions: {}, portOrder: {} })).plant;
assert.ok(!exportedBrewing.constraints.some(({ target }) => target.kind === "rpm"), "manual Brewing Stand export should not contain an RPM constraint");

const furnace = getRecipe("minecraft:iron_ingot_from_smelting_iron_ore");
assert.ok(furnace);
for (const nonKinetic of [brewing, furnace]) {
  const { plant: fixedPlant, processId } = addPlantRecipe(createPlant("fixed"), nonKinetic, (prefix) => `${prefix}-${nextId++}`);
  const fixedMetrics = plantProcessMetrics(fixedPlant, processId, nonKinetic);
  assert.equal(fixedMetrics.rpm, undefined);
  assert.equal(fixedMetrics.stressPerMachine, 0);
  for (const [relation, value, violated] of [["equals", 1, true], ["at-least", 1, true], ["equals", 0, false], ["at-most", 1, false]] as const) {
    const constrained = { ...fixedPlant, constraints: [...fixedPlant.constraints, {
      id: "stress", kind: "bound" as const, relation, value, target: { kind: "stress" as const, componentId: processId },
    }] };
    const result = analyzePlantRates(constrained);
    assert.equal(result.issues.includes(`${processId} stress usage 0 SU violates its constraint`), violated, `${nonKinetic.id}: ${relation} ${value}`);
  }
}

const blazeCake = getRecipe("create:filling/blaze_cake");
assert.ok(blazeCake);
const { plant: spoutPlant, processId: spoutId, createdComponents: spoutEndpoints } = addPlantRecipe(createPlant("spout"), blazeCake, (prefix) => `${prefix}-${nextId++}`);
const cakeSink = spoutEndpoints.find(({ kind }) => kind === "demand");
assert.ok(cakeSink && cakeSink.kind === "demand");
const cakeDemand = { id: "cake-demand", kind: "bound" as const, relation: "equals" as const, value: 6.75,
  target: { kind: "port-rate" as const, port: { componentId: cakeSink.id, direction: "input" as const, resource: cakeSink.resource } } };
spoutPlant.constraints.push(cakeDemand);
const spoutMetrics = (plant: typeof spoutPlant) => plantProcessMetrics(plant, spoutId, blazeCake, analyzePlantRates(plant));
assert.equal(spoutMetrics(spoutPlant).machineCount, 1);
assert.equal(spoutMetrics(spoutPlant).machineCountIsMinimum, true);
const noSpoutRpm = { ...spoutPlant, constraints: [cakeDemand] };
assert.equal(spoutMetrics(noSpoutRpm).machineCount, 1);
assert.deepEqual(stressQuantity(spoutPlant, spoutId, spoutMetrics(spoutPlant), { value: 1, relation: "minimum" }), { value: 0, relation: "exact" });
assert.deepEqual(stressQuantity(noSpoutRpm, spoutId, spoutMetrics(noSpoutRpm), undefined), { value: 0, relation: "exact" });
assert.equal(analyzePlantRates({ ...noSpoutRpm, constraints: [...noSpoutRpm.constraints, {
  id: "spout-stress", target: { kind: "stress", componentId: spoutId }, kind: "bound", relation: "at-least", value: 1,
}] }).status, "conflicting");
const spoutTiming = timingForRecipe(blazeCake.id, 256);
assert.equal(spoutTiming.firstBatchTicks, 15);
assert.equal(spoutTiming.cycleTicks, 21);
assert.equal(spoutTiming.outputPerMinute, 1200 / 21);
assert.deepEqual(spoutTiming, timingForRecipe(blazeCake.id, 0));
const exactCapacityPlant = { ...spoutPlant, constraints: [{
  ...cakeDemand, value: spoutTiming.outputPerMinute * (1 + Number.EPSILON),
}] };
const twoSpouts = { ...noSpoutRpm, constraints: [{ ...cakeDemand, value: 60 }] };
assert.equal(spoutMetrics(twoSpouts).machineCount, 2);
assert.equal(analyzePlantRates({ ...twoSpouts, constraints: [...twoSpouts.constraints, {
  id: "spout-cap", target: { kind: "machine-count", componentId: spoutId }, kind: "bound", relation: "at-most", value: 1,
}] }).status, "conflicting");

const mixerSink = added.createdComponents.find(({ kind }) => kind === "demand");
assert.ok(mixerSink && mixerSink.kind === "demand");
const mixerBounds = [
  ...added.plant.constraints,
  { id: "alloy-demand", kind: "bound" as const, relation: "equals" as const, value: 10,
    target: { kind: "port-rate" as const, port: { componentId: mixerSink.id, direction: "input" as const, resource: mixerSink.resource } } },
  { id: "mixer-min", kind: "bound" as const, relation: "at-least" as const, value: 3,
    target: { kind: "machine-count" as const, componentId: added.processId } },
  { id: "mixer-power", kind: "power-of-two" as const, target: { kind: "machine-count" as const, componentId: added.processId } },
];
const boundedMixer = { ...added.plant, constraints: mixerBounds };
const boundedMixerAnalysis = analyzePlantRates(boundedMixer);
assert.notEqual(boundedMixerAnalysis.status, "conflicting");
const boundedMixerMetrics = plantProcessMetrics(boundedMixer, added.processId, recipe, boundedMixerAnalysis);
assert.deepEqual({
  spoutsAtCapacity: spoutMetrics(exactCapacityPlant).machineCount,
  mixerStress: stressQuantity(boundedMixer, added.processId, boundedMixerMetrics, machineCountDisplay(boundedMixer, added.processId, boundedMixerMetrics).quantity),
}, {
  spoutsAtCapacity: 1,
  mixerStress: { value: 4096, relation: "minimum" },
});

const cappedMixer = { ...added.plant, constraints: [
  ...added.plant.constraints,
  { id: "alloy-cap", kind: "bound" as const, relation: "at-most" as const, value: 10,
    target: { kind: "port-rate" as const, port: { componentId: mixerSink.id, direction: "input" as const, resource: mixerSink.resource } } },
  { id: "mixer-cap", kind: "bound" as const, relation: "at-most" as const, value: 10,
    target: { kind: "machine-count" as const, componentId: added.processId } },
  { id: "mixer-power", kind: "power-of-two" as const, target: { kind: "machine-count" as const, componentId: added.processId } },
] };
const cappedMixerAnalysis = analyzePlantRates(cappedMixer);
assert.notEqual(cappedMixerAnalysis.status, "conflicting");
assert.deepEqual(summarizeEquipment({
  plant: cappedMixer, recipesById: new Map([[recipe.id, recipe]]), rateAnalysis: cappedMixerAnalysis,
  machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
}).stress, { value: 8192, relation: "maximum" });
for (const relation of ["at-most", "equals"] as const) {
  const stressCappedMixer = { ...cappedMixer, constraints: [...cappedMixer.constraints, {
    id: "mixer-stress", kind: "bound" as const, relation, value: 2048,
    target: { kind: "stress" as const, componentId: added.processId },
  }] };
  const stressCappedAnalysis = analyzePlantRates(stressCappedMixer);
  assert.notEqual(stressCappedAnalysis.status, "conflicting");
  assert.deepEqual(summarizeEquipment({
    plant: stressCappedMixer, recipesById: new Map([[recipe.id, recipe]]), rateAnalysis: stressCappedAnalysis,
    machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
  }).stress, { value: 2048, relation: relation === "equals" ? "exact" : "maximum" });
}

const item = { type: "item" as const, id: "minecraft:iron_ingot" };
const water = { type: "fluid" as const, id: "minecraft:water" };
const itemFlow = { id: "item", from: { componentId: "a", direction: "output" as const, resource: item }, to: { componentId: "b", direction: "input" as const, resource: item } };
const fluidFlow = { ...itemFlow, id: "fluid", from: { ...itemFlow.from, resource: water }, to: { ...itemFlow.to, resource: water } };
const linePlant = createPlant("transport");
for (const [componentId, value] of [["a", 64], ["b", 15]] as const) {
  linePlant.constraints.push({ id: componentId, target: { kind: "rpm", componentId }, kind: "bound", relation: "equals", value });
}
const lineRpm = transportRpmByProcess(linePlant);
const derived = (perMinute: number) => ({ state: "derived" as const, perMinute });
const throughputWarnings = (flow: PlantConnection, rate: RateValue, rpm: ReadonlyMap<string, number>) =>
  flowThroughput({ ...flow, channels: 1 }, rate, rpm)?.warnings?.flatMap((warning) => {
    if (warning.component === "Channel cap" || warning.component === "Spout") return [];
    const { requiredChannels, availableChannels, ...limit } = warning;
    return [limit];
  }) ?? [];
const andesite = { component: "Andesite funnel", capacityPerMinute: 1200 / 9 };
assert.deepEqual(throughputWarnings(itemFlow, derived(1200 / 9), lineRpm), []);
assert.deepEqual(throughputWarnings(itemFlow, derived(2400), lineRpm), [andesite]);
assert.deepEqual(throughputWarnings(itemFlow, { state: "underconstrained", minimum: 2401 }, lineRpm), [
  { component: "Belt", capacityPerMinute: 2400, rpm: 15 }, andesite,
]);
assert.deepEqual(throughputWarnings(itemFlow, derived(9000), new Map()), [
  andesite, { component: "Brass funnel", capacityPerMinute: (1200 / 9) * 64 },
]);
assert.deepEqual(throughputWarnings(itemFlow, { state: "underconstrained", minimum: 0, maximum: 9000 }, lineRpm), []);
assert.deepEqual(throughputWarnings(itemFlow, { state: "conflict" }, lineRpm), []);
assert.deepEqual(throughputWarnings(fluidFlow, derived(8400), lineRpm), []);
assert.deepEqual(throughputWarnings(fluidFlow, derived(8401), lineRpm), [{ component: "Mechanical pump", capacityPerMinute: 8400, rpm: 15 }]);
assert.deepEqual(flowThroughput(itemFlow, derived(2400), lineRpm), { requiredChannels: 18, channels: 18 });
assert.deepEqual(flowThroughput(fluidFlow, derived(8401), lineRpm), { requiredChannels: 2, channels: 2 });
assert.deepEqual(flowThroughput({ ...fluidFlow, channels: 1 }, derived(8401), lineRpm)?.warnings, [
  { component: "Mechanical pump", capacityPerMinute: 8400, rpm: 15, requiredChannels: 2, availableChannels: 1 },
]);
assert.deepEqual(flowThroughput({ ...fluidFlow, channels: 2 }, derived(8401), lineRpm), { requiredChannels: 2, channels: 2 });
assert.equal(flowThroughput(fluidFlow, derived(1), new Map([["a", 0]]))?.requiredChannels, Infinity);
assert.deepEqual(flowThroughput(itemFlow, { state: "underconstrained", minimum: 270, maximum: 550 }, lineRpm), { requiredChannels: 3, channels: 3 });

const parallel: Plant = {
  id: "parallel",
  components: [{ id: "a", kind: "supply", resource: item }, { id: "b", kind: "demand", resource: item }],
  connections: [{ ...itemFlow, channels: 3 }, { ...itemFlow, id: "bypass" }],
  constraints: [{ id: "target", kind: "bound", target: { kind: "port-rate", port: itemFlow.to }, relation: "equals", value: 700 }],
};
const routed = analyzePlantRates(parallel);
assert.deepEqual(routed.connectionRates.map(({ rate }) => rate), [
  { state: "underconstrained", minimum: 0, maximum: 400 },
  { state: "underconstrained", minimum: 300, maximum: 700 },
]);
assert.ok(routed.connectionRates.every(({ warnings }) => !warnings));
const insufficientParallel = analyzePlantRates(setPlantConnectionChannels(parallel, "bypass", 2));
assert.equal(insufficientParallel.status, "underconstrained");
assert.deepEqual(insufficientParallel.connectionRates[1].warnings, [{ ...andesite, requiredChannels: 3, availableChannels: 2 }]);
const discreteParallel: Plant = {
  ...parallel,
  connections: [{ ...itemFlow, channels: 4 }, { ...itemFlow, id: "bypass", channels: 4 }, { ...itemFlow, id: "overflow", channels: 1 }],
  constraints: [
    { ...parallel.constraints[0], kind: "bound", relation: "equals", value: 1000 },
    ...parallel.connections.map(({ id }) => ({ id, target: { kind: "connection-rate" as const, connectionId: id }, kind: "power-of-two" as const })),
  ],
};
const discreteRouted = analyzePlantRates(discreteParallel);
assert.equal(discreteRouted.status, "underconstrained");
assert.deepEqual(discreteRouted.connectionRates[2].warnings, [{ component: "Channel cap", availableChannels: 1 }]);
const single = { ...parallel, connections: parallel.connections.slice(0, 1) };
const capped = analyzePlantRates(single);
assert.equal(capped.status, "balanced");
assert.deepEqual(capped.connectionRates[0].warnings, [{ ...andesite, requiredChannels: 6, availableChannels: 3 }]);
const enough = analyzePlantRates(setPlantConnectionChannels(single, "item", 6));
assert.deepEqual(enough.connectionRates[0].rate, capped.connectionRates[0].rate);
assert.equal(enough.connectionRates[0].warnings, undefined);

const { calculateTiming } = await import("../src/timing.ts");
const duplicateOutcomeRecipe = { ...recipe, outputs: [
  { resource: recipe.output, amount: 1 }, { resource: recipe.output, amount: 1 },
  { resource: { type: "item" as const, id: "example:byproduct" }, amount: 20 },
], outputAmount: 1 };
const perMachine = calculateTiming(duplicateOutcomeRecipe, 256).batchesPerMinute * calculateTiming(duplicateOutcomeRecipe, 256).runsPerCycle * 2;
assert.equal(calculateTiming(duplicateOutcomeRecipe, 256).outputPerMinute, perMachine);
const outputAnalysis = { status: "balanced" as const, issues: [], connectionRates: [], portRates: [{ port: { componentId: process.id, direction: "output" as const, resource: recipe.output }, rate: { state: "derived" as const, perMinute: perMachine * 2 } }] };
const unconstrained = { ...plant, constraints: [{ id: "rpm", kind: "bound" as const, relation: "equals" as const, value: 256, target: { kind: "rpm" as const, componentId: process.id } }] };
assert.equal(plantProcessMetrics(unconstrained, process.id, duplicateOutcomeRecipe, outputAnalysis).machineCount, 2);

const crushingId = "create:crushing/amethyst_block";
const crushing = getRecipe(crushingId);
assert.ok(crushing);
const crushingTiming = timingForRecipe(crushingId, 64, 1);
assert.equal(crushingTiming.outputPerMinute, 525);
const capacity = capacityForRecipe(crushingId, 64, { "item:minecraft:amethyst_block": 150 }, 525, 1);
assert.equal(capacity.inputLimitedOutputPerMinute, 525);
assert.equal(capacity.machinesForTarget, 1);
assert.equal(capacity.targetInputRates["item:minecraft:amethyst_block"], 150);
const feasible = feasibleTimingsForRecipe(crushingId, { rpm: 64, stackSize: 1, targetOutputPerMinute: 500 });
assert.equal(feasible.status, "determined");
assert.equal(feasible.operatingPoints[0].capacityPerMachine, 525);

const paint = getRecipe("railways:mixing/palettes/dye/chartreuse_from_yellow_green");
assert.ok(paint);
assert.equal(paint.inputs.length, 2);
assert.deepEqual(paint.inputs.map(({ nbt, amount }) => [nbt, amount]), [[{ Color: "yellow" }, 125], [{ Color: "green" }, 125]]);
assert.deepEqual(paint.output.nbt, { Color: "chartreuse" });
assert.ok(recipesProducing(resourceKey(paint.output)).some(({ id }) => id === paint.id));
assert.ok(recipesProducing("fluid:railways:paint").length > recipesProducing(resourceKey(paint.output)).length);
assert.ok(recipesProducing(resourceKey(paint.output)).every((recipe) => recipe.outputs.some(({ resource }) => resourceKey(resource) === resourceKey(paint.output))));
const { ingredientAccepts, collectRecipeItems } = await import("../src/recipe-queries.ts");
assert.equal(ingredientAccepts(paint.inputs[0], { type: "fluid", id: "railways:paint", nbt: { Color: "yellow", extra: 1 } }), true);
assert.equal(ingredientAccepts(paint.inputs[0], paint.inputs[1]), false);
assert.equal(ingredientAccepts({ type: "fluid", id: "railways:paint" }, paint.inputs[0]), true);
assert.equal(collectRecipeItems([paint], {}, {}).filter(({ id }) => id === "railways:paint").length, 3);
const paintPlant = addPlantRecipe(createPlant("paint"), paint, (prefix) => `${prefix}-${nextId++}`).plant;
const paintAnalysis = analyzePlantRates(paintPlant);
assert.notEqual(paintAnalysis.status, "invalid", paintAnalysis.issues.join(", "));
assert.equal(paintAnalysis.portRates.filter(({ port }) => port.direction === "input" && port.resource.id === "railways:paint" && "nbt" in port.resource).length >= 2, true);
const roundTrip = parsePlantTransferYaml(plantTransferYaml(paintPlant, "graph", { positions: {}, portOrder: {} })).plant;
assert.deepEqual(roundTrip.components.filter((component) => component.kind === "supply").map((component) => component.kind === "supply" && component.resource.nbt), [{ Color: "yellow" }, { Color: "green" }]);
assert.deepEqual(roundTrip.components.find((component) => component.kind === "demand")?.resource.nbt, { Color: "chartreuse" });

const mixer = { ...recipe, machine: "mechanical_mixer" };
const operatingPlant = { id: "operating", components: [{ id: "mixer", kind: "process" as const, recipeId: mixer.id }], connections: [], constraints: [{ id: "rpm", kind: "bound" as const, relation: "equals" as const, value: 1, target: { kind: "rpm" as const, componentId: "mixer" } }] };
const { analyzePlantRates: analyzeWithRecipes } = await import("../src/core/plant-analysis.ts");
const invalidOperating = analyzeWithRecipes(operatingPlant, new Map([[mixer.id, mixer]]));
assert.equal(invalidOperating.status, "conflicting");
assert.ok(invalidOperating.issues.some((issue) => issue.includes("at least 32 RPM")));
const validOperating = { ...operatingPlant, constraints: [{ ...operatingPlant.constraints[0], value: 32 }] };
assert.notEqual(analyzeWithRecipes(validOperating, new Map([[mixer.id, mixer]])).status, "conflicting");
const unsupported = { ...mixer, machine: "unsupported" };
assert.notEqual(analyzeWithRecipes(operatingPlant, new Map([[unsupported.id, unsupported]])).status, "conflicting");

const wheels = { ...recipe, machine: "crushing_wheels" };
const equipmentPlant = { ...createPlant("equipment"), components: [
  { id: "wheels", kind: "process" as const, recipeId: crushingId },
  { id: "another-wheels", kind: "process" as const, recipeId: crushingId },
], constraints: [
  { id: "speed", kind: "bound" as const, relation: "equals" as const, value: 64, target: { kind: "rpm" as const, componentId: "wheels" } },
  { id: "count", kind: "bound" as const, relation: "equals" as const, value: 3, target: { kind: "machine-count" as const, componentId: "wheels" } },
] };
const equipment = summarizeEquipment({
  plant: equipmentPlant, recipesById: new Map([[crushingId, crushing]]),
  machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
});
assert.deepEqual(equipment.equipment.get("crushing_wheel"), { quantity: { value: 6, relation: "exact" }, unresolved: true });
assert.deepEqual(equipment.stress, { value: 3072, relation: "exact" });
assert.equal(equipment.missingStress, 1);

const precision = getRecipe("create:sequenced_assembly/precision_mechanism");
assert.ok(precision?.sequence?.some(({ machine }) => machine === "deployer"));
const precisionProcess = { id: "precision", kind: "process" as const, recipeId: precision.id };
const precisionPlant = { ...createPlant("precision"), components: [precisionProcess] };
assert.equal(plantProcessMetrics(precisionPlant, precisionProcess.id, precision).stressPerMachine, undefined);
assert.equal(summarizeEquipment({
  plant: precisionPlant, recipesById: new Map([[precision.id, precision]]),
  machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
}).missingStress, 1);

const wheelPlant = { ...operatingPlant, components: [{ id: "mixer", kind: "process" as const, recipeId: wheels.id }], constraints: [{ ...operatingPlant.constraints[0], value: 0 }] };
assert.equal(analyzeWithRecipes(wheelPlant, new Map([[wheels.id, wheels]])).status, "conflicting");
const invalidStack = { ...wheelPlant, constraints: [{ id: "stack", kind: "bound" as const, relation: "equals" as const, value: 0, target: { kind: "stack-size" as const, componentId: "mixer" } }] };
assert.equal(analyzeWithRecipes(invalidStack, new Map([[wheels.id, wheels]])).status, "conflicting");
const unknownWheel = { ...wheelPlant, constraints: [] };
assert.notEqual(analyzeWithRecipes(unknownWheel, new Map([[wheels.id, wheels]])).status, "conflicting");

const boundedRpm = (value: number) => ({ ...operatingPlant, constraints: [{ ...operatingPlant.constraints[0], relation: "at-most" as const, value }] });
assert.equal(analyzeWithRecipes(boundedRpm(1), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.equal(analyzeWithRecipes(boundedRpm(31), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(boundedRpm(32), new Map([[mixer.id, mixer]])).status, "conflicting");
const boundedStack = { ...wheelPlant, constraints: [{ id: "stack-max", kind: "bound" as const, relation: "at-most" as const, value: 0, target: { kind: "stack-size" as const, componentId: "mixer" } }] };
assert.equal(analyzeWithRecipes(boundedStack, new Map([[wheels.id, wheels]])).status, "conflicting");

const jointLimits = (count: number, stress: number) => ({ ...operatingPlant, constraints: [
  { id: "rpm-min", kind: "bound" as const, relation: "at-least" as const, value: 32, target: { kind: "rpm" as const, componentId: "mixer" } },
  { id: "count", kind: "bound" as const, relation: "equals" as const, value: count, target: { kind: "machine-count" as const, componentId: "mixer" } },
  { id: "stress-max", kind: "bound" as const, relation: "at-most" as const, value: stress, target: { kind: "stress" as const, componentId: "mixer" } },
] });
assert.equal(analyzeWithRecipes(jointLimits(2, 1), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(jointLimits(2, 256), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(jointLimits(0, 0), new Map([[mixer.id, mixer]])).status, "conflicting");

const withoutRpm = (count: number, stress: number) => ({ ...jointLimits(count, stress), constraints: jointLimits(count, stress).constraints.filter(({ id }) => id !== "rpm-min") });
assert.equal(analyzeWithRecipes(withoutRpm(2, 1), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(withoutRpm(2, 256), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(withoutRpm(0, 0), new Map([[mixer.id, mixer]])).status, "conflicting");
const withPowerMinimum = (stress: number) => ({ ...jointLimits(3, stress), constraints: [
  ...jointLimits(3, stress).constraints.map((constraint) => constraint.id === "count" ? { ...constraint, relation: "at-least" as const } : constraint),
  { id: "power", kind: "power-of-two" as const, target: { kind: "machine-count" as const, componentId: "mixer" } },
] });
assert.equal(analyzeWithRecipes(withPowerMinimum(384), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(withPowerMinimum(512), new Map([[mixer.id, mixer]])).status, "conflicting");

const upperOperating = (minimumStress: number, bounded = true) => ({ ...operatingPlant, constraints: [
  ...(bounded ? [{ id: "rpm-max", kind: "bound" as const, relation: "at-most" as const, value: 32, target: { kind: "rpm" as const, componentId: "mixer" } }] : []),
  { id: "machine-max", kind: "bound" as const, relation: "at-most" as const, value: 2, target: { kind: "machine-count" as const, componentId: "mixer" } },
  { id: "stress-min", kind: "bound" as const, relation: "at-least" as const, value: minimumStress, target: { kind: "stress" as const, componentId: "mixer" } },
] });
assert.equal(analyzeWithRecipes(upperOperating(257), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(upperOperating(256), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(upperOperating(257, false), new Map([[mixer.id, mixer]])).status, "conflicting");

const discreteRpm = (stress: number, power: boolean) => ({ ...operatingPlant, constraints: [
  { id: "rpm-min", kind: "bound" as const, relation: "at-least" as const, value: 33, target: { kind: "rpm" as const, componentId: "mixer" } },
  { id: "count", kind: "bound" as const, relation: "equals" as const, value: 1, target: { kind: "machine-count" as const, componentId: "mixer" } },
  { id: "stress-max", kind: "bound" as const, relation: "at-most" as const, value: stress, target: { kind: "stress" as const, componentId: "mixer" } },
  ...(power ? [{ id: "rpm-power", kind: "power-of-two" as const, target: { kind: "rpm" as const, componentId: "mixer" } }] : []),
] });
assert.equal(analyzeWithRecipes(discreteRpm(132, true), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(discreteRpm(256, true), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(discreteRpm(132, false), new Map([[mixer.id, mixer]])).status, "conflicting");

const discreteProduct = (stress: number) => ({ ...operatingPlant, constraints: [
  { id: "rpm-min", kind: "bound" as const, relation: "at-least" as const, value: 32, target: { kind: "rpm" as const, componentId: "mixer" } },
  { id: "rpm-max", kind: "bound" as const, relation: "at-most" as const, value: 64, target: { kind: "rpm" as const, componentId: "mixer" } },
  { id: "rpm-power", kind: "power-of-two" as const, target: { kind: "rpm" as const, componentId: "mixer" } },
  { id: "count-max", kind: "bound" as const, relation: "at-most" as const, value: 2, target: { kind: "machine-count" as const, componentId: "mixer" } },
  { id: "count-power", kind: "power-of-two" as const, target: { kind: "machine-count" as const, componentId: "mixer" } },
  { id: "stress", kind: "bound" as const, relation: "equals" as const, value: stress, target: { kind: "stress" as const, componentId: "mixer" } },
] });
assert.equal(analyzeWithRecipes(discreteProduct(192), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(discreteProduct(256), new Map([[mixer.id, mixer]])).status, "conflicting");
const integerProduct = (stress: number) => ({ ...discreteProduct(stress), constraints: discreteProduct(stress).constraints.map((constraint) => constraint.id === "rpm-power" ? { ...constraint, kind: "integer" as const } : constraint) });
assert.equal(analyzeWithRecipes(integerProduct(130), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(integerProduct(128), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.equal(analyzeWithRecipes(integerProduct(404), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(integerProduct(400), new Map([[mixer.id, mixer]])).status, "conflicting");
const stressInterval = (maximum: number) => ({ ...discreteProduct(192), constraints: [
  ...discreteProduct(192).constraints.filter(({ id }) => id !== "stress"),
  { id: "stress-min", kind: "bound" as const, relation: "at-least" as const, value: 193, target: { kind: "stress" as const, componentId: "mixer" } },
  { id: "stress-max", kind: "bound" as const, relation: "at-most" as const, value: maximum, target: { kind: "stress" as const, componentId: "mixer" } },
] });
assert.equal(analyzeWithRecipes(stressInterval(255), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(stressInterval(256), new Map([[mixer.id, mixer]])).status, "conflicting");
const integerInterval = (maximum: number) => ({ ...integerProduct(128), constraints: [
  ...integerProduct(128).constraints.filter(({ id }) => id !== "stress" && id !== "count-max"),
  { id: "count-one", kind: "bound" as const, relation: "at-most" as const, value: 1, target: { kind: "machine-count" as const, componentId: "mixer" } },
  { id: "stress-min", kind: "bound" as const, relation: "at-least" as const, value: 128.1, target: { kind: "stress" as const, componentId: "mixer" } },
  { id: "stress-max", kind: "bound" as const, relation: "at-most" as const, value: maximum, target: { kind: "stress" as const, componentId: "mixer" } },
] });
assert.equal(analyzeWithRecipes(integerInterval(131.9), new Map([[mixer.id, mixer]])).status, "conflicting");
assert.notEqual(analyzeWithRecipes(integerInterval(132), new Map([[mixer.id, mixer]])).status, "conflicting");

const naturalPlanner = createRecipeChainPlanner(listRecipes());
const naturalColors = "white orange magenta light_blue yellow lime pink gray light_gray cyan purple blue brown green red black".split(" ");
const naturalCases: Array<[string, string, number]> = [
  ["cow_milking", "milk_bucket", 60],
  ["kelp", "kelp", 0.123046875],
  ["sweet_berries", "sweet_berries", 0.2197265625],
  ["beetroot", "beetroot", 0.06510416667],
  ["melon", "melon_slice", 1.46484375],
  ["melon_block", "melon", 0.29296875],
  ["pumpkin", "pumpkin", 0.29296875],
  ["nether_wart", "nether_wart", 0.05859375],
  ["glow_berries", "glow_berries", 0.00966796875],
  ["cocoa_beans", "cocoa_beans", 0.17578125],
  ["sea_pickle", "sea_pickle", 180],
  ["chorus_fruit", "chorus_fruit", 1.2],
  ["vine", "vine", 0.03662109375],
  ["twisting_vines", "twisting_vines", 0.087890625],
  ["weeping_vines", "weeping_vines", 0.087890625],
  ["red_mushroom", "red_mushroom", 0.03515625],
  ["brown_mushroom", "brown_mushroom", 0.03515625],
  ["oak_tree", "oak_log", 0.625],
  ["spruce_tree", "spruce_log", 1],
  ["birch_tree", "birch_log", 0.75],
  ["jungle_tree", "jungle_log", 0.75],
  ["acacia_tree", "acacia_log", 0.875],
  ["dark_oak_tree", "dark_oak_log", 3.75],
  ["mangrove_tree", "mangrove_log", 1.5],
  ["cherry_tree", "cherry_log", 1],
  ["azalea_tree", "oak_log", 36],
  ...naturalColors.map((color): [string, string, number] => [`sheep_shearing_${color}`, `${color}_wool`, 30 / 13]),
  ["mooshroom_stew", "mushroom_stew", 60],
  ["mooshroom_suspicious_stew", "suspicious_stew", 30],
  ["beehive_honey_bottle", "honey_bottle", 0.24],
  ["beehive_honeycomb", "honeycomb", 0.72],
  ["turtle_scute", "scute", 0.05],
  ["ochre_froglight", "ochre_froglight", 12],
  ["verdant_froglight", "verdant_froglight", 12],
  ["pearlescent_froglight", "pearlescent_froglight", 12],
  ["snow_golem_snow", "snowball", 60],
  ["stone_generator", "stone", 40],
  ["basalt_generator", "basalt", 40],
  ["cobbled_deepslate", "cobbled_deepslate", 20],
  ["obsidian", "obsidian", 6],
  ["water_source", "fluid:minecraft:water", 60_000],
  ["mud", "mud", 60],
  ...naturalColors.map((color): [string, string, number] => [`concrete/${color}`, `${color}_concrete`, 60]),
  ["dripstone_water", "fluid:minecraft:water", 51.498413086],
  ["pointed_dripstone", "pointed_dripstone", 0.005],
  ["amethyst_cluster", "amethyst_cluster", 0.00732421875],
  ["iron_golem_farm", "iron_ingot", 6],
  ["blaze_farm", "blaze_rod", 4.8],
  ["guardian_farm", "prismarine_shard", 12],
  ["slime_farm", "slime_ball", 18],
  ["wither_skeleton_farm", "wither_skeleton_skull", 0.15],
];
for (const [namespace, forms] of [
  ["minecraft", ["copper", "cut_copper", "cut_copper_stairs", "cut_copper_slab"]],
  ["create", ["copper_shingles", "copper_shingle_stairs", "copper_shingle_slab", "copper_tiles", "copper_tile_stairs", "copper_tile_slab"]],
] as const) {
  for (const form of forms) {
    naturalCases.push(
      [`oxidation/${form === "copper" ? "copper_block" : form}`, `${namespace}:exposed_${form}`, 0.0375],
      [`oxidation/exposed_${form}`, `${namespace}:weathered_${form}`, 0.05],
      [`oxidation/weathered_${form}`, `${namespace}:oxidized_${form}`, 0.05],
    );
  }
}
for (const [name, output, capacity] of naturalCases) {
  const recipeId = `createrate:natural/${name}`;
  const type = output.startsWith("fluid:") ? "fluid" : "item";
  const id = type === "fluid" ? output.slice("fluid:".length) : output.includes(":") ? output : `minecraft:${output}`;
  assert.ok(naturalPlanner.alternatives({ type, id }).some((recipe) => recipe.id === recipeId && recipe.processKind === "natural"), recipeId);
  const actual = timingForRecipe(recipeId, 0).outputPerMinute;
  assert.ok(Math.abs(actual - capacity) < 0.000001, `${recipeId}: expected ${capacity}/min, got ${actual}/min`);
}

const azaleaTree = getRecipe("createrate:natural/azalea_tree");
assert.ok(azaleaTree);
assert.deepEqual(azaleaTree.outputs.map(({ resource }) => resource.id), ["minecraft:oak_log", "minecraft:stick"]);
const azaleaCapacity = capacityForRecipe(azaleaTree.id, 0, { "item:minecraft:azalea": 6, "item:minecraft:bone_meal": 14 }, 36);
assert.equal(azaleaCapacity.targetInputRates["item:minecraft:azalea"], 6);
assert.ok(Math.abs(azaleaCapacity.targetInputRates["item:minecraft:bone_meal"] - 6 / 0.45) < 0.000001);
