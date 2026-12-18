import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import {
  HEATED_BLAZE_FUELS,
  analyzePlantRates,
  defaultBlazeFuelSettings,
  fuelForHeatLevel,
  fuelPerMinutePerBurner,
  getRecipe,
  parseHeatedBlazeFuelId,
  parsePlantTransferYaml,
  plantBlazeFuelSummary,
  plantTransferYaml,
  summarizePlantBlazeFuel,
} from "../src/core.ts";
import { plantProcessMetrics } from "../src/core/plant-analysis.ts";
import { defaultRateDisplayUnits } from "../src/core/rate-units.ts";
import { summarizeEquipment } from "../src/ui/plant-summaries.ts";
import machineLayoutRules from "../data/machine-layout-rules.json";

const fixtureYaml = readFileSync(new URL("../tests/resources/blaze-burner-fuel.yaml", import.meta.url), "utf8");
const { plant } = parsePlantTransferYaml(fixtureYaml);
const analysis = analyzePlantRates(plant);

// 1. Default settings leave fuel accounting disabled (infinite fuel)
const offSummary = plantBlazeFuelSummary(plant, getRecipe, analysis, defaultBlazeFuelSettings());
assert.equal(offSummary.enabled, false);
assert.equal(offSummary.hasBurners, true);
assert.equal(offSummary.heatedProcesses, 1);
assert.equal(offSummary.superheatedProcesses, 1);
assert.deepEqual(offSummary.byProcess, []);
assert.deepEqual(offSummary.totals, []);

// 2. Coal for regular heated + Blaze cake for superheated
const coalSummary = plantBlazeFuelSummary(plant, getRecipe, analysis, { enabled: true, heatedFuel: "coal" });
assert.equal(coalSummary.enabled, true);
assert.equal(coalSummary.missingBurners, 0);
assert.equal(coalSummary.totals.length, 2);
const coalTotal = coalSummary.totals.find((t) => t.itemId === "minecraft:coal")!;
const cakeTotal = coalSummary.totals.find((t) => t.itemId === "create:blaze_cake")!;
assert.deepEqual(coalTotal.burners, { value: 2, relation: "exact" });
assert.equal(coalTotal.perMinute?.value, 1.5); // 2 * (1200 / 1600)
assert.deepEqual(cakeTotal.burners, { value: 1, relation: "exact" });
assert.equal(cakeTotal.perMinute?.value, 0.375); // 1 * (1200 / 3200)

// 3. Blaze cake (mechanical arm) for regular heated burners: refeeds at 3,200 ticks when superheated decays to heated
const armSummary = plantBlazeFuelSummary(plant, getRecipe, analysis, { enabled: true, heatedFuel: "blaze_cake_arm" });
assert.equal(armSummary.totals.length, 1);
assert.equal(armSummary.totals[0].itemId, "create:blaze_cake");
assert.deepEqual(armSummary.totals[0].burners, { value: 3, relation: "exact" });
assert.equal(armSummary.totals[0].perMinute?.value, 1.125); // 3 * (1200 / 3200)
assert.ok(armSummary.totals[0].notes.some((n) => n.includes("Mechanical arm refeeds")));

// 4. Blaze cake (full burn) for regular heated burners: 3,200 superheated + 5,000 heated tail = 8,200 ticks (Create Fabric 6.0.8.1)
const fullBurnSummary = plantBlazeFuelSummary(plant, getRecipe, analysis, { enabled: true, heatedFuel: "blaze_cake_full" });
assert.equal(fullBurnSummary.totals.length, 1);
assert.equal(fullBurnSummary.totals[0].itemId, "create:blaze_cake");
assert.deepEqual(fullBurnSummary.totals[0].burners, { value: 3, relation: "exact" });
const expectedFullBurn = 2 * (1200 / 8200) + 1 * (1200 / 3200);
assert.ok(Math.abs(fullBurnSummary.totals[0].perMinute!.value - expectedFullBurn) < 1e-12);
assert.ok(fullBurnSummary.totals[0].notes.some((n) => n.includes("8,200 ticks / 410 s")));

