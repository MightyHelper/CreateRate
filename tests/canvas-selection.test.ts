import { strict as assert } from "node:assert";
import { test } from "node:test";
import { canvasDetailLevel, clampCanvasZoom, fitCanvasView, marqueeSelection, renderCanvas, renderResourceIcon, updateCanvasView } from "../src/ui/canvas.ts";
import type { CanvasState } from "../src/ui/canvas.ts";
import { canAttachPlantResource } from "../src/core/plant-editing.ts";
import { positionSelectionPopover } from "../src/ui/selection-position.ts";
import { rateDisplayKey } from "../src/ui/rate-display.ts";
import { findRecipe, listItemAnimations, listItemIcons, listMachineModelIds } from "../src/recipes.ts";
const resource = { type: "item" as const, id: "iron" };
function node() {
  const attributes = new Map<string, string>();
  return {
    innerHTML: "", hidden: false,
    setAttribute(name: string, value: string) { attributes.set(name, value); },
    getAttribute(name: string) { return attributes.get(name) ?? null; },
  };
}
const world = node(), preview = node(), grid = node(), hint = node();
(globalThis as any).document = { querySelector: (selector: string) => selector === "#grid" ? grid : hint };
const state = { plant: { id: "plant", components: [{ id: "same", kind: "supply", resource }, { id: "sink", kind: "demand", resource }], connections: [{ id: "same", from: { componentId: "same", direction: "output", resource }, to: { componentId: "sink", direction: "input", resource } }], constraints: [] }, world, interactionPreview: preview, positions: {}, view: { x: 0, y: 0, scale: 1 }, selectedFlowIds: new Set(["same"]), selectedIds: new Set<string>(), recipesById: new Map(), itemIcons: {}, itemModelIds: {}, itemModels: {}, itemAnimations: {}, portOrder: {}, rateDisplayUnits: { amount: "items", period: "minute" } } as unknown as CanvasState;

test("potion resources use the Create fluid sprite or vanilla bottle layers with variant tints", () => {
  const icons = { ...state, itemIcons: listItemIcons(), itemAnimations: listItemAnimations() };
  const strength = { Potion: "minecraft:strength" };
  const fluid = { type: "fluid" as const, id: "create:potion", nbt: strength };
  const bottle = { type: "item" as const, id: "minecraft:potion", nbt: strength };
  const fluidIcon = renderResourceIcon(fluid, icons, 28) ?? "";
  assert.match(fluidIcon, /potion_still\.png/);
  const strengthIcon = renderResourceIcon(bottle, icons, 28) ?? "";
  assert.match(strengthIcon, /potion_overlay\.png.*\/potion\.png/);
  assert.match(strengthIcon, /feFuncR[^>]*slope="1"/);
  assert.match(strengthIcon, /feFuncB[^>]*slope="0"/);
  for (const [potion, red] of [["harming", 169], ["night_vision", 194], ["example:unknown", 128]] as const) {
    const icon = renderResourceIcon({ ...bottle, nbt: { Potion: potion } }, icons, 28) ?? "";
    assert.ok(icon.includes(`slope="${red / 255}"`), potion);
  }
  const mixed = {
    Potion: "strength",
    CustomPotionEffects: [
      { Id: 16, Amplifier: 1 },
      { Id: 7, ShowParticles: false },
    ],
  };
  for (const resource of [fluid, bottle]) {
    const icon = renderResourceIcon({ ...resource, nbt: mixed }, icons, 28) ?? "";
    for (const [channel, value] of [["R", 214], ["G", 236], ["B", 68]] as const) {
      assert.ok(icon.includes(`<feFunc${channel} type="linear" slope="${value / 255}"`), channel);
    }
  }
  const overridden = { ...bottle, nbt: { ...mixed, CustomPotionColor: 0x123456 } };
  assert.ok(renderResourceIcon(overridden, icons, 28)?.includes(`<feFuncR type="linear" slope="${0x12 / 255}"`));
});

test("the Brewing Stand shows the machine icon and wraps opposing potion labels", () => {
  const recipe = findRecipe("minecraft:brewing/lingering/strong_strength")!;
  renderCanvas({
    ...state,
    plant: { id: "brewing", components: [{ id: "stand", kind: "process", recipeId: recipe.id }], connections: [], constraints: [] },
    recipesById: new Map([[recipe.id, recipe]]),
    machineModelIds: listMachineModelIds(),
    machineModels: {},
    machineLayoutRules: { blockStep: 16, basinMethods: [], basinModel: "", heaterModels: {} },
    itemIcons: listItemIcons(),
  });
  assert.match(world.innerHTML, /class="machine-layout-fallback"[^>]*brewing_stand\.png/);
  assert.match(world.innerHTML, /Splash Potion of<tspan x="31" dy="11">Strength II · 3<\/tspan>/);
  assert.match(world.innerHTML, /Lingering Potion of<tspan x="288" dy="11">Strength II · 3<\/tspan>/);
});

