import { strict as assert } from "node:assert";
import { test } from "node:test";

class TestRect {
  constructor(readonly x: number, readonly y: number, readonly width = 0, readonly height = 0) {}
  get left() { return this.x; }
  get top() { return this.y; }
  get right() { return this.x + this.width; }
  get bottom() { return this.y + this.height; }
}

let componentRect = new TestRect(300, 200, 280, 160);
const summaryRailRect = new TestRect(1236, 82, 44, 700);

class MockElement extends EventTarget {
  id = "";
  hidden = false;
  open = false;
  disabled = false;
  checked = false;
  value = "";
  textContent = "";
  innerHTML = "";
  offsetWidth = 304;
  offsetHeight = 240;
  style = { transform: "", zIndex: "" };
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  classList = { toggle() {}, contains() { return false; } };
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  append() {}
  focus() { activeElement = this; }
  select() {}
  showModal() { this.open = true; }
  close() { this.open = false; }
  setPointerCapture() {}
  contains(target: unknown) { return target === this; }
  closest() { return null; }
  matches() { return false; }
  getBoundingClientRect() { return new TestRect(0, 0, 1280, 800); }
  querySelector(selector: string) {
    if (selector.includes("data-component") && selector.includes("-body")) {
      return { getBoundingClientRect: () => componentRect };
    }
    if (selector.includes("data-edge") && selector.includes(".edge")) {
      return {
        getScreenCTM: () => ({ a: 1, b: 0, c: 0, d: 1 }),
        getTotalLength: () => 200,
        getPointAtLength: (length: number) => ({ matrixTransform: () => ({ x: 200 + length, y: 260 }) }),
      };
    }
    return null;
  }
  querySelectorAll() { return []; }
}

const elements = new Map<string, MockElement>();
let activeElement: unknown = null;
function getElement(selector: string): MockElement | null {
  if (selector === "dialog[open]") {
    for (const element of elements.values()) if (element.open) return element;
    return null;
  }
  if (!elements.has(selector)) {
    const el = new MockElement();
    if (selector.startsWith("#")) el.id = selector.slice(1);
    elements.set(selector, el);
  }
  return elements.get(selector)!;
}

const iron = { type: "item" as const, id: "minecraft:iron_nugget" };
const alloy = { type: "item" as const, id: "create:andesite_alloy" };
const recipe = {
  id: "create:mixing/andesite_alloy",
  method: "mixing",
  inputs: [{ ...iron, amount: 1 }],
  output: alloy,
  outputAmount: 1,
  outputs: [{ resource: alloy, amount: 1 }],
};
const initialPlant = {
  id: "main",
  components: [
    { id: "src-1", kind: "supply", resource: iron },
    { id: "proc-1", kind: "process", recipeId: recipe.id },
    { id: "sink-1", kind: "demand", resource: alloy },
  ],
  connections: [
    { id: "flow-1", from: { componentId: "src-1", direction: "output", resource: iron }, to: { componentId: "proc-1", direction: "input", resource: iron } },
    { id: "flow-2", from: { componentId: "proc-1", direction: "output", resource: alloy }, to: { componentId: "sink-1", direction: "input", resource: alloy } },
  ],
  constraints: [],
};
const storage = new Map([
  ["createrate:plant", JSON.stringify(initialPlant)],
  ["createrate:positions", JSON.stringify({ "src-1": { x: 80, y: 120 }, "proc-1": { x: 320, y: 120 }, "sink-1": { x: 720, y: 160 } })],
]);

getElement("#selection-info")!.hidden = true;
getElement("#canvas-menu-items")!.hidden = true;
getElement("#plan-panel")!.hidden = true;
getElement("#bom-panel")!.hidden = true;
getElement(".summary-rail")!.getBoundingClientRect = () => summaryRailRect;

Object.assign(globalThis, {
  CSS: { escape: (value: string) => value },
  DOMRect: TestRect,
  document: Object.assign(new EventTarget(), {
    querySelector: getElement,
    querySelectorAll: () => [],
    hidden: false,
    hasFocus: () => true,
    elementFromPoint: () => null,
    get activeElement() { return activeElement; },
  }),
  window: Object.assign(new EventTarget(), {
    innerWidth: 1280,
    innerHeight: 800,
    setTimeout,
    clearTimeout,
  }),
  MutationObserver: class { observe() {} },
  ResizeObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  },
  fetch: async (url: string) => url === "build/browser-recipes.json" ? Response.json([recipe]) : new Response(null, { status: 404 }),
});

