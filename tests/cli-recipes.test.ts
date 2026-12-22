import { strict as assert } from "node:assert";
import { test } from "node:test";
import { listRecipes } from "../src/recipes.ts";
import { plantProcessMetrics } from "../src/core/plant-analysis.ts";
import { constraintTargetsFor } from "../src/core/plant-constraints.ts";
import { createPlant } from "../src/plant.ts";
import { run } from "./cli-runner.ts";

test("the 1.20.1 regular potion table contains all 55 heated bucket mixes", () => {
  const mixes = listRecipes().filter(({ id }) => id.startsWith("create:potion_mixing/"));
  assert.equal(mixes.length, 55);
  for (const mix of mixes) {
    assert.equal(mix.method, "mixing");
    assert.equal(mix.heatRequirement, "heated");
    const fluid = mix.inputs.find(({ type }) => type === "fluid")!;
    assert.equal(fluid.amount, 1000);
    if (fluid.id !== "minecraft:water") assert.equal(fluid.nbt?.Bottle, "REGULAR");
    assert.equal(mix.outputAmount, 1000);
    assert.equal(mix.output.id, "create:potion");
    assert.equal(mix.output.nbt?.Bottle, "REGULAR");
  }
  const result = run(["chain", "minecraft:redstone", "--target", "60", "--recipe", "create:filling/redstone"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /create:potion_mixing\/strength_from_awkward/);
  assert.match(result.stdout, /create:potion_mixing\/awkward_from_water/);
  assert.ok(mixes.some(({ id }) => id === "create:potion_mixing/mundane_from_water_with_redstone"));
  assert.ok(mixes.some(({ id }) => id === "create:potion_mixing/strong_strength_from_strength"));
  assert.match(result.stdout, /-> process-\d+ · minecraft:blaze_powder:/);
  assert.match(result.stdout, /-> process-\d+ · minecraft:nether_wart:/);
  const waterProducer = result.stdout.match(/(process-\d+): createrate:natural\/dripstone_water/);
  assert.ok(waterProducer);
  assert.match(result.stdout, new RegExp(`${waterProducer[1]} -> process-\\d+ · minecraft:water:`));
  assert.doesNotMatch(result.stdout, /raw input minecraft:water/);
  assert.doesNotMatch(result.stdout, /raw input create:potion/);
});

test("Brewing Stand recipes preserve potion variants and account for batch ingredients and fuel", () => {
  const splash = "minecraft:brewing/splash/strong_strength";
  const lingering = "minecraft:brewing/lingering/strong_strength";
  const result = run(["recipes", 'item:minecraft:lingering_potion:{"Potion":"minecraft:strong_strength"}']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /minecraft:brewing\/lingering\/strong_strength \(brewing, brewing_stand\)/);
  assert.match(result.stdout, /3 minecraft:splash_potion \{"Potion":"minecraft:strong_strength"\} \+ 1 minecraft:dragon_breath \+ 0.05 minecraft:blaze_powder -> 3 minecraft:lingering_potion \{"Potion":"minecraft:strong_strength"\} \+ 1 minecraft:glass_bottle/);
  assert.doesNotMatch(result.stdout, /"minecraft:long_strength"/);

  const recipes = new Map(listRecipes().map((entry) => [entry.id, entry]));
  const component = { id: "stand", kind: "process", recipeId: lingering } as const;
  const metrics = plantProcessMetrics(createPlant("brewing"), component.id, recipes.get(lingering));
  assert.equal(metrics.requiresRpm, false);
  assert.equal(metrics.tracksStress, false);
  assert.ok(constraintTargetsFor(component, recipes.get(lingering)).every(({ kind }) => kind !== "rpm" && kind !== "stress"));
  assert.deepEqual(recipes.get(splash)?.inputs, [
    { type: "item", id: "minecraft:potion", nbt: { Potion: "minecraft:strong_strength" }, amount: 3 },
    { type: "item", id: "minecraft:gunpowder", amount: 1 },
    { type: "item", id: "minecraft:blaze_powder", amount: 0.05 },
  ]);
  assert.equal(recipes.get("minecraft:brewing/regular/strength_from_awkward")?.inputs.find(({ id }) => id === "minecraft:blaze_powder")?.amount, 1.05);
  for (const [form, item] of [["regular", "potion"], ["splash", "splash_potion"], ["lingering", "lingering_potion"]]) {
    const extend = recipes.get(`minecraft:brewing/${form}/long_strength_from_strength`)!;
    assert.deepEqual(extend.output, { type: "item", id: `minecraft:${item}`, nbt: { Potion: "minecraft:long_strength" } });
    assert.equal(extend.inputs[0].id, extend.output.id);
  }

  const timing = run(["time", lingering]);
  assert.equal(timing.status, 0, timing.stderr);
  assert.match(timing.stdout, /first output in 400 ticks \(20\.00 s\)/);
  assert.match(timing.stdout, /Steady cycle: 401 ticks \(20\.05 s\)/);
  assert.match(timing.stdout, /Capacity: 8\.98 minecraft:lingering_potion \{"Potion":"minecraft:strong_strength"\}\/min per machine/);
  const chain = run(["chain", "minecraft:lingering_potion", "--recipe", lingering, "--target", "9"]);
  assert.equal(chain.status, 0, chain.stderr);
  assert.match(chain.stdout, /minecraft:brewing\/lingering\/strong_strength · 2 machine\(s\)/);
  assert.match(chain.stdout, /-> process-2 · minecraft:blaze_powder: 0.15\/min/);
  assert.match(chain.stdout, /-> process-2 · minecraft:dragon_breath: 3\/min/);
});

test("lists fractional and whole recipe chances without rounding or padding", () => {
  const result = run(["recipes", "minecraft:coal"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("1 create:experience_nugget (75% chance)"));
  const coalOre = result.stdout.split("\n").find((line) => line.startsWith("  1 minecraft:coal_ore ->") && line.includes("minecraft:cobblestone"));
  assert.match(coalOre ?? "", /1 minecraft:cobblestone \(12\.5% chance\)$/);
});
