import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { listRecipes } from "../src/recipes.ts";
import { plantProcessMetrics } from "../src/core/plant-analysis.ts";
import { constraintTargetsFor } from "../src/core/plant-constraints.ts";
import { parsePlantTransferYaml, plantTransferYaml } from "../src/core/plant-transfer.ts";
import { createPlant } from "../src/plant.ts";

const cli = fileURLToPath(new URL("./cli-under-test.mjs", import.meta.url));
const recipe = "create:mixing/andesite_alloy";
const time = ["time", recipe, "--rpm", "64"];
const capacity = ["capacity", recipe, "--rpm=64", "--input", "minecraft:andesite=0", "--input=minecraft:iron_nugget=20", "--target", "10"];

function run(args: string[], input?: string) {
  const result = spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", input });
  if (result.error) throw result.error;
  return result;
}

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

test("capacity and chain agree at the spout capacity threshold", () => {
  const filling = "create:filling/blaze_cake";
  const target = String((1200 / 21) * (1 + Number.EPSILON));
  const capacityArgs = ["capacity", filling, "--rpm", "256",
    "--input", "create:blaze_cake_base=60", "--input", "fluid:minecraft:lava=20000"];
  for (const [rate, machines] of [[target, 1], ["58", 2]] as const) {
    const sized = run([...capacityArgs, "--target", rate]);
    const planned = run(["chain", "create:blaze_cake", "--recipe", filling, "--target", rate]);
    assert.equal(sized.status, 0, sized.stderr);
    assert.equal(planned.status, 0, planned.stderr);
    assert.ok(sized.stdout.includes(`Machines for target: ${machines}\n`), sized.stdout);
    assert.ok(planned.stdout.includes(`${filling} · ${machines} machine(s)\n`), planned.stdout);
  }
});

test("chain expands a target and reports the selected producer and rates", () => {
  const result = run(["chain", "create:andesite_alloy", "--target", "60", "--recipe", recipe]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Target: create:andesite_alloy at 60 items\/min/);
  assert.match(result.stdout, /create:mixing\/andesite_alloy · \d+ machine\(s\)/);
  assert.match(result.stdout, /-> sink-1 · create:andesite_alloy: 60\/min/);
  const invalid = run(["chain", "create:andesite_alloy", "--target", "0"]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Target rate must be greater than zero/);
});

test("chain plans cow milking with a bucket per milk bucket", () => {
  const result = run(["chain", "minecraft:milk_bucket", "--target", "90"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /createrate:natural\/cow_milking · 2 machine\(s\)/);
  assert.match(result.stdout, /-> process-2 · minecraft:bucket: 90\/min/);
  assert.match(result.stdout, /-> sink-1 · minecraft:milk_bucket: 90\/min/);
});

test("chain sizes kelp and sweet berry production from their growth rates", () => {
  for (const [item, target] of [["kelp", "0.2"], ["sweet_berries", "0.4"]]) {
    const result = run(["chain", `minecraft:${item}`, "--target", target]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`createrate:natural/${item} · 2 machine(s)`), result.stdout);
    assert.ok(result.stdout.includes(`-> sink-1 · minecraft:${item}: ${target}/min`), result.stdout);
  }
});

