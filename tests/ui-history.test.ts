import { strict as assert } from "node:assert";
import { webcrypto } from "node:crypto";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { defaultBlazeFuelSettings } from "../src/core/blaze-burner-fuel.ts";
import { createRecipeChainPlanner } from "../src/core/recipe-chain.ts";
import { plantTransferYaml } from "../src/core/plant-transfer.ts";
import { createPlant, resourceKey } from "../src/plant.ts";
import type { Plant } from "../src/plant.ts";
import { listRecipes } from "../src/recipes.ts";
import type { ChainWorkerRequest } from "../src/ui/recipe-chain-worker.ts";
import { getRateDisplayUnits } from "../src/ui/rate-display.ts";

class TestElement extends EventTarget {
  dataset: Record<string, string> = {};
  value = "";
  open = false;
  hidden = false;
  tagName = "";
  checked = false;
  validity = { badInput: false };
  style = {};
  clientWidth = 1000;
  clientHeight = 700;
  markupWrites = 0;
  onMarkup?: () => void;
  private markup = "";
  private attributes = new Map<string, string>();
  private recipeButtons = new Map<string, TestElement>();
  constructor(readonly id = "") { super(); }
  get innerHTML() { return this.markup; }
  set innerHTML(value: string) {
    this.markup = value;
    this.recipeButtons.clear();
    this.markupWrites++;
    this.onMarkup?.();
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  getAttribute(name: string) { return name === "aria-controls" ? "bom-panel" : this.attributes.get(name) ?? null; }
  hasAttribute(name: string) { return this.attributes.has(name); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  querySelector(selector: string) {
    if (this.id !== "world") return element(selector);
    return selector.endsWith(" .edge-hit")
      ? Object.assign(new TestElement(), { getScreenCTM: () => null, getTotalLength: () => 100, getPointAtLength: () => ({ x: 300, y: 280 }) })
      : null;
  }
  querySelectorAll(selector: string) {
    return this.id === "recipe-options" && selector === "[data-recipe]"
      ? [...this.innerHTML.matchAll(/data-recipe="([^"]+)"/g)].map(([, recipe]) => {
        if (!this.recipeButtons.has(recipe)) this.recipeButtons.set(recipe, Object.assign(new TestElement(), { dataset: { recipe } }));
        return this.recipeButtons.get(recipe)!;
      })
      : [];
  }
  closest() { return null; }
  matches() { return false; }
  contains() { return false; }
  setPointerCapture() {}
  replaceChildren() {}
  select() {}
  append() {}
  focus() {}
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatchEvent(new Event("close")); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700 }; }
}

const elements = new Map<string, TestElement>();
function element(selector: string) {
  if (!elements.has(selector)) elements.set(selector, new TestElement(selector.slice(1)));
  return elements.get(selector)!;
}
const mixer = listRecipes().find(({ id }) => id === "create:mixing/andesite_alloy")!;
const alternate = listRecipes().find(({ id }) => id === "create:compacting/andesite_from_flint")!;
const oldFluid = { type: "fluid" as const, id: "railways:paint" };
const painted = { ...oldFluid, nbt: { Color: "yellow" } };
const legacyRecipe = { ...mixer, id: "test:legacy", inputs: [{ ...painted, amount: 125 }] };
const recipes = [mixer, alternate, legacyRecipe];
const storage = new Map<string, string>();
const win = Object.assign(new EventTarget(), { innerWidth: 1000, innerHeight: 700, setTimeout, clearTimeout });
const planner = createRecipeChainPlanner(recipes);
let dropTarget: TestElement | null = null;
let clipboard = "";
let releaseItemModels!: (response: Response) => void;
const itemModels = new Promise<Response>((resolve) => { releaseItemModels = resolve; });
Object.defineProperty(globalThis, "navigator", { value: { clipboard: { readText: async () => clipboard } } });
if (!globalThis.crypto) Object.defineProperty(globalThis, "crypto", { value: webcrypto });
Object.assign(globalThis, {
  document: Object.assign(new EventTarget(), {
    baseURI: "http://localhost/",
    querySelector: (selector: string) => selector === "dialog[open]" ? [...elements.values()].find(({ open }) => open) ?? null : element(selector),
    querySelectorAll: (selector: string) => selector === "[data-summary-toggle]" ? [element("#bom-toggle")] : [],
    createElement: () => new TestElement(),
    createElementNS: () => new TestElement(),
    hasFocus: () => true,
    elementFromPoint: () => dropTarget,
  }),
  window: win,
  Element: TestElement,
  CSS: { escape: (id: string) => id },
  MutationObserver: class { observe() {} },
  ResizeObserver: class { observe() {} },
  Option: class {},
  Worker: class {
    onmessage?: (event: unknown) => void;
    postMessage(request: ChainWorkerRequest) {
      if ("target" in request) this.onmessage?.({ data: { id: request.id, route: planner.defaultRoute(request.target), options: planner.alternatives(request.target) } });
    }
  },
  requestAnimationFrame: () => 1,
  cancelAnimationFrame() {},
  matchMedia: () => ({ matches: false }),
  fetch: async (path: string) => path === "build/browser-recipes.json" ? Response.json(recipes) : itemModels,
  localStorage: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
  confirm: () => true,
});

