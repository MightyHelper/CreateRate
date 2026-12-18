import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { listRecipes } from "../src/recipes.ts";
import { parsePlantTransferYaml, plantTransferYaml } from "../src/core/plant-transfer.ts";
import { createPlant } from "../src/plant.ts";

class TestElement extends EventTarget {
  id = "";
  hidden = false;
  innerHTML = "";
  attributes = new Map<string, string>();
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  querySelector(selector: string) { return element(`${this.id} ${selector}`); }
  contains(target: unknown) { return target === this || target === this.querySelector("[data-summary-close]"); }
  focus() { Object.assign(document, { activeElement: this }); }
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
const planButton = element("plan-toggle");
const bomButton = element("bom-toggle");
planButton.setAttribute("aria-controls", "plan-panel");
bomButton.setAttribute("aria-controls", "bom-panel");
element("#plan-panel").id = "plan-panel";
element("#bom-panel").id = "bom-panel";
element("#plan-panel").hidden = element("#bom-panel").hidden = element("#canvas-menu-items").hidden = true;
const storage = new Map(initialStorage);
let markLoaded!: () => void;
const loaded = new Promise<void>((resolve) => { markLoaded = resolve; });
let confirmed = false;
let prompts = 0;
const recipes = listRecipes();
Object.assign(globalThis, {
  document: Object.assign(new EventTarget(), {
    querySelector: (selector: string) => selector === "dialog[open]" ? null : element(selector),
    querySelectorAll: (selector: string) => selector === "[data-summary-toggle]" ? [planButton, bomButton] : [],
    hasFocus: () => true,
  }),
  window: new EventTarget(),
  MutationObserver: class { observe() {} },
  ResizeObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  fetch: async (path: string) => path === "build/browser-recipes.json" ? Response.json(recipes) : new Response(null, { status: 404 }),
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

planButton.dispatchEvent(new Event("click"));
assert.equal(element("#plan-panel").hidden, false);
assert.equal(planButton.getAttribute("aria-expanded"), "true");
assert.match(element("#plan-content").innerHTML, /No connected flows/);
bomButton.dispatchEvent(new Event("click"));
assert.equal(element("#plan-panel").hidden, true);
assert.equal(planButton.getAttribute("aria-expanded"), "false");
assert.equal(element("#bom-panel").hidden, false);
bomButton.dispatchEvent(new Event("click"));
assert.equal(element("#bom-panel").hidden, true);
assert.equal(bomButton.getAttribute("aria-expanded"), "false");
planButton.dispatchEvent(new Event("click"));
const closePlan = element("#plan-panel").querySelector("[data-summary-close]");
closePlan.focus();
closePlan.dispatchEvent(new Event("click"));
assert.equal(element("#plan-panel").hidden, true);
assert.equal(document.activeElement, planButton);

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

const fixture = parsePlantTransferYaml(readFileSync(new URL("../tests/resources/machine-bound.yaml", import.meta.url), "utf8")).plant;
const mixer = fixture.components.find((component) => component.kind === "process" && component.recipeId === "create:mixing/andesite_alloy")!;
const dripstone = fixture.components.find((component) => component.kind === "process" && component.recipeId === "createrate:natural/dripstone_lava")!;
const edited = { ...fixture, constraints: fixture.constraints.map((constraint) =>
  constraint.kind === "bound" && constraint.relation === "equals" && constraint.target.kind === "machine-count" && constraint.target.componentId === mixer.id
    ? { ...constraint, value: 2 } : constraint) };
assert.notDeepEqual(edited.constraints, fixture.constraints);
Object.defineProperty(globalThis, "navigator", { value: { clipboard: { readText: async () => plantTransferYaml(edited, "graph", { positions: {}, portOrder: {} }) } } });
element("#import-plant").dispatchEvent(new Event("click"));
await new Promise<void>((resolve) => setImmediate(resolve));
const dripstoneCard = element("#world").innerHTML.split(`data-component="${dripstone.id}"`)[1]?.split("<g class=\"process")[0];
assert.match(dripstoneCard, /Machines <tspan[^>]*>≥ 292<\/tspan>/);
planButton.dispatchEvent(new Event("click"));
assert.match(element("#plan-content").innerHTML, /Dripstone lava<small>[^<]+<\/small><\/th><td>[^]*?<\/td><td class="numeric">≥ 292<\/td>/);
bomButton.dispatchEvent(new Event("click"));
assert.match(element("#bom-content").innerHTML, /Dripstone cauldron<\/th><td class="numeric">≥ 292<\/td>/);
console.log("Machine-count display regression passed: canvas, Plan, and BOM show ≥ 292 for the edited plant");