// 5. Coal block (16,000 ticks) and lava bucket (20,000 ticks) use full burn durations under normal mechanical-arm refueling
const coalBlockFuel = fuelForHeatLevel("heated", { enabled: true, heatedFuel: "coal_block" });
assert.equal(coalBlockFuel.burnTicks, 16_000);
assert.equal(fuelPerMinutePerBurner(coalBlockFuel), 0.075);
const lavaBucketFuel = fuelForHeatLevel("heated", { enabled: true, heatedFuel: "lava_bucket" });
assert.equal(lavaBucketFuel.burnTicks, 20_000);
assert.equal(fuelPerMinutePerBurner(lavaBucketFuel), 0.06);

// 6. Friendly alias "blaze_cake" resolves to mechanical-arm mode
assert.equal(parseHeatedBlazeFuelId("blaze_cake"), "blaze_cake_arm");
assert.equal(parseHeatedBlazeFuelId("blaze-cake-full"), "blaze_cake_full");
assert.equal(parseHeatedBlazeFuelId("not-a-fuel"), undefined);
assert.ok(HEATED_BLAZE_FUELS.length >= 9);

// 7. Unresolved and minimum burner counts propagate cleanly
const mixedSummary = summarizePlantBlazeFuel(
  [
    { componentId: "a", recipeId: "create:mixing/brass_ingot", heatLevel: "heated", burners: { value: 2, relation: "minimum" } },
    { componentId: "b", recipeId: "create:mixing/chocolate", heatLevel: "heated", burners: undefined },
  ],
  { enabled: true, heatedFuel: "blaze_cake_arm" },
);
assert.equal(mixedSummary.missingBurners, 1);
assert.equal(mixedSummary.totals[0].unresolved, true);
assert.deepEqual(mixedSummary.totals[0].burners, { value: 2, relation: "minimum" });
assert.deepEqual(mixedSummary.totals[0].perMinute, { value: 0.75, relation: "minimum" });

// 8. Regression: a heated plant with a machine-count cap (at-most) reports an upper bound, not a minimum
const cappedPlant = {
  ...plant,
  components: plant.components.filter((c) => !["cobble", "lava-out", "lava"].includes(c.id)),
  connections: plant.connections.filter((c) => !["c-cobble", "c-lava"].includes(c.id)),
  constraints: [
    { id: "brass-rpm", target: { kind: "rpm" as const, componentId: "brass" }, kind: "bound" as const, relation: "equals" as const, value: 64 },
    { id: "brass-cap", target: { kind: "machine-count" as const, componentId: "brass" }, kind: "bound" as const, relation: "at-most" as const, value: 4 },
  ],
};
const cappedAnalysis = analyzePlantRates(cappedPlant);
const cappedSummary = plantBlazeFuelSummary(cappedPlant, getRecipe, cappedAnalysis, { enabled: true, heatedFuel: "coal" });
assert.equal(cappedSummary.byProcess.length, 1);
assert.deepEqual(cappedSummary.byProcess[0].burners, { value: 4, relation: "maximum" });
assert.deepEqual(cappedSummary.byProcess[0].perMinute, { value: 3, relation: "maximum" });
assert.deepEqual(cappedSummary.totals[0].burners, { value: 4, relation: "maximum" });
assert.deepEqual(cappedSummary.totals[0].perMinute, { value: 3, relation: "maximum" });

const brass = getRecipe("create:mixing/brass_ingot");
const lava = getRecipe("create:mixing/lava_from_cobble");
assert.ok(brass && lava);
const recipesById = new Map([[brass.id, brass], [lava.id, lava]]);
const cappedEquipmentPlant = {
  ...plant,
  constraints: plant.constraints.map((constraint) => constraint.id === "brass-count"
    ? { ...cappedPlant.constraints[1], id: constraint.id } : constraint),
};
const equipmentAnalysis = analyzePlantRates(cappedEquipmentPlant);
assert.equal(plantProcessMetrics(cappedEquipmentPlant, "brass", brass, equipmentAnalysis).machineCountIsMaximum, true);
const equipment = summarizeEquipment({
  plant: cappedEquipmentPlant, recipesById, rateAnalysis: equipmentAnalysis,
  machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
}).equipment;
const expectedEquipment = { quantity: { value: 5, relation: "maximum" }, unresolved: false };
assert.deepEqual(Object.fromEntries(equipment), {
  "create:blaze_burner": expectedEquipment, "create:basin": expectedEquipment, mechanical_mixer: expectedEquipment,
});