await import("../src/ui/index.ts");
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
await settle();
const send = (receiver: EventTarget, type: string, target: unknown = receiver, properties = {}) => {
  const event = Object.assign(new Event(type, { cancelable: true }), properties);
  Object.defineProperty(event, "target", { value: target });
  receiver.dispatchEvent(event);
  return event.defaultPrevented;
};
const click = (selector: string, target?: unknown) => send(element(selector), "click", target);
const key = (value: string, properties = {}, target: unknown = new TestElement()) => send(win, "keydown", target, { key: value, ctrlKey: true, ...properties });
const target = (dataset: Record<string, string>, selector: string) =>
  Object.assign(new TestElement(), { dataset, closest: (query: string) => query === selector ? { dataset } : null });
const pointer = (type: string, target: unknown, x = 120, y = 200, properties = {}) =>
  send(element("#plant-canvas"), type, target, { pointerId: 1, pointerType: "mouse", button: 0, clientX: x, clientY: y, ...properties });
const tap = (target: unknown, properties = {}) => { pointer("pointerdown", target, 120, 200, properties); pointer("pointerup", target, 120, 200, properties); };
const drag = (target: unknown, properties = {}, endY = 420, end = "pointerup") => {
  pointer("pointerdown", target, 120, 200, properties);
  pointer("pointermove", target, 220, endY, properties);
  pointer(end, target, 220, endY, properties);
};
const stored = (key: string, fallback = "{}") => JSON.parse(storage.get("createrate:" + key) ?? fallback);
const plant = (): Plant => stored("plant");
const snapshot = () => [plant(), stored("positions"), stored("port-order"), stored("rate-display-overrides"), stored("blaze-fuel", JSON.stringify(defaultBlazeFuelSettings())), getRateDisplayUnits()];
const edit = async (name: string, action: () => unknown) => {
  const before = snapshot();
  await action();
  const after = snapshot();
  assert.notDeepEqual(after, before, `${name}: action must change editor state`);
  assert.ok(key("z"), `${name}: undo shortcut must be intercepted`);
  assert.deepEqual(snapshot(), before, `${name}: one undo must restore all prior state`);
  assert.ok(key("Z", { ctrlKey: false, metaKey: true, shiftKey: true }));
  assert.deepEqual(snapshot(), after, `${name}: redo must restore the edited state`);
};

const chooseRecipe = (id: string) => {
  const options = element("#recipe-options");
  options.querySelectorAll("[data-recipe]").find(({ dataset }) => dataset.recipe === id)!.dispatchEvent(new Event("click"));
};
const chooseItem = (itemId: string, itemKind: string) =>
  click("#item-options", target({ itemId, itemType: "item", itemKind }, "[data-item-kind]"));