await import("../src/ui/index.ts");
await new Promise<void>((resolve) => setImmediate(resolve));

const canvas = getElement("#plant-canvas")!;
const selectionInfo = getElement("#selection-info")!;
const constraintEditor = getElement("#constraint-editor")!;

function makeComponentTarget(componentId: string, constraintTarget?: unknown) {
  const componentEl = { dataset: { component: componentId } };
  const rateEl = constraintTarget ? { dataset: { constraintTarget: JSON.stringify(constraintTarget) } } : null;
  return {
    closest(selector: string) {
      if (selector === "[data-constraint-target]") return rateEl;
      if (selector === "g[data-component]" || selector === "g[data-component], [data-edge]") return componentEl;
      return null;
    },
  };
}

function makeFlowTarget(edgeId: string) {
  const edgeEl = { dataset: { edge: edgeId } };
  return {
    closest(selector: string) {
      if (selector === "[data-edge]" || selector === "g[data-component], [data-edge]") return edgeEl;
      return null;
    },
  };
}

function tap(target: unknown, pointerType: "mouse" | "touch", x = 400, y = 260) {
  for (const type of ["pointerdown", "pointerup"]) {
    const event = new Event(type, { cancelable: true });
    Object.defineProperties(event, {
      button: { value: 0 },
      pointerId: { value: 1 },
      pointerType: { value: pointerType },
      clientX: { value: x },
      clientY: { value: y },
      target: { value: target },
    });
    canvas.dispatchEvent(event);
  }
}

function leftClick(target: unknown, x = 400, y = 260) {
  tap(target, "mouse", x, y);
}

function rightClick(target: unknown, modifiers: { shiftKey?: boolean; ctrlKey?: boolean } = {}) {
  const event = new Event("contextmenu", { cancelable: true });
  Object.defineProperties(event, {
    button: { value: 2 },
    pointerType: { value: "mouse" },
    clientX: { value: 400 },
    clientY: { value: 260 },
    shiftKey: { value: Boolean(modifiers.shiftKey) },
    ctrlKey: { value: Boolean(modifiers.ctrlKey) },
    target: { value: target },
  });
  canvas.dispatchEvent(event);
  return event;
}

function pressKey(key: string, modifiers: { ctrlKey?: boolean } = {}) {
  const event = new Event("keydown", { cancelable: true });
  Object.defineProperties(event, {
    key: { value: key },
    ctrlKey: { value: Boolean(modifiers.ctrlKey) },
    target: { value: activeElement },
  });
  window.dispatchEvent(event);
  return event;
}

test("left-clicking a node selects it without opening the inline pop-out", () => {
  leftClick(makeComponentTarget("proc-1"));
  assert.equal(selectionInfo.hidden, true, "left-click should not open the inline edit pop-out");
  assert.equal(constraintEditor.open, false);
});

test("left-clicking a process input/output rate opens only the constraint dialog, not both popups", () => {
  const portTarget = { kind: "port-rate", port: { componentId: "proc-1", direction: "input", resource: iron } };
  leftClick(makeComponentTarget("proc-1", portTarget));
  assert.equal(constraintEditor.open, true, "constraint editor modal should open");
  assert.equal(selectionInfo.hidden, true, "inline pop-out must stay hidden when clicking a rate");
  constraintEditor.close();
});

test("right-clicking a node opens the inline edit pop-out and Escape closes it", () => {
  const event = rightClick(makeComponentTarget("proc-1"));
  assert.equal(event.defaultPrevented, true);
  assert.equal(selectionInfo.hidden, false, "right-clicking a node should open the inline pop-out");
  assert.equal(getElement("#selection-kind")!.textContent, "Process");

  pressKey("Escape");
  assert.equal(selectionInfo.hidden, true, "Escape should close the inline pop-out");
});

test("right-clicking a flow opens the inline edit pop-out instead of inserting a pool", () => {
  const poolsBefore = JSON.parse(storage.get("createrate:plant")!).components.filter((c: { kind: string }) => c.kind === "pool").length;
  const event = rightClick(makeFlowTarget("flow-1"));
  assert.equal(event.defaultPrevented, true);
  assert.equal(selectionInfo.hidden, false, "right-clicking a flow should open the inline pop-out");
  assert.equal(getElement("#selection-kind")!.textContent, "Flow");
  assert.match(getElement("#selection-actions")!.innerHTML, /data-selection-action="insert-pool"/);
  const poolsAfter = JSON.parse(storage.get("createrate:plant")!).components.filter((c: { kind: string }) => c.kind === "pool").length;
  assert.equal(poolsAfter, poolsBefore, "plain right-click on a flow should not immediately insert a pool");
});