test("chain defaults to an alloy producer that does not require raw alloy", () => {
  const result = run(["chain", "create:andesite_alloy", "--target", "60"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^  process-2: create:mixing\/andesite_alloy · \d+ machine\(s\)/m);
  assert.doesNotMatch(result.stdout, /raw input create:andesite_alloy(?:[\s]|$)/);
});

test("chain grows nether wart when red nether bricks are selected explicitly", () => {
  const result = run(["chain", "minecraft:red_nether_bricks", "--target", "1", "--recipe", "minecraft:red_nether_bricks"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^  process-2: minecraft:red_nether_bricks · /m);
  const netherWartProcess = result.stdout.match(/^  (process-\d+): createrate:natural\/nether_wart · /m);
  assert.ok(netherWartProcess, result.stdout);
  assert.ok(result.stdout.includes(`  ${netherWartProcess[1]} -> process-2 · minecraft:nether_wart: 2/min (derived)`), result.stdout);
  assert.doesNotMatch(result.stdout, /nether_wart_block/);
});

test("an explicit white banner recipe still expands stick production", () => {
  const result = run(["chain", "minecraft:white_banner", "--target", "1", "--recipe", "minecraft:white_banner"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /process-\d+ -> process-2 · minecraft:stick: 1\/min \(derived\)/);
});

test("chain defaults to recipes that make new items over timed conversions", () => {
  for (const [item, productiveRecipe] of [
    ["create:linear_chassis", "create:crafting/kinetics/linear_chassis"],
    ["create:speedometer", "create:crafting/kinetics/speedometer"],
    ["createdeco:blue_bricks", "createdeco:blue_bricks"],
    ["create:clipboard", "create:crafting/appliances/clipboard"],
    ["create:filter", "create:crafting/kinetics/filter"],
  ]) {
    const result = run(["chain", item, "--target", "60"]);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(`process-2: ${productiveRecipe} · ? machine(s)`), result.stdout);
    assert.ok(result.stdout.includes(`-> sink-1 · ${item}: 60/min (derived)`), result.stdout);
    assert.ok(!result.stdout.split("\n").some((line) => line.endsWith(`raw input ${item}`)), result.stdout);
  }
  const conversion = "createrate:adaptation/mixing/create/crafting/kinetics/linear_chassis_from_conversion";
  const explicit = run(["chain", "create:linear_chassis", "--target", "60", "--recipe", conversion]);
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.ok(explicit.stdout.includes(`process-2: ${conversion} · 1 machine(s)`), explicit.stdout);
  assert.match(explicit.stdout, /raw input create:linear_chassis$/m);
});

test("automatic filter and clipboard plans avoid expensive byproducts and upstream round trips", () => {
  const filter = run(["chain", "create:filter", "--target", "60"]);
  assert.equal(filter.status, 0, filter.stderr);
  assert.doesNotMatch(filter.stdout, /horse_armor|crushing\/wool|milling\/wool/);
  assert.doesNotMatch(filter.stdout, /crimsite_from_stone_types|raw input create:cut_crimsite/);
  assert.match(filter.stdout, /· create:filter: 60\/min/);
  const clipboard = run(["chain", "create:clipboard", "--target", "60"]);
  assert.equal(clipboard.status, 0, clipboard.stderr);
  assert.doesNotMatch(clipboard.stdout, /andesite_alloy_block|andesite_alloy_from_block/);
  assert.doesNotMatch(clipboard.stdout, /tuff_from_stone_types|raw input create:cut_tuff/);
  assert.match(clipboard.stdout, /· create:andesite_alloy: 60\/min/);
});

test("chain resolves the fluid variant from an explicit recipe or a full resource key", () => {
  const paint = "fluid:railways:paint";
  for (const args of [
    ["chain", paint, "--target", "60", "--recipe", "railways:mixing/palettes/dye/blue"],
    ["chain", paint + ':{"Color":"blue"}', "--target", "60"],
  ]) {
    const result = run(args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Target: railways:paint \{"Color":"blue"\} at 60 mB\/min/);
    assert.match(result.stdout, /railways:mixing\/palettes\/dye\/blue · \d+ machine\(s\)/);
    assert.match(result.stdout, /-> sink-1 · railways:paint \{"Color":"blue"\}: 60\/min/);
  }
  const ambiguous = run(["chain", paint, "--target", "60"]);
  assert.equal(ambiguous.status, 1);
  assert.match(ambiguous.stderr, /Multiple variants.*--recipe/);
});

test("automatic activator rail expansion includes stick and redstone torch production", () => {
  const result = run(["chain", "minecraft:activator_rail", "--target", "60"]);
  assert.equal(result.status, 0, result.stderr);
  const stickPool = result.stdout.match(/^  (pool-\d+): pool minecraft:stick$/m)?.[1];
  assert.ok(stickPool, result.stdout);
  assert.ok(result.stdout.includes(`-> ${stickPool} · minecraft:stick: 30/min (derived)`), result.stdout);
  assert.ok(result.stdout.includes(`${stickPool} -> process-2 · minecraft:stick: 20/min (derived)`), result.stdout);
  assert.match(result.stdout, /^  process-\d+ -> process-2 · minecraft:redstone_torch:/m);
});

test("toolbox planning does not scale up horse armor crushing to replace its leather producer", () => {
  const result = run(["chain", "create:brown_toolbox", "--target", "60"]);
  assert.equal(result.status, 0, result.stderr);
  if (result.stdout.includes("minecraft:iron_horse_armor:")) {
    assert.match(result.stdout, /minecraft:iron_horse_armor: 0\.\d+\/min \(derived\)/);
  }
  assert.match(result.stdout, /create:milling\/saddle/);
  assert.match(result.stdout, /-> process-2 · minecraft:leather: 60\/min/);
});

test("automatic expansion finds complete routes for precision mechanisms and mechanical arms", () => {
  for (const item of ["create:precision_mechanism", "create:mechanical_arm"]) {
    const result = run(["chain", item, "--target", "60"]);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /unexpanded input|Automatic recipe search limit/);
    assert.ok(result.stdout.includes(`-> sink-1 · ${item}: 60/min (derived)`), result.stdout);
    if (item === "create:mechanical_arm") {
      assert.match(result.stdout, /createrate:natural\/dripstone_lava/);
      assert.doesNotMatch(result.stdout, /raw input minecraft:lava/);
    }
  }
});

test("reports optional Blaze Burner fuel rates with --blaze-fuel", () => {
  const fixture = fileURLToPath(new URL("../tests/resources/blaze-burner-fuel.yaml", import.meta.url));
  const off = run(["rates", fixture]);
  assert.equal(off.status, 0, off.stderr);
  assert.doesNotMatch(off.stdout, /Blaze Burner fuel:/);

  const coal = run(["rates", fixture, "--blaze-fuel", "coal"]);
  assert.equal(coal.status, 0, coal.stderr);
  assert.match(coal.stdout, /Blaze Burner fuel:/);
  assert.match(coal.stdout, /Total minecraft:coal: 1\.5\/min \(2 burners\)/);
  assert.match(coal.stdout, /Total create:blaze_cake: 0\.38\/min \(1 burner\)/);

  const cakeArm = run(["rates", fixture, "--blaze-fuel=blaze_cake"]);
  assert.equal(cakeArm.status, 0, cakeArm.stderr);
  assert.match(cakeArm.stdout, /Total create:blaze_cake: 1\.13\/min \(3 burners\)/);
  assert.match(cakeArm.stdout, /Mechanical arm refeeds as soon as superheated decays to heated/);

  const cakeFull = run(["rates", fixture, "--blaze-fuel=blaze_cake_full"]);
  assert.equal(cakeFull.status, 0, cakeFull.stderr);
  assert.match(cakeFull.stdout, /Total create:blaze_cake: 0\.67\/min \(3 burners\)/);
  assert.match(cakeFull.stdout, /8,200 ticks \/ 410 s/);

  const invalid = run(["rates", fixture, "--blaze-fuel", "not-a-fuel"]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid --blaze-fuel value/);
});

test("reports Blaze Burner fuel for heated brewing mixers in a generated chain", () => {
  const chain = ["chain", "minecraft:redstone", "--target", "60", "--recipe", "create:filling/redstone"];
  for (const flags of [[], ["--blaze-fuel", "off"]]) {
    const result = run([...chain, ...flags]);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /Blaze Burner fuel:/);
  }

  for (const [mode, fuel, perMixer, total, note] of [
    ["coal", "minecraft:coal", "0.75", "1.5", ""],
    ["blaze_cake_arm", "create:blaze_cake", "0.38", "0.75", "superheated decays to heated (3,200 ticks / 160 s)"],
    ["blaze_cake_full", "create:blaze_cake", "0.15", "0.29", "8,200 ticks / 410 s"],
  ]) {
    const result = run([...chain, "--blaze-fuel", mode]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Blaze Burner fuel:/);
    for (const mix of ["awkward_from_water", "strength_from_awkward"]) {
      const process = result.stdout.match(new RegExp(`(process-\\d+): create:potion_mixing/${mix} · 1 machine`));
      assert.ok(process, mix);
      assert.ok(result.stdout.includes(`${process[1]} (heated, ≥ 1 burners): ≥ ${perMixer}/min ${fuel}`), result.stdout);
    }
    assert.ok(result.stdout.includes(`Total ${fuel}: ≥ ${total}/min (≥ 2 burners)`), result.stdout);
    if (note) assert.ok(result.stdout.includes(note), result.stdout);
  }

  const cold = run(["chain", "fluid:minecraft:water", "--target", "60", "--blaze-fuel", "coal"]);
  assert.equal(cold.status, 0, cold.stderr);
  assert.doesNotMatch(cold.stdout, /Blaze Burner fuel:/);

  const invalid = run([...chain, "--blaze-fuel", "not-a-fuel"]);
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid --blaze-fuel value/);
});