const node = (component: string) => target({ component }, "g[data-component], [data-edge]");
const select = (dataset: Record<string, string>) => key("Enter", {}, Object.assign(new TestElement(), { dataset, matches: () => true }));
const selectionAction = (selectionAction: string) => click("#selection-actions", target({ selectionAction }, "[data-selection-action]"));
const constraint = (ref: object) => click("#selection-controls", target({ constraintTarget: JSON.stringify(ref) }, "[data-constraint-target]"));

assert.match(element("#gesture-help").innerHTML, /Ctrl \+ Y<\/kbd><span>Redo edit<\/span>/);

await edit("add process", () => { click("#add-process"); chooseRecipe(mixer.id); });
const process = plant().components.find(({ kind }) => kind === "process")!.id;
const originalOutput = plant().connections.find(({ from }) => from.componentId === process)!;
await edit("delete the only destination of a process output", () => {
  select({ component: originalOutput.to.componentId });
  click("#delete-selected");
  assert.ok(plant().components.some(({ id }) => id === process));
  assert.ok(!plant().connections.some(({ id }) => id === originalOutput.id));
  assert.ok(!plant().components.some(({ id }) => id === originalOutput.to.componentId));
});
assert.ok(key("z"));
await edit("add item", () => { click("#add-item"); chooseItem(mixer.output.id, "supply"); });
const source = plant().components.at(-1)!.id;
const beforeMove = snapshot();
await edit("move node", () => drag(node(source)));
const moved = snapshot();
drag(node(source), { altKey: true }, 420, "pointercancel");
assert.deepEqual(snapshot(), moved, "canceled duplicate must leave the graph and layout alone");
tap(new TestElement());
assert.ok(key("z"));
assert.deepEqual(snapshot(), beforeMove, "no-op and canceled gestures must not consume undo");
assert.ok(key("y"));
assert.deepEqual(snapshot(), moved);
await edit("move completed when a second pointer starts a pinch", () => {
  const sourceNode = node(source);
  pointer("pointerdown", sourceNode);
  pointer("pointermove", sourceNode, 220, 420);
  pointer("pointerdown", new TestElement(), 360, 420, { pointerId: 2, pointerType: "touch" });
  pointer("pointerup", new TestElement(), 360, 420, { pointerId: 2, pointerType: "touch" });
  pointer("pointerup", sourceNode, 220, 420);
});
await edit("duplicate node", () => drag(node(source), { altKey: true }));
const duplicate = plant().components.at(-1)!.id;
await edit("merge on drop", () => {
  dropTarget = target({ component: source }, "[data-component]");
  drag(node(duplicate));
  dropTarget = null;
});
const port = (component: string, port: string, resource: string) => target({ component, port, resource }, "[data-port]");
await edit("reorder ports", () => drag(port(process, "input", resourceKey(mixer.inputs[0])), { ctrlKey: true }, 680));
await edit("delete node", () => { select({ component: source }); click("#delete-selected"); });
await edit("add unconnected sink", () => { click("#add-item"); chooseItem(mixer.output.id, "demand"); });
const sink = plant().components.at(-1)!.id;
const outputKey = resourceKey(mixer.output);
const toggleFlow = () => {
  tap(port(process, "output", outputKey), { ctrlKey: true });
  tap(port(sink, "input", outputKey), { ctrlKey: true });
};
await edit("connect flow", toggleFlow);
const flow = plant().connections.at(-1)!.id;
await edit("mark flow secondary", () => { select({ edge: flow }); selectionAction("secondary"); });
const contextFlow = (ctrlKey = false) => pointer("contextmenu", target({ edge: flow }, "g[data-component], [data-edge]"), 300, 280, { ctrlKey });
contextFlow();
const flowControls = element("#selection-controls");
assert.match(flowControls.innerHTML, /aria-label="Channel cap"/);
const controlWrites = flowControls.markupWrites;
const world = element("#world");
const canvasRefreshed = new Promise<void>((resolve) => { world.onMarkup = resolve; });
releaseItemModels(new Response(gzipSync(JSON.stringify({ itemModels: {} }))));
await canvasRefreshed;
world.onMarkup = undefined;
assert.equal(flowControls.markupWrites, controlWrites, "model arrival must not replace the open channel cap input");
console.log("Optional item models refresh the canvas without replacing the channel cap editor");
await edit("insert pool into flow", () => { contextFlow(); selectionAction("insert-pool"); });
key("z");
await edit("split flow", () => contextFlow(true));
key("z");
await edit("delete flow", () => { select({ edge: flow }); click("#delete-selected"); });
key("z");
const flowRef = { kind: "connection-rate", connectionId: flow };
await edit("advanced flow rate", () => {
  constraint(flowRef);
  element("#constraint-equals").value = "60";
  send(element("#constraint-form"), "submit");
});
const inlineForm = Object.assign(new TestElement(), { dataset: { inlineTargets: JSON.stringify([{ kind: "rpm", componentId: process }]) }, matches: (selector: string) => selector === "[data-inline-targets]" });
await edit("inline RPM", () => { element("input").value = "64"; send(element("#selection-controls"), "submit", inlineForm); });
await edit("rate unit override", () => {
  constraint(flowRef);
  element("#constraint-period-unit").value = "second";
  send(element("#constraint-period-unit"), "change");
});
await edit("default rate units", () => { constraint(flowRef); click("#constraint-units-default"); });
await edit("BOM fuel toggle", () => send(element("#bom-content"), "change", { checked: true, matches: (selector: string) => selector === "[data-blaze-fuel-toggle]" }));
await edit("disconnect flow", toggleFlow);
await edit("build chain", () => {
  click("#plan-chain");
  chooseItem(mixer.output.id, "target");
  element("#chain-target-rate").value = "60";
  send(element("#chain-target-form"), "submit");
});

