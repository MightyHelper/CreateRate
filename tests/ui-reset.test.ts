import { strict as assert } from "node:assert";
import { createPlant } from "../src/plant.ts";

class TestElement extends EventTarget {
  hidden = false;
  innerHTML = "";
  setAttribute() {}
  getBoundingClientRect() { return { width: 800, height: 600 }; }
}

const elements = new Map<string, TestElement>();
function element(selector: string) {
  if (!elements.has(selector)) elements.set(selector, new TestElement());
  return elements.get(selector)!;
}

const initialStorage = new Map([
  ["createrate:plant", JSON.stringify({ ...createPlant("main"), components: [
    { id: "source", kind: "supply", resource: { type: "item", id: "minecraft:iron_ingot" } },
  ] })],
  ["createrate:positions", JSON.stringify({ source: { x: 80, y: 120 } })],
  ["createrate:port-order", JSON.stringify({ source: { output: ["item:minecraft:iron_ingot"] } })],
]);
const storage = new Map(initialStorage);
let markLoaded!: () => void;
const loaded = new Promise<void>((resolve) => { markLoaded = resolve; });
let confirmed = false;
let prompts = 0;
Object.assign(globalThis, {
  document: Object.assign(new EventTarget(), {
    querySelector: (selector: string) => selector === "dialog[open]" ? null : element(selector),
    querySelectorAll: () => [],
    hasFocus: () => true,
  }),
  window: new EventTarget(),
  MutationObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  fetch: async (path: string) => path === "build/browser-recipes.json" ? Response.json([]) : new Response(null, { status: 404 }),
  localStorage: {
    getItem: (key: string) => storage.get(key),
    setItem(key: string, value: string) {
      storage.set(key, value);
      if (key === "createrate:port-order") markLoaded();
    },
  },
  confirm: () => { prompts++; return confirmed; },
});

await import("../src/ui/index.ts");
await loaded;
const originalCanvas = element("#world").innerHTML;
assert.match(originalCanvas, /data-component="source"/);
assert.deepEqual(storage, initialStorage);

element("#reset-plant").dispatchEvent(new Event("click"));
assert.deepEqual(storage, initialStorage, "cancelling Reset should leave the saved plant and layout unchanged");
assert.equal(element("#world").innerHTML, originalCanvas);
assert.equal(prompts, 1);

confirmed = true;
element("#reset-plant").dispatchEvent(new Event("click"));
assert.equal(prompts, 2);
assert.equal(element("#world").innerHTML, "");
assert.equal(storage.get("createrate:plant"), JSON.stringify(createPlant("main")));
assert.equal(storage.get("createrate:positions"), "{}");
assert.equal(storage.get("createrate:port-order"), "{}");
console.log("Reset confirmation tests passed");