test("reports transport limits on over-capacity flows without changing plant balance", () => {
  const fixture = fileURLToPath(new URL("../tests/resources/throughput-warnings.yaml", import.meta.url));
  const document = readFileSync(fixture, "utf8");
  const result = run(["rates", "-"], document.replace(/"from":/g, '"channels": 1, "from":'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /— balanced/);
  assert.match(result.stdout, /Belt limit: 5,120 items\/min at 32 RPM/);
  assert.match(result.stdout, /Andesite funnel limit: 133\.33 items\/min/);
  assert.match(result.stdout, /Brass funnel limit: 8,533\.33 items\/min/);
  assert.match(result.stdout, /Mechanical pump limit: 19,200 mB\/min at 32 RPM/);
  assert.match(result.stdout, /needs \d+ channels, 1 available/);

  const automatic = run(["rates", fixture]);
  assert.equal(automatic.status, 0, automatic.stderr);
  assert.match(automatic.stdout, /— balanced/);
  assert.match(automatic.stdout, /Channels: \d+ required \(auto\)/);
  assert.doesNotMatch(automatic.stdout, /Warning:/);
});

test("prints potion rates and sizes spouts independently of pipe channels", () => {
  const fixture = fileURLToPath(new URL("../tests/resources/potion-spout.yaml", import.meta.url));
  const document = readFileSync(fixture, "utf8");
  const capped = run(["rates", fixture]);
  assert.equal(capped.status, 0, capped.stderr);
  assert.match(capped.stdout, /— balanced/);
  assert.match(capped.stdout, /1,500 mB\/min \(6 bottles\/min\)/);
  assert.match(capped.stdout, /Spout limit: 1,428\.57 mB\/min \(5\.71 bottles\/min\) per spout — plan for at least 2 spouts/);
  assert.match(capped.stdout, /Channels: 1 required \(1 available\)/);
  assert.doesNotMatch(capped.stdout, /Mechanical pump limit/);

  for (const [input, channels] of [
    [document.replace('"value": 60', `"value": ${1200 / 21}`), /1 required \(1 available\)/],
  ] as const) {
    const result = run(["rates", "-"], input);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, channels);
    assert.doesNotMatch(result.stdout, /Warning:/);
  }

  const withTwoSpouts = document.replace("layout:", `    - {"id":"spout-count","kind":"bound","target":{"kind":"machine-count","componentId":"spout"},"relation":"equals","value":2}\nlayout:`);
  for (const input of [withTwoSpouts, withTwoSpouts.replace('"relation": "equals", "value": 60', '"relation": "at-most", "value": 60')]) {
    const result = run(["rates", "-"], input);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /1,500 mB\/min/);
    assert.match(result.stdout, /Channels: (?:at least )?1 required \(1 available\)/);
    assert.doesNotMatch(result.stdout, /Warning:/);
  }

  const automatic = run(["rates", "-"], document.replace('"channels": 1, ', ""));
  assert.equal(automatic.status, 0, automatic.stderr);
  assert.match(automatic.stdout, /plan for at least 2 spouts/);
  assert.doesNotMatch(automatic.stdout, /Channels:/);
});

