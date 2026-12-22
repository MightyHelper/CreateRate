import { strict as assert } from "node:assert";
import { test } from "node:test";
import { run } from "./cli-runner.ts";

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

for (const [stackSize, flags] of [[1, []], [64, ["--stack-size", "64"]]] as const) {
  test(`shows crushing wheel capacity at ${stackSize} items per input stack`, () => {
    const result = run(["capacity", "create:crushing/amethyst_block", "--rpm", "64", "--input", "minecraft:amethyst_block=1000", "--target", "1000", ...flags]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.split("\n")[0], `create:crushing/amethyst_block at 64 RPM, ${stackSize} items per input stack`);
  });
}
