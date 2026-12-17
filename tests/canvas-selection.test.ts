import { strict as assert } from "node:assert";
import { clampCanvasZoom, fitCanvasView, renderCanvas } from "../src/ui/canvas.ts";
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

const viewport = { width: 680, height: 500 };
const widePlant = { ...state, positions: { same: { x: -1000, y: 0 }, sink: { x: 1930, y: 0 } } };
const wideFit = fitCanvasView(widePlant, viewport);
assert.deepEqual(wideFit, { x: 240, y: 240.4, scale: .2 }, "Fit view should frame both ends of a wide plant");
const zoomedIn = clampCanvasZoom(wideFit.scale * 1.1, wideFit.scale);
assert.equal(zoomedIn, wideFit.scale * 1.1);
assert.equal(clampCanvasZoom(zoomedIn / 1.1, wideFit.scale), wideFit.scale);
assert.equal(clampCanvasZoom(wideFit.scale / 1.1, wideFit.scale), wideFit.scale);
const normalFit = fitCanvasView(state, viewport);
assert.deepEqual(normalFit, { x: 287.5, y: 202, scale: 1.5 });
assert.equal(clampCanvasZoom(.1, normalFit.scale), .35);
assert.equal(clampCanvasZoom(3, normalFit.scale), 2.5);
assert.deepEqual(fitCanvasView({ ...widePlant, plant: { ...widePlant.plant, components: [] } }, viewport), { x: 0, y: 0, scale: 1 });
assert.equal(fitCanvasView(widePlant, { width: 0, height: 500 }), undefined);
const narrowFit = fitCanvasView(widePlant, { width: 60, height: 500 });
assert.ok(narrowFit && narrowFit.scale > 0 && narrowFit.scale * 3000 < 60);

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

// The browser entry point must frame a restored plant on startup.
const startupElements = new Map<string, ReturnType<typeof startupElement>>();
function startupElement() {
  return {
    innerHTML: "", textContent: "", hidden: false,
    attributes: new Map<string, string>(),
    addEventListener() {},
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
  };
}
function startupNode(selector: string) {
  if (selector === "dialog[open]") return null;
  if (!startupElements.has(selector)) startupElements.set(selector, startupElement());
  return startupElements.get(selector)!;
}
const storedPlant = { id: "saved", components: [{ id: "saved-source", kind: "supply", resource }], connections: [], constraints: [] };
const storage = new Map([
  ["createrate:plant", JSON.stringify(storedPlant)],
  ["createrate:positions", JSON.stringify({ "saved-source": { x: 4000, y: 3000 } })],
]);
Object.assign(globalThis, {
  document: { querySelector: startupNode, querySelectorAll: () => [], hidden: true, addEventListener() {} },
  window: { addEventListener() {} },
  MutationObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
  fetch: async (url: string) => url === "build/browser-recipes.json" ? Response.json([]) : new Response(null, { status: 404 }),
});
await import("../src/ui/index.ts");
await new Promise<void>((resolve) => setImmediate(resolve));
const restoredWorld = startupNode("#world")!;
assert.match(restoredWorld.innerHTML, /data-component="saved-source" transform="translate\(4000 3000\)"/);
assert.equal(restoredWorld.attributes.get("transform"), "translate(-5652.5 -4272) scale(1.5)", "startup should center the saved source on the canvas");
