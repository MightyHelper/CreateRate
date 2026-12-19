import { strict as assert } from "node:assert";
import { setImmediate } from "node:timers/promises";
import { parsePlantTransferYaml, plantTransferYaml } from "../src/core/plant-transfer.ts";
import { resourcesMatch } from "../src/recipe-queries.ts";
import { setPlantConnectionChannels } from "../src/plant.ts";
import type { Plant } from "../src/plant.ts";
const choice = { type: "item" as const, id: "iron or gold", alternatives: ["iron", "gold"] };
const plant: Plant = { id: "plant", components: [{ id: "source", kind: "supply", resource: choice }, { id: "process", kind: "process", recipeId: "r" }], connections: [{ id: "flow", from: { componentId: "source", direction: "output", resource: choice }, to: { componentId: "process", direction: "input", resource: choice } }], constraints: [] };
const layout = { positions: { source: { x: 2, y: 3 } }, portOrder: {} };
const constrainedPlant: Plant = { ...plant, constraints: [
  { id: "formula", kind: "bound", target: { kind: "connection-rate", connectionId: "flow" }, relation: "equals", value: 30.42, expression: "9 * 3.38" },
] };
for (const mode of ["graph", "full"] as const) {
  const restored = parsePlantTransferYaml(plantTransferYaml(plant, mode, layout));
  const supply = restored.plant.components.find((component) => component.kind === "supply");
  assert.ok(supply && supply.kind === "supply");
  assert.deepEqual(supply.resource.alternatives, choice.alternatives);
  assert.ok(resourcesMatch(supply.resource, { type: "item", id: "iron" }, {}, {}));
  assert.deepEqual(restored.plant.connections[0].to.resource.alternatives, choice.alternatives);
  const formulaYaml = plantTransferYaml(constrainedPlant, mode, layout);
  assert.deepEqual(parsePlantTransferYaml(formulaYaml).plant.constraints, constrainedPlant.constraints);
  assert.throws(() => parsePlantTransferYaml(formulaYaml.replace('expression: "9 * 3.38"', "expression: 9")), /Invalid constraint expression/);
  assert.doesNotMatch(plantTransferYaml(plant, mode, layout), /channels:/);
  for (const channels of [1, 4]) {
    const capped = setPlantConnectionChannels(plant, "flow", channels);
    const yaml = plantTransferYaml(capped, mode, layout);
    assert.deepEqual(parsePlantTransferYaml(yaml).plant.connections, capped.connections);
    assert.deepEqual(setPlantConnectionChannels(capped, "flow").connections, plant.connections);
    for (const invalidChannels of ["0", "2.5", "-1", "null", '"4"']) {
      assert.throws(() => parsePlantTransferYaml(yaml.replace(`channels: ${channels}`, `channels: ${invalidChannels}`)), /positive whole number/);
    }
  }
}
const invalid = plantTransferYaml(plant, "graph", layout).replace('"iron"', '123');
assert.throws(() => parsePlantTransferYaml(invalid), /Invalid resource alternatives/);
const rateDisplayOverrides = { '["connection-rate","flow"]': { amount: "stacks", period: "hour" } } as const;
const layoutWithUnits = { ...layout, rateDisplayOverrides };
assert.deepEqual(parsePlantTransferYaml(plantTransferYaml(plant, "full", layoutWithUnits)).layout, layoutWithUnits);
assert.deepEqual(parsePlantTransferYaml(plantTransferYaml(plant, "full", layout)).layout, layout);
assert.equal(parsePlantTransferYaml(plantTransferYaml(plant, "graph", layoutWithUnits)).layout, undefined);

const { canonicalizePlantResources, ingredientConnectionAccepts } = await import("../src/recipe-queries.ts");
const tagPlant: Plant = { id: "tag-plant", components: [{ id: "source", kind: "supply", resource: { type: "item", id: "#logs" } }], connections: [], constraints: [] };
const enriched = canonicalizePlantResources(tagPlant, { logs: ["iron", "copper"] }, {});
const tagSource = enriched.components[0];
assert.ok(tagSource.kind === "supply");
assert.deepEqual(tagSource.resource.alternatives, ["iron", "copper"]);
const tagIngredient = { type: "item" as const, id: "#ingredient", alternatives: ["copper", "gold"], amount: 1 };
assert.equal(ingredientConnectionAccepts([tagIngredient], tagIngredient, tagSource.resource), true);
assert.equal(ingredientConnectionAccepts([tagIngredient], tagIngredient, { type: "item", id: "#other", alternatives: ["silver"] }), false);
assert.deepEqual(canonicalizePlantResources(tagPlant, {}, {}).components, tagPlant.components);
for (const id of ["constructor", "toString", "__proto__"]) {
  const resource = { type: "item" as const, id: `#${id}` };
  const plant = { id: "unknown", components: [{ id: "s", kind: "supply" as const, resource }], connections: [], constraints: [] };
  assert.deepEqual(canonicalizePlantResources(plant, {}, {}).components, plant.components);
  assert.equal(resourcesMatch(resource, { type: "item", id: "iron" }, {}, {}), false);
  assert.equal(resourcesMatch(resource, resource, {}, {}), true);
}