await edit("choose a Plan chain producer with the rich picker", () => {
  click("#plan-chain");
  chooseItem(mixer.output.id, "target");
  element("#chain-target-rate").value = "90 / 2";
  click("#chain-target-recipe");
  assert.equal(element("#recipe-picker").open, true, "Plan chain must open the same recipe picker as Use and Produce");
  assert.match(element("#recipe-options").innerHTML, /data-recipe="test:legacy"/);
  send(element("#recipe-options"), "focusin", target({ recipe: legacyRecipe.id }, "[data-recipe]"));
  assert.match(element("#recipe-preview").innerHTML, /<svg/);
  element("#recipe-picker").close();
  assert.equal(element("#chain-target").open, true);
  click("#chain-target-recipe");
  chooseRecipe(legacyRecipe.id);
  assert.equal(element("#chain-target-rate").value, "90 / 2");
  send(element("#chain-target-form"), "submit");
  assert.ok(plant().components.some((component) => component.kind === "process" && component.recipeId === legacyRecipe.id));
});
console.log("Plan chain uses the rich producer picker and preserves the rate on cancel and selection");

const importGraph = async (value: Plant, mode: "graph" | "full", x = 80) => {
  clipboard = plantTransferYaml(value, mode, { positions: { tank: { x, y: 111 } }, portOrder: {} });
  click("#import-plant");
  await settle();
};
await edit("import and repair an invalid self-connection as one edit", async () => {
  const loop: Plant = {
    ...createPlant("loop"),
    components: [{ id: "loop-process", kind: "process", recipeId: mixer.id }],
    connections: [{
      id: "invalid-loop",
      from: { componentId: "loop-process", direction: "output", resource: mixer.output },
      to: { componentId: "loop-process", direction: "input", resource: mixer.output },
    }],
  };
  await importGraph(loop, "graph");
  assert.ok(!plant().connections.some(({ id }) => id === "invalid-loop"));
  assert.ok(plant().components.some(({ kind }) => kind === "demand"));
});
const legacy: Plant = {
  ...createPlant("legacy"),
  components: [{ id: "tank", kind: "supply", resource: oldFluid }, { id: "pump", kind: "process", recipeId: legacyRecipe.id }],
  connections: [{ id: "paint", from: { componentId: "tank", direction: "output", resource: oldFluid }, to: { componentId: "pump", direction: "input", resource: oldFluid } }],
};
await edit("graph import", () => importGraph(legacy, "graph"));
await edit("full import", () => importGraph(legacy, "full"));
await edit("legacy fluid repair", () => click("#legacy-repair-options", target({ legacyKind: "connection", legacyPort: "0", legacyCandidate: "0" }, "[data-legacy-port]")));
await edit("reset", () => click("#reset-plant"));
const empty = snapshot();
for (const tagName of ["INPUT", "TEXTAREA"]) assert.equal(key("z", {}, Object.assign(new TestElement(), { tagName })), false);
assert.equal(key("z", {}, Object.assign(new TestElement(), { isContentEditable: true })), false);
assert.deepEqual(snapshot(), empty);
assert.ok(key("z"));
const original = snapshot();
click("#add-item");
chooseItem(mixer.output.id, "pool");
const branched = snapshot();
assert.notDeepEqual(branched, original);
assert.ok(key("y"));
assert.deepEqual(snapshot(), branched, "new edit invalidates redo");
console.log("UI edit history: topology, drag/merge, rates and units, fuel, chain, imports, repair, reset, and native text undo passed");

