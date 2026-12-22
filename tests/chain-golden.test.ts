import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./cli-under-test.mjs", import.meta.url));
const cases = [
  ["alloy-default", "create:andesite_alloy", "--target", "60"],
  ["alloy-round-trip", "create:andesite_alloy", "--target", "60", "--recipe", "create:crafting/materials/andesite_alloy_from_block"],
  ["milk-at-capacity", "minecraft:milk_bucket", "--target", "60"],
  ["milk-over-capacity", "minecraft:milk_bucket", "--target", "60.01"],
];

for (const [fixture, ...args] of cases) {
  test(`chain golden: ${fixture}`, () => {
    const expected = readFileSync(new URL(`../tests/resources/chain/${fixture}.txt`, import.meta.url), "utf8");
    const actual = execFileSync(process.execPath, [cli, "chain", ...args], {
      encoding: "utf8",
      env: { ...process.env, LC_ALL: "C" },
    });
    assert.equal(actual, expected);
  });
}