test("potion, water, and lava use the same inset first-frame viewport", () => {
  const ids = ["create:potion", "minecraft:water", "minecraft:lava"];
  const resources = ids.map((id) => ({ type: "fluid" as const, id }));
  const icons = { ...state, itemIcons: listItemIcons(), itemAnimations: listItemAnimations() };
  renderCanvas({
    ...icons,
    plant: {
      ...state.plant,
      connections: [],
      components: resources.map((resource, index) => ({ kind: "supply", id: String(index), resource })),
    },
  });
  const openings = (markup: string, className: string) =>
    markup.match(new RegExp(`<svg class="${className}"[^>]*>`, "g")) ?? [];
  const nodes = openings(world.innerHTML, "resource-image");
  assert.equal(nodes.length, 3);
  assert.equal(new Set(nodes).size, 1);
  assert.match(nodes[0], /x="11" y="7" width="48" height="48" viewBox="0 0 16 16".*overflow="hidden"/);
  for (const size of [18, 24, 28]) {
    for (const resource of resources) {
      const markup = renderResourceIcon(resource, icons, size) ?? "";
      assert.match(markup, new RegExp(`width="${size}" height="${size}" viewBox="0 0 16 16".*overflow="hidden"`));
      assert.match(markup, /<image[^>]+transform="translate\(0 0\)"/);
      assert.doesNotMatch(markup, /animateTransform/);
    }
  }
});