await test("undo and redo accept shortcuts from a focused rate-unit dropdown", async () => {
  await importGraph(legacy, "full");
  const before = snapshot();
  constraint({ kind: "connection-rate", connectionId: "paint" });
  const dropdown = element("#constraint-period-unit");
  dropdown.tagName = "SELECT";
  dropdown.value = "hour";
  send(dropdown, "change");
  const after = snapshot();
  assert.notDeepEqual(after, before);
  assert.ok(key("z", {}, dropdown), "Ctrl+Z must be handled from the open dropdown");
  assert.deepEqual(snapshot(), before);
  constraint({ kind: "connection-rate", connectionId: "paint" });
  assert.ok(key("y", {}, dropdown), "Ctrl+Y must be handled from the open dropdown");
  assert.deepEqual(snapshot(), after);
});

await test("clicking the highlighted default RPM preset after undoing a delete preserves redo", () => {
  click("#reset-plant");
  click("#add-process");
  chooseRecipe(mixer.id);
  const { from, to } = plant().connections.find(({ from }) => plant().components.find(({ id }) => id === from.componentId)?.kind === "process")!;
  const before = snapshot();
  select({ component: to.componentId });
  click("#delete-selected");
  const after = snapshot();
  assert.ok(!plant().components.some(({ id }) => id === to.componentId));
  assert.ok(key("z"));
  assert.deepEqual(snapshot(), before);
  pointer("contextmenu", node(from.componentId));
  const controls = element("#selection-controls");
  const markup = controls.innerHTML;
  const pressed = /data-rpm-preset="256" aria-pressed="(true|false)"/.exec(markup)?.[1];
  assert.equal(pressed, "true", "the generated default RPM should be highlighted");
  const ref = { kind: "rpm", componentId: from.componentId };
  const form = Object.assign(new TestElement(), { dataset: { inlineTargets: JSON.stringify([ref]) }, matches: (selector: string) => selector === "[data-inline-targets]" });
  element("input").value = "";
  send(controls, "submit", form);
  const error = element(".constraint-error");
  assert.equal(error.hidden, false);
  assert.equal(error.textContent, "Enter a value to apply");
  controls.innerHTML = markup.replace('aria-label="RPM" value="256"', 'aria-label="RPM" value=""')
    .replace('class="constraint-error" role="alert" hidden></p>', 'class="constraint-error" role="alert">Enter a value to apply</p>');
  const button = { dataset: { rpmPreset: "256" }, closest: (selector: string) => selector === "form" ? form : null };
  click("#selection-controls", { closest: (selector: string) => selector === "[data-rpm-preset]" ? button : null });
  assert.equal(controls.innerHTML, markup, "the preset must replace the invalid input and hide the error");
  assert.deepEqual(snapshot(), before, "the highlighted preset must not turn a generated default into a user constraint");
  assert.ok(key("Z", { shiftKey: true }));
  assert.deepEqual(snapshot(), after, "the delete must still be redoable");
});