const inlineYaml = `format: "CreateRate plant"
version: 1
mode: graph
plant:
  id: p
  components:
    - id: source
      kind: supply
      resource:
        type: item
        id: iron
    - "id": sink
      kind: demand
      resource:
        type: item
        id: iron
  connections:
    - id: flow
      from:
        componentId: source
        direction: output
        resource:
          type: item
          id: iron
      to:
        componentId: sink
        direction: input
        resource:
          type: item
          id: iron
  constraints: []`;
const inline = parsePlantTransferYaml(inlineYaml);
assert.equal(inline.plant.components.length, 2);
assert.equal(inline.plant.connections[0].id, "flow");
assert.throws(() => parsePlantTransferYaml(inlineYaml.replace('      kind: supply', '      id: duplicate\n      kind: supply')), /Map keys must be unique/);

const standardYaml = `format: 'CreateRate plant' # flow collections and aliases are valid YAML
version: 1
mode: graph
plant:
  id: example
  components:
    - id: source
      kind: supply
      resource: &resource {type: item, id: iron, alternatives: [iron, gold]}
    - id: sink
      kind: demand
      resource: *resource
  connections: [{id: flow, from: {componentId: source, direction: output, resource: *resource}, to: {componentId: sink, direction: input, resource: *resource}}]
  constraints: []
`;
const standardPlant = parsePlantTransferYaml(standardYaml).plant;
assert.deepEqual(standardPlant.connections[0].from.resource.alternatives, ["iron", "gold"]);
assert.throws(() => parsePlantTransferYaml(`${standardYaml}\n---\nother: document`));
assert.throws(() => parsePlantTransferYaml(standardYaml.replace('{type: item, id: iron, alternatives: [iron, gold]}', '{type: fluid, id: paint, nbt: &nbt {self: *nbt}}')), /Cyclic NBT/);

class TestElement extends EventTarget {
  innerHTML = "";
  textContent = "";
  hidden = false;
  setAttribute() {}
  getBoundingClientRect() { return { width: 800, height: 600 }; }
}

const elements = new Map<string, TestElement>();
function element(selector: string) {
  let node = elements.get(selector);
  if (!node) elements.set(selector, node = new TestElement());
  return node;
}
const storage = new Map([["createrate:plant", JSON.stringify({
  ...standardPlant, components: [{ ...standardPlant.components[0], id: "original" }], connections: [],
  constraints: [{ ...constrainedPlant.constraints[0], target: { kind: "port-rate", port: { componentId: "original", direction: "output", resource: standardPlant.connections[0].from.resource } } }],
})]]);
const storedBounds = JSON.parse(storage.get("createrate:plant")!).constraints;
let clipboard = "";
Object.assign(globalThis, {
  document: Object.assign(new EventTarget(), {
    querySelector: (selector: string) => selector === "dialog[open]" ? null : element(selector),
    querySelectorAll: () => [],
    hasFocus: () => true,
  }),
  window: new EventTarget(),
  MutationObserver: class { observe() {} },
  ResizeObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  localStorage: { getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value) },
  fetch: async (url: string) => url === "build/browser-recipes.json" ? Response.json([]) : new Response(null, { status: 404 }),
});
Object.defineProperty(globalThis, "navigator", { value: { clipboard: { readText: async () => clipboard } } });
await import("../src/ui/index.ts");
await setImmediate();

const world = element("#world");
const status = element("#status");
assert.match(world.innerHTML, /data-component="original"/);
assert.deepEqual(JSON.parse(storage.get("createrate:plant")!).constraints, storedBounds);

async function importClipboard(yaml: string) {
  clipboard = yaml;
  element("#menu-toggle").dispatchEvent(new Event("click"));
  element("#import-plant").dispatchEvent(new Event("click"));
  await setImmediate();
}

await importClipboard(standardYaml);
assert.equal(status.textContent, "Graph-only plant imported from clipboard");
assert.equal(JSON.parse(storage.get("createrate:plant")!).id, standardPlant.id);
assert.match(world.innerHTML, /data-component="source"/, "successful import must draw the new graph without a reload");
assert.match(world.innerHTML, /data-edge="flow"/);
assert.doesNotMatch(world.innerHTML, /data-component="original"/);
assert.equal(element("#empty-hint").hidden, true);

await importClipboard(plantTransferYaml(standardPlant, "full", { positions: { source: { x: 300, y: 200 } }, portOrder: {} }));
assert.equal(status.textContent, "Full plant imported from clipboard");
assert.match(world.innerHTML, /data-component="source" transform="translate\(300 200\)"/);

await importClipboard(plantTransferYaml({ ...standardPlant, constraints: constrainedPlant.constraints }, "graph", layout));
assert.equal(status.textContent, "Graph-only plant imported from clipboard");
assert.deepEqual(JSON.parse(storage.get("createrate:plant")!).constraints, constrainedPlant.constraints);

const importedMarkup = world.innerHTML;
await importClipboard("not a plant");
assert.match(status.textContent, /^Import failed:/);
assert.equal(world.innerHTML, importedMarkup);

await importClipboard(plantTransferYaml({ id: "empty", components: [], connections: [], constraints: [] }, "graph", { positions: {}, portOrder: {} }));
assert.equal(status.textContent, "Graph-only plant imported from clipboard");
assert.equal(world.innerHTML, "");
assert.equal(element("#empty-hint").hidden, false);