test("sizes potion spouts from total demand across multiple feeds", () => {
  const fixture = new URL("../tests/resources/potion-spout.yaml", import.meta.url);
  const { plant } = parsePlantTransferYaml(readFileSync(fixture, "utf8"));
  const source = plant.components.find(({ id }) => id === "potion")!;
  const firstFeed = plant.connections.find(({ id }) => id === "potion-fill")!;
  const secondFeed = { ...firstFeed, id: "potion-fill-2", from: { ...firstFeed.from, componentId: "potion-2" } };
  plant.components.push({ ...source, id: "potion-2" });
  plant.connections.push(secondFeed);
  plant.constraints = [
    { id: "target", kind: "bound", relation: "equals", target: { kind: "connection-rate", connectionId: "output" }, value: 120 },
    { id: "spout-count", kind: "bound", relation: "at-least", target: { kind: "machine-count", componentId: "spout" }, value: 2 },
  ];

  const feeds = [firstFeed, secondFeed].map(({ id }) => ({
    id, kind: "bound" as const, relation: "equals" as const, target: { kind: "connection-rate" as const, connectionId: id }, value: 1500,
  }));
  for (const constraints of [plant.constraints, [...plant.constraints, ...feeds]]) {
    const result = run(["rates", "-"], plantTransferYaml({ ...plant, constraints }, "full", { positions: {}, portOrder: {} }));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.match(/plan for at least 3 spouts/g)?.length, 2, result.stdout);
    assert.doesNotMatch(result.stdout, /Mechanical pump limit/);
  }
});