test("right-clicking a node in a multi-selection opens bulk edit; clicking close hides the pop-out", () => {
  pressKey("a", { ctrlKey: true });
  assert.equal(selectionInfo.hidden, true, "Ctrl+A should select all nodes without opening the pop-out");

  rightClick(makeComponentTarget("proc-1"));
  assert.equal(selectionInfo.hidden, false);
  assert.equal(getElement("#selection-kind")!.textContent, "Bulk edit");

  getElement("#close-selection")!.dispatchEvent(new Event("click"));
  assert.equal(selectionInfo.hidden, true, "close button should hide the pop-out");
});

test("clicking a process rate while the inline pop-out is open closes the pop-out and opens only the constraint dialog", () => {
  rightClick(makeComponentTarget("proc-1"));
  assert.equal(selectionInfo.hidden, false);

  const portTarget = { kind: "port-rate", port: { componentId: "proc-1", direction: "input", resource: iron } };
  leftClick(makeComponentTarget("proc-1", portTarget));
  assert.equal(selectionInfo.hidden, true, "inline pop-out should close before opening constraint dialog");
  assert.equal(constraintEditor.open, true);
  constraintEditor.close();
});

test("desktop left-clicking an already-selected node stays selection-only", () => {
  pressKey("Escape");
  leftClick(makeComponentTarget("proc-1"));
  assert.equal(selectionInfo.hidden, true);
  leftClick(makeComponentTarget("proc-1"));
  assert.equal(selectionInfo.hidden, true, "second mouse left-click should not open the inline pop-out");
});

test("tapping an already-selected node on touch opens the inline pop-out", () => {
  pressKey("Escape");
  tap(makeComponentTarget("proc-1"), "touch");
  assert.equal(selectionInfo.hidden, true, "first touch tap should select without opening the pop-out");

  tap(makeComponentTarget("proc-1"), "touch");
  assert.equal(selectionInfo.hidden, false, "second touch tap on the selected node should open the pop-out");
  assert.equal(getElement("#selection-kind")!.textContent, "Process");

  tap(makeComponentTarget("proc-1"), "touch");
  assert.equal(selectionInfo.hidden, true, "tapping the node while its pop-out is open should close it");
});

test("dismissing a source/sink inline pop-out on touch without a matching tap does not open the recipe picker", async () => {
  const recipePicker = getElement("#recipe-picker")!;
  recipePicker.open = false;
  rightClick(makeComponentTarget("src-1"));
  assert.equal(selectionInfo.hidden, false);

  tap(makeComponentTarget("src-1"), "touch");
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  assert.equal(selectionInfo.hidden, true, "tapping the source while its pop-out is open should close it");
  assert.equal(recipePicker.open, false, "dismissing an editor without a prior tap must not trigger boundary expansion");
});

test("double-tapping an already-selected source on touch still opens the recipe picker", async () => {
  const recipePicker = getElement("#recipe-picker")!;
  recipePicker.open = false;
  pressKey("Escape");
  leftClick(makeComponentTarget("src-1"), 360, 260);
  assert.equal(selectionInfo.hidden, true);

  tap(makeComponentTarget("src-1"), "touch", 400, 260);
  tap(makeComponentTarget("src-1"), "touch", 400, 260);
  await new Promise<void>((resolve) => setTimeout(resolve, 10));
  assert.equal(selectionInfo.hidden, true, "double-tap should close the inline editor");
  assert.equal(recipePicker.open, true, "double-tap on an already-selected source should still expand it");
  recipePicker.close();
});

test("inline pop-out stays clear of the right-hand summary rail when positioned near the right edge", () => {
  componentRect = new TestRect(650, 200, 280, 160);
  try {
    rightClick(makeComponentTarget("proc-1"));
    assert.equal(selectionInfo.hidden, false);
    const match = /translate\((-?\d+)px,\s*(-?\d+)px\)/.exec(selectionInfo.style.transform);
    assert.ok(match, `expected translate transform, got ${selectionInfo.style.transform}`);
    const x = Number(match[1]);
    assert.ok(x + selectionInfo.offsetWidth <= summaryRailRect.left - 12,
      `expected popover right edge (${x + selectionInfo.offsetWidth}) <= ${summaryRailRect.left - 12} to stay clear of summary rail`);
  } finally {
    componentRect = new TestRect(300, 200, 280, 160);
  }
});
