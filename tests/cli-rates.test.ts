import { strict as assert } from "node:assert";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { parsePlantTransferYaml, plantTransferYaml } from "../src/core/plant-transfer.ts";
import { run } from "./cli-runner.ts";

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