test("rejects unknown options for the selected command", () => {
  for (const [args, flag, suffix] of [
    [time, "--stack-szie", ["--stack-szie", "64"]],
    [capacity, "--stack-szie", ["--stack-szie=64"]],
    [time, "--target", ["--target", "10"]],
    [["recipes", "unresolved"], "--typo", ["--typo"]],
    [["rates", "-"], "--typo", ["--typo"]],
    [["terminal"], "-x", ["-x"]],
    [["help"], "--typo", ["--typo"]],
  ] as const) {
    const result = run([...args, ...suffix]);
    assert.equal(result.status, 1, `${JSON.stringify(suffix)}: ${result.stderr || result.stdout}`);
    assert.ok(result.stderr.includes(`Unknown option: ${flag}`), result.stderr);
    if (flag === "--stack-szie") assert.match(result.stderr, /Valid options: .*--stack-size/);
    assert.equal(result.stdout, "");
  }
});

for (const [flag, args] of [["--stack-size", time], ["--rpm", time], ["--target", capacity], ["--input", capacity]] as const) {
  test(`rejects missing or blank values for ${flag}`, () => {
    for (const suffix of [[flag], [`${flag}=`], [flag, ""], [`${flag}=  `], [flag, "--rpm=64"]]) {
      const result = run([...args, ...suffix]);
      assert.equal(result.status, 1, `${JSON.stringify(suffix)}: ${result.stderr || result.stdout}`);
      assert.equal(result.stderr.trim(), `Missing value for ${flag}`);
    }
  });
}

test("rejects a blank rate in an --input value", () => {
  for (const input of [["--input", "id="], ["--input=id=  "]]) {
    const result = run([...capacity, ...input]);
    assert.equal(result.status, 1, result.stderr || result.stdout);
    assert.match(result.stderr, /Missing rate for --input: id=/);
  }
});

test("accepts explicit zero rates and both option syntaxes", () => {
  const result = run(capacity);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Available inputs support: 0\.00/);
});

test("lists fractional and whole recipe chances without rounding or padding", () => {
  const result = run(["recipes", "minecraft:coal"]);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.stdout.includes("1 create:experience_nugget (75% chance)"));
  const coalOre = result.stdout.split("\n").find((line) => line.startsWith("  1 minecraft:coal_ore ->") && line.includes("minecraft:cobblestone"));
  assert.match(coalOre ?? "", /1 minecraft:cobblestone \(12\.5% chance\)$/);
});

for (const [stackSize, flags] of [[1, []], [64, ["--stack-size", "64"]]] as const) {
  test(`shows crushing wheel capacity at ${stackSize} items per input stack`, () => {
    const result = run(["capacity", "create:crushing/amethyst_block", "--rpm", "64", "--input", "minecraft:amethyst_block=1000", "--target", "1000", ...flags]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.split("\n")[0], `create:crushing/amethyst_block at 64 RPM, ${stackSize} items per input stack`);
  });
}