const powerOfTwoPlant = {
  ...cappedEquipmentPlant,
  constraints: [
    ...cappedEquipmentPlant.constraints,
    { id: "brass-power-of-two", target: { kind: "machine-count" as const, componentId: "brass" }, kind: "power-of-two" as const },
    { id: "brass-output-cap", target: { kind: "port-rate" as const, port: { componentId: "brass-out", direction: "input" as const, resource: brass.output } },
      kind: "bound" as const, relation: "at-most" as const, value: 130 },
  ],
};
const powerOfTwoAnalysis = analyzePlantRates(powerOfTwoPlant);
const powerOfTwoMetrics = plantProcessMetrics(powerOfTwoPlant, "brass", brass, powerOfTwoAnalysis);
assert.equal(powerOfTwoMetrics.machineCountIsMaximum, true);
assert.equal(powerOfTwoMetrics.machineCount, 3);
const powerOfTwoEquipment = summarizeEquipment({
  plant: powerOfTwoPlant, recipesById, rateAnalysis: powerOfTwoAnalysis,
  machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
}).equipment;
assert.deepEqual(Object.fromEntries(powerOfTwoEquipment), Object.fromEntries(equipment));
const powerOfTwoFuel = plantBlazeFuelSummary(powerOfTwoPlant, getRecipe, powerOfTwoAnalysis, { enabled: true, heatedFuel: "coal" });
assert.deepEqual(powerOfTwoFuel.byProcess[0].burners, { value: 4, relation: "maximum" });

const mixedEquipmentPlant = {
  ...cappedEquipmentPlant,
  constraints: cappedEquipmentPlant.constraints.map((constraint) => constraint.id === "lava-count"
    ? { ...constraint, relation: "at-least" as const } : constraint),
};
const mixedEquipment = summarizeEquipment({
  plant: mixedEquipmentPlant, recipesById, rateAnalysis: analyzePlantRates(mixedEquipmentPlant),
  machineLayoutRules, rateDisplayUnits: defaultRateDisplayUnits(),
}).equipment;
assert.deepEqual(mixedEquipment.get("create:blaze_burner"), { quantity: { value: 5, relation: "approximate" }, unresolved: false });

// 9. YAML transfer round-trip preserves blazeFuel (both enabled and disabled non-default choices) and rejects invalid settings
const yamlWithFuel = plantTransferYaml(plant, "full", {
  positions: {},
  portOrder: {},
  blazeFuel: { enabled: true, heatedFuel: "blaze_cake_arm" },
});
const parsed = parsePlantTransferYaml(yamlWithFuel);
assert.deepEqual(parsed.layout?.blazeFuel, { enabled: true, heatedFuel: "blaze_cake_arm" });

const yamlDisabledCustomFuel = plantTransferYaml(plant, "full", {
  positions: {},
  portOrder: {},
  blazeFuel: { enabled: false, heatedFuel: "blaze_cake_arm" },
});
const parsedDisabledCustom = parsePlantTransferYaml(yamlDisabledCustomFuel);
assert.deepEqual(parsedDisabledCustom.layout?.blazeFuel, { enabled: false, heatedFuel: "blaze_cake_arm" });

assert.throws(
  () => parsePlantTransferYaml(yamlWithFuel.replace('"blaze_cake_arm"', '"invalid_fuel"')),
  /Invalid blazeFuel\.heatedFuel/,
);

console.log("Blaze Burner fuel accounting tests passed");
