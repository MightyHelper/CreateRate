import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { run } from "./cli-runner.ts";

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