renderCanvas(state);
assert.match(world.innerHTML, /class="edge-group selected"/);
assert.doesNotMatch(world.innerHTML, /class="resource selected"/);
assert.match(world.innerHTML, /class="edge-label [^"]*" data-constraint-target="[^"]*connection-rate/);
assert.match(world.innerHTML, /class="resource " tabindex="0" data-component="same"/);
state.selectedIds.add("same");
renderCanvas(state);
assert.match(world.innerHTML, /class="resource selected"/);
assert.doesNotMatch(world.innerHTML, /class="edge-group selected"/);
const sameFlow = state.plant.connections[0];
renderCanvas({ ...state, selectedIds: new Set(), selectedFlowIds: new Set(["same", "other"]),
  plant: { ...state.plant, connections: [sameFlow, { ...sameFlow, id: "other" }] } });
assert.equal([...world.innerHTML.matchAll(/class="edge-group selected"/g)].length, 2);

renderCanvas({ ...state, rateAnalysis: {
  status: "balanced", issues: [], portRates: [],
  connectionRates: [{ connectionId: sameFlow.id, rate: { state: "derived", perMinute: 400 }, channels: 3, requiredChannels: 3 }],
} });
const lanes = [...world.innerHTML.matchAll(/class="edge [^"]*" d="([^"]+)"/g)].map(([, path]) => path);
assert.equal(lanes.length, 3);
assert.equal(new Set(lanes).size, 3, "Channel paths must be visually distinct");
assert.equal([...world.innerHTML.matchAll(/class="edge-hit"/g)].length, 1, "All channels share one flow target");

const water = { type: "fluid" as const, id: "water" };
const waterFlow = {
  id: "water-flow",
  from: { componentId: "water-source", direction: "output" as const, resource: water },
  to: { componentId: "water-sink", direction: "input" as const, resource: water },
};
const itemOutput = state.plant.connections[0].from;
renderCanvas({
  ...state,
  positions: {},
  plant: {
    ...state.plant,
    components: [...state.plant.components, { id: "water-source", kind: "supply", resource: water }, { id: "water-sink", kind: "demand", resource: water }],
    connections: [...state.plant.connections, waterFlow],
  },
  rateAnalysis: {
    status: "balanced", issues: [],
    connectionRates: [{ connectionId: waterFlow.id, rate: { state: "constrained", perMinute: 2500 } }],
    portRates: [
      { port: itemOutput, rate: { state: "derived", perMinute: 120 } },
      { port: waterFlow.from, rate: { state: "derived", perMinute: 2500 } },
    ],
  },
  rateDisplayOverrides: {
    [rateDisplayKey({ kind: "connection-rate", connectionId: waterFlow.id })!]: { amount: "items", period: "hour", fluidAmount: "buckets" },
    [rateDisplayKey({ kind: "port-rate", port: itemOutput })!]: { amount: "items", period: "second" },
  },
});
assert.match(world.innerHTML, /class="edge-label constrained"[^>]*>water · 150 B\/h</);
assert.match(world.innerHTML, /class="resource-rate derived"[^>]*>2 items\/s</);
assert.match(world.innerHTML, /class="resource-rate derived"[^>]*>2,500 mB\/min</);
console.log("Canvas rates: 150 B/h, 2 items/s, and default mB/min in a single render");

const viewport = { width: 680, height: 500 };
const widePlant = { ...state, positions: { same: { x: -1000, y: 0 }, sink: { x: 1930, y: 0 } } };
const wideFit = fitCanvasView(widePlant, viewport);
assert.deepEqual(wideFit, { x: 240, y: 240.4, scale: .2 }, "Fit view should frame both ends of a wide plant");
const zoomedIn = clampCanvasZoom(wideFit.scale * 1.1, wideFit.scale);
assert.equal(zoomedIn, wideFit.scale * 1.1);
assert.equal(clampCanvasZoom(zoomedIn / 1.1, wideFit.scale), wideFit.scale);
assert.equal(clampCanvasZoom(wideFit.scale / 1.1, wideFit.scale), wideFit.scale / 1.1);
const normalFit = fitCanvasView(state, viewport);
assert.deepEqual(normalFit, { x: 287.5, y: 202, scale: 1.5 });
assert.equal(clampCanvasZoom(.1, normalFit.scale), .15);
assert.equal(clampCanvasZoom(8, normalFit.scale), 4);
assert.equal(clampCanvasZoom(.04, .08), .08, "Fit may still frame plants below the usual zoom floor");
assert.equal(canvasDetailLevel(.49), "overview");
assert.equal(canvasDetailLevel(.5), "full");
const zoomedOut = { ...state, view: { ...state.view, scale: .3 } };
test("canvas detail and marquee geometry follow physical pixel density", () => {
  const browser = { devicePixelRatio: 1 };
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { value: browser, configurable: true });
  try {
    renderCanvas(zoomedOut);
    assert.equal(world.getAttribute("data-detail"), "overview");
    const start = { x: 25, y: 82 }, end = { x: 30, y: 86 };
    assert.equal(marqueeSelection(zoomedOut, start, end).size, 0);
    browser.devicePixelRatio = 3;
    updateCanvasView(zoomedOut);
    assert.equal(world.getAttribute("data-detail"), "full");
    assert.ok(marqueeSelection(zoomedOut, start, end).has("same"));
    updateCanvasView({ ...zoomedOut, view: { ...zoomedOut.view, scale: .16 } });
    assert.equal(world.getAttribute("data-detail"), "overview");
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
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

test("the suspicious stew flower port accepts poppies but not non-flowers", () => {
  const stew = findRecipe("createrate:natural/mooshroom_suspicious_stew");
  assert.ok(stew);
  const plant = { ...graph, components: [{ id: "mooshroom", kind: "process" as const, recipeId: stew.id }] };
  const port = resolveCanvasPort(plant, new Map([[stew.id, stew]]), {
    component: "mooshroom", port: "input", resource: "item:#minecraft:small_flowers",
  });
  assert.ok(canAttachPlantResource(plant, { type: "item", id: "minecraft:poppy" }, port, findRecipe));
  assert.equal(canAttachPlantResource(plant, { type: "item", id: "minecraft:kelp" }, port, findRecipe), false);
});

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
assert.match(world.innerHTML, /Machines <tspan class="underconstrained"><title>Machine count unavailable[^<]+<\/title>\?<\/tspan>/);
const oldFluid = { type: "fluid" as const, id: "railways:paint" };
const requiredPaint = { ...paintRecipe, inputs: [{ ...colored, amount: 1 }] };
state.recipesById = new Map([["paint", requiredPaint as never]]);
state.plant = { id: "old-paint", components: [{ id: "source", kind: "supply", resource: oldFluid }, { id: "process", kind: "process", recipeId: "paint" }], connections: [{ id: "old-flow", from: { componentId: "source", direction: "output", resource: oldFluid }, to: { componentId: "process", direction: "input", resource: oldFluid } }], constraints: [] };
state.pendingPort = undefined;
renderCanvas(state);
assert.match(world.innerHTML, /legacy-unresolved/);
assert.match(world.innerHTML, /class="port-label"/);
const fullMarkup = world.innerHTML;
const fullPath = fullMarkup.match(/class="edge [^"]+" d="([^"]+)"/)?.[1];
state.view = { x: 40, y: 20, scale: .35 };
updateCanvasView(state);
assert.equal(world.getAttribute("data-detail"), "overview");
assert.equal(world.getAttribute("transform"), "translate(40 20) scale(0.35)");
assert.match(world.innerHTML, /class="overview-title"[^>]*><tspan[^>]*>paint<\/tspan>/);
assert.match(world.innerHTML, /data-port="input" data-component="process"/);
assert.match(world.innerHTML, /data-port="output" data-component="source"/);
assert.match(world.innerHTML, /legacy-unresolved/);
assert.ok(fullPath);
assert.equal(world.innerHTML.match(/class="edge [^"]+" d="([^"]+)"/)?.[1], fullPath);
assert.doesNotMatch(world.innerHTML, /edge-label|port-label|process-meta|resource-rate|data-constraint-target/);
world.innerHTML += "<!-- retained during zoom within overview -->";
state.view.scale = .25;
updateCanvasView(state);
assert.match(world.innerHTML, /retained during zoom within overview/);
state.view.scale = .5;
updateCanvasView(state);
assert.equal(world.getAttribute("data-detail"), "full");
assert.equal(world.innerHTML, fullMarkup);

const marqueeState: CanvasState = {
  ...state,
  plant: { id: "marquee", components: [
    { id: "supply", kind: "supply", resource },
    { id: "demand", kind: "demand", resource },
    { id: "storage", kind: "pool", resource },
    { id: "process", kind: "process", recipeId: "paint" },
  ], connections: [], constraints: [] },
  positions: { supply: { x: 0, y: 0 }, demand: { x: 120, y: 0 }, storage: { x: 240, y: 0 }, process: { x: 360, y: 0 } },
  view: { x: 0, y: 0, scale: .42 },
};
const below = [{ x: -8, y: 75 }, { x: 305, y: 86 }] as const;
const inside = [{ x: -8, y: 18 }, { x: 700, y: 42 }] as const;
assert.deepEqual([...marqueeSelection(marqueeState, ...below)], [], "Overview marquee must not select supply, demand or storage from empty space below");
assert.deepEqual([...marqueeSelection(marqueeState, { x: 250, y: 56 }, { x: 280, y: 65 })], [], "Overview storage is shorter than supply and demand");
assert.deepEqual([...marqueeSelection(marqueeState, ...inside)], ["supply", "demand", "storage", "process"]);
assert.deepEqual([...marqueeSelection(marqueeState, { x: 540, y: 120 }, { x: 600, y: 134 })], ["process"]);
marqueeState.view.scale = 1;
assert.deepEqual([...marqueeSelection(marqueeState, ...below)], ["supply", "demand", "storage"], "Full-detail marquee still includes the rate controls");
assert.deepEqual([...marqueeSelection(marqueeState, ...inside)], ["supply", "demand", "storage", "process"]);

// The browser entry point must frame a restored plant on startup.
const startupElements = new Map<string, ReturnType<typeof startupElement>>();
let activeElement: unknown;
let flowGroup: ReturnType<typeof makeFlowGroup>;
function makeFlowGroup() {
  return {
    dataset: { edge: "saved-flow" },
    closest: (selector: string) => selector === "g[data-edge], g[data-component]" ? flowGroup : null,
    matches: (selector: string) => selector === "[data-edge], g[data-component]" || selector === "g[data-edge]",
    focus: () => { activeElement = flowGroup; },
  };
}
function startupElement() {
  let markup = "";
  return {
    get innerHTML() { return markup; },
    set innerHTML(value: string) {
      markup = value;
      if (this === startupElements.get("#world")) {
        if (activeElement === flowGroup) activeElement = undefined;
        flowGroup = makeFlowGroup();
      }
    },
    textContent: "", hidden: false,
    attributes: new Map<string, string>(),
    addEventListener() {},
    setAttribute(name: string, value: string) { this.attributes.set(name, value); },
    getBoundingClientRect: () => ({ width: 800, height: 600 }),
    contains(element: unknown) { return this === startupElements.get("#world") && element === flowGroup; },
    querySelector: (selector: string) => selector === 'g[data-edge="saved-flow"]' ? flowGroup : null,
  };
}
function startupNode(selector: string) {
  if (selector === "dialog[open]") return null;
  if (!startupElements.has(selector)) startupElements.set(selector, startupElement());
  return startupElements.get(selector)!;
}
const storedPlant = { id: "saved", components: [{ id: "saved-source", kind: "supply", resource }], connections: [], constraints: [] };
const savedRateKey = rateDisplayKey({ kind: "port-rate", port: { componentId: "saved-source", direction: "output", resource } })!;
const missingRateKey = rateDisplayKey({ kind: "port-rate", port: { componentId: "missing-source", direction: "output", resource } })!;
const storage = new Map([
  ["createrate:plant", JSON.stringify(storedPlant)],
  ["createrate:positions", JSON.stringify({ "saved-source": { x: 4000, y: 3000 } })],
  ["createrate:rate-display-overrides", JSON.stringify({
    [savedRateKey]: { amount: "stacks", period: "hour" }, [missingRateKey]: { amount: "items", period: "second" },
  })],
]);
Object.assign(globalThis, {
  document: { querySelector: startupNode, querySelectorAll: () => [], hidden: true, addEventListener() {}, get activeElement() { return activeElement; } },
  window: new EventTarget(),
  MutationObserver: class { observe() {} },
  ResizeObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
  fetch: async (url: string) => url === "build/browser-recipes.json" ? Response.json([]) : new Response(null, { status: 404 }),
});
await import("../src/ui/index.ts");
await new Promise<void>((resolve) => setImmediate(resolve));
const restoredWorld = startupNode("#world")!;
assert.match(restoredWorld.innerHTML, /data-component="saved-source" transform="translate\(4000 3000\)"/);
assert.match(restoredWorld.innerHTML, /\? stacks\/h/);
assert.deepEqual(JSON.parse(storage.get("createrate:rate-display-overrides")!), { [savedRateKey]: { amount: "stacks", period: "hour" } });
assert.equal(restoredWorld.attributes.get("transform"), "translate(-5652.5 -4272) scale(1.5)", "startup should center the saved source on the canvas");

class TestRect {
  constructor(readonly x: number, readonly y: number, readonly width = 0, readonly height = 0) {}
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
}
Object.assign(globalThis, { CSS: { escape: (value: string) => value }, DOMRect: TestRect });
const positionViewport = { getBoundingClientRect: () => new TestRect(0, 0, 1440, 900) } as Element;
const popover = () => ({ hidden: true, offsetWidth: 304, offsetHeight: 240, style: { transform: "", zIndex: "" } });

test("selection pop-out stays clear of an open summary panel", () => {
  const panel = popover() as unknown as HTMLElement;
  const selectionWorld = { querySelector: () => ({ getBoundingClientRect: () => new TestRect(525, 240, 350, 150) }) } as unknown as Element;
  const position = (summaryLeft?: number) => positionSelectionPopover(panel, selectionWorld, positionViewport, "node", new Set(["node"]), new Set(), summaryLeft);
  const x = () => Number(panel.style.transform.match(/translate\((\d+)px/)?.[1]);
  position();
  const collapsedX = x();
  const summaryLeft = 944;
  assert.ok(collapsedX + panel.offsetWidth > summaryLeft, "fixture overlaps the area where the summary opens");
  position(summaryLeft);
  assert.equal(panel.hidden, false);
  assert.ok(x() + panel.offsetWidth <= summaryLeft, "open summary must not cover the selection pop-out");
  position();
  assert.equal(x(), collapsedX);
});

test("a visible flow segment anchors the rate pop-out when its midpoint is offscreen", () => {
  const panel = popover();
  const transform = { a: 1, d: 1, b: 0, c: 0 };
  let start = -1000;
  const selectionWorld = { querySelector: () => ({
    getScreenCTM: () => transform,
    getTotalLength: () => 1400,
    getPointAtLength: (length: number) => ({ matrixTransform: () => ({ x: start + length, y: 320 }) }),
  }) } as unknown as Element;
  const position = () => positionSelectionPopover(panel as unknown as HTMLElement, selectionWorld, positionViewport, "flow", new Set(), new Set(["flow"]));
  position();
  assert.equal(panel.hidden, false, "fit the rate pop-out beside a visible point on the selected flow");
  assert.match(panel.style.transform, /translate\(\d+px, 320px\)/);
  start = -1500;
  position();
  assert.equal(panel.hidden, true, "a fully offscreen flow does not reserve canvas space");
});

test("Escape restores flow focus so Space can select it again", () => {
  const key = (value: string) => {
    const event = new Event("keydown", { cancelable: true });
    Object.defineProperties(event, { key: { value }, target: { value: activeElement } });
    window.dispatchEvent(event);
    assert.equal(event.defaultPrevented, true);
  };
  startupNode("#canvas-menu-items")!.hidden = true;
  flowGroup.focus();
  key(" ");
  const selectedGroup = flowGroup;
  key("Escape");
  assert.notEqual(flowGroup, selectedGroup, "deselection replaces the SVG element");
  assert.equal(activeElement, flowGroup, "focus should be restored to the replacement flow");
  key(" ");
  assert.equal(activeElement, flowGroup);
});
