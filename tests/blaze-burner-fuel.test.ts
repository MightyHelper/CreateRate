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

// 4. Blaze cake (full burn) for regular heated burners: 3,200 + 1,000 = 4,200 ticks
const fullBurnSummary = plantBlazeFuelSummary(plant, getRecipe, analysis, { enabled: true, heatedFuel: "blaze_cake_full" });
assert.equal(fullBurnSummary.totals.length, 1);
assert.equal(fullBurnSummary.totals[0].itemId, "create:blaze_cake");
assert.deepEqual(fullBurnSummary.totals[0].burners, { value: 3, relation: "exact" });
const expectedFullBurn = 2 * (1200 / 4200) + 1 * (1200 / 3200);
assert.ok(Math.abs(fullBurnSummary.totals[0].perMinute!.value - expectedFullBurn) < 1e-12);

// 5. Blaze Burner 10,000-tick MAX_HEAT_CAPACITY cap for coal block (16k -> 10k) and lava bucket (20k -> 10k)
for (const id of ["coal_block", "lava_bucket"] as const) {
  const fuel = fuelForHeatLevel("heated", { enabled: true, heatedFuel: id });
  assert.equal(fuel.burnTicks, 10_000);
  assert.equal(fuelPerMinutePerBurner(fuel), 0.12);
}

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

// 8. YAML transfer round-trip preserves blazeFuel and rejects invalid settings
const yamlWithFuel = plantTransferYaml(plant, "full", {
  positions: {},
  portOrder: {},
  blazeFuel: { enabled: true, heatedFuel: "blaze_cake_arm" },
});
const parsed = parsePlantTransferYaml(yamlWithFuel);
assert.deepEqual(parsed.layout?.blazeFuel, { enabled: true, heatedFuel: "blaze_cake_arm" });

assert.throws(
  () => parsePlantTransferYaml(yamlWithFuel.replace('"blaze_cake_arm"', '"invalid_fuel"')),
  /Invalid blazeFuel\.heatedFuel/,
);

console.log("Blaze Burner fuel accounting tests passed");
