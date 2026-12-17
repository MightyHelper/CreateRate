import { strict as assert } from "node:assert";
import { renderCanvas } from "../src/ui/canvas.ts";
import type { CanvasState } from "../src/ui/canvas.ts";
const resource = { type: "item" as const, id: "iron" };
const node = () => ({ innerHTML: "", setAttribute() {}, hidden: false });
const world = node(), preview = node(), grid = node(), hint = node();
(globalThis as any).document = { querySelector: (selector: string) => selector === "#grid" ? grid : hint };
const state = { plant: { id: "plant", components: [{ id: "same", kind: "supply", resource }, { id: "sink", kind: "demand", resource }], connections: [{ id: "same", from: { componentId: "same", direction: "output", resource }, to: { componentId: "sink", direction: "input", resource } }], constraints: [] }, world, interactionPreview: preview, positions: {}, view: { x: 0, y: 0, scale: 1 }, selected: "same", selectedIds: new Set<string>(), recipesById: new Map(), itemIcons: {}, itemModelIds: {}, itemModels: {}, itemAnimations: {}, portOrder: {}, rateDisplayUnits: { amount: "items", period: "minute" } } as unknown as CanvasState;
renderCanvas(state);
assert.match(world.innerHTML, /class="edge-group selected"/);
assert.doesNotMatch(world.innerHTML, /class="resource selected"/);
assert.match(world.innerHTML, /class="edge-label [^"]*" data-constraint-target="[^"]*connection-rate/);
assert.match(world.innerHTML, /class="resource " tabindex="0" data-component="same"/);
state.selectedIds.add("same");
renderCanvas(state);
assert.match(world.innerHTML, /class="resource selected"/);
assert.doesNotMatch(world.innerHTML, /class="edge-group selected"/);

const { resolveCanvasPort } = await import("../src/ui/canvas.ts");
const { ingredientConnectionAccepts } = await import("../src/recipe-queries.ts");
const ingredient = { type: "item" as const, id: "#ingots", alternatives: ["iron", "gold"], amount: 1 };
const recipe = { id: "r", inputs: [ingredient], output: ingredient, outputAmount: 1, outputs: [{ resource: ingredient, amount: 1 }] };
const graph = { id: "p", components: [{ id: "process", kind: "process" as const, recipeId: "r" }, { id: "pool", kind: "pool" as const, resource: ingredient }], connections: [], constraints: [] };
const catalog = new Map([["r", recipe as never]]);
for (const direction of ["input", "output"] as const) {
  const port = resolveCanvasPort(graph, catalog, { component: "process", port: direction, resource: "item:#ingots" });
  assert.deepEqual(port.resource.alternatives, ["iron", "gold"]);
}
const inputPort = resolveCanvasPort(graph, catalog, { component: "process", port: "input", resource: "item:#ingots" });
assert.equal(ingredientConnectionAccepts(recipe.inputs, inputPort.resource, { type: "item", id: "iron" }), true);
assert.equal(ingredientConnectionAccepts(recipe.inputs, inputPort.resource, { type: "item", id: "copper" }), false);
assert.deepEqual(resolveCanvasPort(graph, catalog, { component: "pool", port: "output", resource: "item:#ingots" }).resource.alternatives, ["iron", "gold"]);
assert.throws(() => resolveCanvasPort(graph, catalog, { component: "process", port: "input", resource: "item:missing" }), /Unknown canvas port/);

const { canonicalizePortOrder, orderedPorts } = await import("../src/ui/canvas.ts");
const savedOrder = { p: { input: ["item:#one", "item:gold", "item:iron", "item:#many", "fluid:#water", "item:#unknown"] } };
const normalizedOrder = canonicalizePortOrder(savedOrder, { one: ["iron"], many: ["a", "b"] }, { water: ["minecraft:water"] });
assert.deepEqual(normalizedOrder.p.input, ["item:iron", "item:gold", "item:#many", "fluid:minecraft:water", "item:#unknown"]);
assert.deepEqual(orderedPorts(normalizedOrder, "p", "input", [{ type: "item", id: "gold" }, { type: "item", id: "iron" }]).map(({ id }) => id), ["iron", "gold"]);
assert.equal(savedOrder.p.input[0], "item:#one");
for (const id of ["constructor", "toString", "__proto__"]) {
  assert.deepEqual(canonicalizePortOrder({ p: { input: [`item:#${id}`] } }, {}, {}).p.input, [`item:#${id}`]);
}

const colored = { type: "fluid" as const, id: "railways:paint", nbt: { Color: "yellow" } };
const wildcard = { type: "fluid" as const, id: "railways:paint", amount: 1 };
const paintRecipe = { id: "paint", inputs: [wildcard], output: { ...colored, nbt: { Color: "chartreuse" } }, outputAmount: 1 };
state.plant = { id: "paint", components: [{ id: "source", kind: "supply", resource: colored }, { id: "process", kind: "process", recipeId: "paint" }], connections: [], constraints: [] };
state.recipesById = new Map([["paint", paintRecipe as never]]);
state.machineLayoutRules = { blockStep: 16, basinMethods: [], basinModel: "", heaterModels: {} };
state.machineModelIds = {};
state.machineModels = {};
state.svg = node() as never;
state.pendingPort = { componentId: "source", direction: "output", resource: colored };
state.selectedIds.clear();
renderCanvas(state);
assert.match(world.innerHTML, /port-dot link-active/);
assert.match(world.innerHTML, /chartreuse/);
const oldFluid = { type: "fluid" as const, id: "railways:paint" };
const requiredPaint = { ...paintRecipe, inputs: [{ ...colored, amount: 1 }] };
state.recipesById = new Map([["paint", requiredPaint as never]]);
state.plant = { id: "old-paint", components: [{ id: "source", kind: "supply", resource: oldFluid }, { id: "process", kind: "process", recipeId: "paint" }], connections: [{ id: "old-flow", from: { componentId: "source", direction: "output", resource: oldFluid }, to: { componentId: "process", direction: "input", resource: oldFluid } }], constraints: [] };
state.pendingPort = undefined;
renderCanvas(state);
assert.match(world.innerHTML, /legacy-unresolved/);

const storedPlant = { id: "saved", components: [{ id: "saved-source", kind: "supply", resource }], connections: [], constraints: [] };
const storage = new Map([
  ["createrate:plant", JSON.stringify(storedPlant)],
  ["createrate:positions", JSON.stringify({ "saved-source": { x: 4000, y: 3000 } })],
]);
const handlers = new Map<string, ((event: any) => void)[]>();
const elements = new Map<string, ReturnType<typeof keyboardElement>>();
function keyboardElement(selector: string) {
  return {
    ...node(),
    id: selector.slice(1),
    attributes: new Map<string, string>(),
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    addEventListener(name: string, handler: (event: any) => void) {
      const key = `${selector}:${name}`;
      handlers.set(key, [...(handlers.get(key) ?? []), handler]);
    },
    querySelectorAll: () => [],
    open: false,
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() {},
  };
}
function keyboardQuery(selector: string) {
  if (selector === "dialog[open]") return elements.get("#constraint-editor")?.open ? elements.get("#constraint-editor") : null;
  if (!elements.has(selector)) elements.set(selector, keyboardElement(selector));
  return elements.get(selector)!;
}
Object.assign(globalThis, {
  document: { ...keyboardElement("document"), querySelector: keyboardQuery, hasFocus: () => true },
  window: keyboardElement("window"),
  localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
  MutationObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  fetch: async (url: string) => url === "build/browser-recipes.json" ? Response.json([]) : new Response(null, { status: 404 }),
});
await import("../src/ui/index.ts");
await new Promise<void>((resolve) => setImmediate(resolve));

// The browser entry point must frame a restored plant on startup.
const restoredWorld = keyboardQuery("#world")!;
assert.match(restoredWorld.innerHTML, /data-component="saved-source" transform="translate\(4000 3000\)"/);
assert.equal(restoredWorld.attributes.get("transform"), "translate(-5652.5 -4272) scale(1.5)", "startup should center the saved source on the canvas");

const target = { kind: "port-rate", port: { componentId: "saved-source", direction: "output", resource } };
for (const handler of handlers.get("#selection-controls:click")!) {
  handler({ target: { closest: (selector: string) => selector === "[data-constraint-target]" ? { dataset: { constraintTarget: JSON.stringify(target) } } : null } });
}
assert.equal(keyboardQuery("#constraint-editor")?.open, true);
assert.equal(keyboardQuery("#selection-info")?.hidden, false);
function pressKey(key: string, tagName = "BUTTON") {
  let prevented = false;
  for (const handler of handlers.get("window:keydown")!) {
    handler({ key, target: { tagName }, preventDefault: () => { prevented = true; } });
  }
  return prevented;
}
for (const key of ["Delete", "Backspace"]) {
  pressKey(key);
  assert.deepEqual(JSON.parse(storage.get("createrate:plant")!), storedPlant, `${key} must not delete the node behind the dialog`);
}
assert.equal(pressKey("Escape"), true);
assert.equal(keyboardQuery("#constraint-editor")?.open, false);
assert.equal(pressKey("Backspace", "INPUT"), false);
assert.deepEqual(JSON.parse(storage.get("createrate:plant")!), storedPlant);
assert.equal(pressKey("Delete"), true);
assert.deepEqual(JSON.parse(storage.get("createrate:plant")!).components, []);
