import { strict as assert } from "node:assert";
import { test } from "node:test";
import { run } from "./cli-runner.ts";

test("chain expands a target and reports the selected producer and rates", () => {
  const recipe = "create:mixing/andesite_alloy";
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