await test("re-applying the same RPM preset or advanced constraint preserves IDs and redo", async (t) => {
  const setup = async () => {
    click("#reset-plant");
    click("#add-process");
    chooseRecipe(mixer.id);
    const process = plant().components.find(({ kind }) => kind === "process")!.id;
    const ref = { kind: "rpm", componentId: process };
    const form = Object.assign(new TestElement(), { dataset: { inlineTargets: JSON.stringify([ref]) } });
    const preset = (rpm: number) => {
      const button = { dataset: { rpmPreset: String(rpm) }, closest: (selector: string) => selector === "form" ? form : null };
      click("#selection-controls", { closest: (selector: string) => selector === "[data-rpm-preset]" ? button : null });
    };
    preset(64);
    const before = snapshot();
    preset(128);
    const after = snapshot();
    assert.notDeepEqual(after, before);
    assert.ok(key("z"));
    assert.deepEqual(snapshot(), before);
    return { ref, preset, before, after };
  };
  await t.test("unchanged preset", async () => {
    const { preset, before, after } = await setup();
    preset(64);
    assert.deepEqual(snapshot(), before, "unchanged preset must keep constraint IDs");
    assert.ok(key("y"));
    assert.deepEqual(snapshot(), after, "unchanged preset must not clear redo");
  });
  await t.test("unchanged advanced Apply", async () => {
    const { ref, before, after } = await setup();
    constraint(ref);
    send(element("#constraint-form"), "submit");
    assert.deepEqual(snapshot(), before, "unchanged Apply must keep constraint IDs");
    assert.ok(key("y"));
    assert.deepEqual(snapshot(), after, "unchanged Apply must not clear redo");
  });
  await t.test("changing only the constraint expression is an undoable edit", async () => {
    const { ref } = await setup();
    const applyExpression = (expression: string) => {
      constraint(ref);
      element("#constraint-equals").value = expression;
      send(element("#constraint-form"), "submit");
      const bound = plant().constraints.find((item) => item.target.kind === "rpm");
      assert.ok(bound?.kind === "bound");
      assert.equal(bound.value, 64);
      assert.equal(bound.expression, expression);
    };
    applyExpression("32 * 2");
    await edit("change expression without changing RPM", () => applyExpression("16 * 4"));
  });
});

await test("undo and redo refit offscreen plants but keep a view that shows a restored node", async () => {
  const single = { ...legacy, components: [legacy.components[0]], connections: [] };
  const transform = () => element("#world").getAttribute("transform");
  const assertVisible = (x: number) => {
    const [, left, top, scale] = /^translate\(([^ ]+) ([^ ]+)\) scale\(([^)]+)\)$/.exec(transform()!)!.map(Number);
    const centerX = left + (x + 35) * scale;
    const centerY = top + (111 + 35) * scale;
    assert.ok(centerX > 0 && centerX < 1000 && centerY > 0 && centerY < 700, `restored tank at x=${x} must be on screen`);
  };
  await importGraph(single, "full");
  assertVisible(80);
  await importGraph(single, "full", 4000);
  assertVisible(4000);
  assert.ok(key("z"));
  assertVisible(80);
  assert.ok(key("y"));
  assertVisible(4000);

  drag(new TestElement(), {}, 240);
  assertVisible(4000);
  const panned = transform();
  select({ component: "tank" });
  click("#delete-selected");
  assert.ok(key("z"));
  assert.equal(transform(), panned, "undo must keep the panned view when the restored node is already visible");
});

await test("undo hides the SVG marquee when it interrupts box selection", () => {
  const marquee = element("#marquee");
  marquee.setAttribute("hidden", "");
  const background = new TestElement();
  pointer("pointerdown", background, 120, 200, { shiftKey: true });
  pointer("pointermove", background, 180, 240, { shiftKey: true });
  assert.equal(marquee.getAttribute("hidden"), null);
  assert.ok(key("z"));
  assert.equal(marquee.getAttribute("hidden"), "");
});
