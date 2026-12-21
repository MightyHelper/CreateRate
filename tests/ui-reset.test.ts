import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { listItemIcons, listMachineLayoutRules, listMachineModelIds, listMachineModels, listRecipes } from "../src/recipes.ts";
import { parsePlantTransferYaml, plantTransferYaml } from "../src/core/plant-transfer.ts";
import { createPlant } from "../src/plant.ts";
import { createRecipeChainPlanner } from "../src/core/recipe-chain.ts";
import { setPlantExactConstraints } from "../src/core/plant-constraints.ts";
import { rateDisplayKey } from "../src/ui/rate-display.ts";

class TestElement extends EventTarget {
  id = "";
  hidden = false;
  disabled = false;
  open = false;
  value = "";
  innerHTML = "";
  attributes = new Map<string, string>();
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  setAttribute(name: string, value: string) { this.attributes.set(name, value); }
  removeAttribute(name: string) { this.attributes.delete(name); }
  insertAdjacentHTML(_position: string, markup: string) { this.innerHTML += markup; }
  querySelector(selector: string) { return element(`${this.id} ${selector}`); }
  querySelectorAll() { return []; }
  append() {}
  contains(target: unknown) { return target === this || target === this.querySelector("[data-summary-close]"); }
  focus() { Object.assign(document, { activeElement: this }); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  closest() { return null; }
  setPointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
}

const elements = new Map<string, TestElement>();
function element(selector: string) {
  if (!elements.has(selector)) elements.set(selector, new TestElement());
  return elements.get(selector)!;
}

const recipes = listRecipes();
const lavaRecipe = recipes.find(({ id }) => id === "createrate:natural/dripstone_lava")!;
const lavaPort = { componentId: "dripstone", direction: "output" as const, resource: lavaRecipe.output };
const lavaUnits = { [rateDisplayKey({ kind: "port-rate", port: lavaPort })!]: { amount: "items", period: "second", fluidAmount: "buckets" } };
const initialStorage = new Map([
  ["createrate:plant", JSON.stringify({ ...createPlant("main"), components: [
    { id: "source", kind: "supply", resource: { type: "item", id: "minecraft:iron_ingot" } },
    { id: lavaPort.componentId, kind: "process", recipeId: lavaRecipe.id },
  ] })],
  ["createrate:positions", JSON.stringify({ source: { x: 80, y: 120 }, dripstone: { x: 200, y: 120 } })],
  ["createrate:port-order", JSON.stringify({ source: { output: ["item:minecraft:iron_ingot"] } })],
  ["createrate:rate-display-overrides", JSON.stringify(lavaUnits)],
]);
const planButton = element("plan-toggle");
const bomButton = element("bom-toggle");
planButton.setAttribute("aria-controls", "plan-panel");
bomButton.setAttribute("aria-controls", "bom-panel");
element("#plan-panel").id = "plan-panel";
element("#bom-panel").id = "bom-panel";
element("#plan-panel").hidden = element("#bom-panel").hidden = element("#canvas-menu-items").hidden = true;
const storage = new Map(initialStorage);
let releaseCatalog!: () => void;
const catalogReady = new Promise<void>((resolve) => { releaseCatalog = resolve; });
let releaseModels!: () => void;
const modelsReady = new Promise<void>((resolve) => { releaseModels = resolve; });
let modelsRequested = false;
element("#plan-chain").disabled = true;
let confirmed = false;
let prompts = 0;
let plantSaves = 0;
Object.assign(globalThis, {
  document: Object.assign(new EventTarget(), {
    baseURI: "http://localhost/",
    createElement: () => new TestElement(),
    querySelector: (selector: string) => selector === "dialog[open]" ? null : element(selector),
    querySelectorAll: (selector: string) => selector === "[data-summary-toggle]" ? [planButton, bomButton] : [],
    hasFocus: () => true,
  }),
  window: new EventTarget(),
  MutationObserver: class { observe() {} },
  ResizeObserver: class { observe() {} },
  matchMedia: () => ({ matches: false }),
  fetch: async (path: string) => {
    if (path === "data/item-models.json.gz") {
      modelsRequested = true;
      await modelsReady;
      return new Response(null, { status: 404 });
    }
    if (path !== "build/browser-recipes.json") return new Response(null, { status: 404 });
    await catalogReady;
    return Response.json({
      recipes,
      itemIcons: listItemIcons(),
      machineLayoutRules: listMachineLayoutRules(),
      machineModelIds: listMachineModelIds(),
      machineModels: listMachineModels(),
    });
  },
  localStorage: {
    getItem: (key: string) => storage.get(key),
    setItem(key: string, value: string) {
      storage.set(key, value);
      if (key === "createrate:plant") plantSaves++;
    },
  },
  confirm: () => { prompts++; return confirmed; },
});

await import("../src/ui/index.ts");
assert.equal(element("#status").textContent, "Loading recipes…");
element("#add-process").dispatchEvent(new Event("click"));
assert.equal(element("#recipe-picker").open, false, "the picker must not show an empty catalog while recipes are loading");
const canvas = element("#plant-canvas");
for (const kind of ["pointerdown", "pointerup"]) {
  canvas.dispatchEvent(Object.assign(new Event(kind), { button: 0, pointerId: 1, pointerType: "mouse", clientX: 20, clientY: 20 }));
}
assert.equal(plantSaves, 1, "the canvas click must save before the recipe catalog resolves");
assert.equal(storage.get("createrate:rate-display-overrides"), JSON.stringify(lavaUnits),
  "a canvas click before the recipe catalog resolves must not erase a process port override");
assert.deepEqual(storage, initialStorage);
planButton.dispatchEvent(new Event("click"));
assert.match(element("#plan-content").innerHTML, /No connected flows/);
planButton.dispatchEvent(new Event("click"));
releaseCatalog();
await new Promise<void>((resolve) => setImmediate(resolve));
assert.equal(modelsRequested, true);
assert.equal(element("#plan-chain").disabled, false, "Plan chain must be available while optional 3D item models are still loading");
element("#plan-chain").dispatchEvent(new Event("click"));
assert.equal(element("#item-picker").open, true);
assert.match(element("#item-options").innerHTML, /data-item-kind="target"/);
element("#item-picker").close();
element("#add-process").dispatchEvent(new Event("click"));
assert.equal(element("#recipe-picker").open, true);
assert.match(element("#recipe-options").innerHTML, /data-recipe=/);
element("#recipe-picker").close();
releaseModels();
console.log("Catalog startup: Add process and Plan chain work while optional 3D models are still loading");
assert.equal(plantSaves, 2, "the catalog load must also save the plant");
assert.equal(storage.get("createrate:rate-display-overrides"), JSON.stringify(lavaUnits));
console.log("Canvas click before catalog load: saved dripstone output override survived the click and catalog load");
const originalCanvas = element("#world").innerHTML;
assert.match(originalCanvas, /data-component="source"/);
const loadedStorage = new Map(storage);

planButton.dispatchEvent(new Event("click"));
assert.equal(element("#plan-panel").hidden, false);
assert.equal(planButton.getAttribute("aria-expanded"), "true");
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
assert.deepEqual(storage, loadedStorage, "cancelling Reset should leave the saved plant and layout unchanged");
assert.equal(element("#world").innerHTML, originalCanvas);
assert.equal(prompts, 1);

confirmed = true;
element("#reset-plant").dispatchEvent(new Event("click"));
assert.equal(prompts, 2);
assert.equal(element("#world").innerHTML, "");
assert.equal(storage.get("createrate:plant"), JSON.stringify(createPlant("main")));
assert.equal(storage.get("createrate:positions"), "{}");
assert.equal(storage.get("createrate:port-order"), "{}");
assert.equal(storage.get("createrate:rate-display-overrides"), "{}");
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
const plan = element("#plan-content").innerHTML;
assert.match(plan, /Dripstone lava<small>[^<]+<\/small><\/span><\/div><\/th><td>[^]*?<\/td><td class="numeric">≥ 292<\/td>/);
const [processes, flows] = plan.split('<h3 id="plan-flows">');
assert.match(processes, /<svg class="plan-icon"[^>]*><defs><symbol id="(machine-layout-\d+)"[^]*?<use class="machine-model machine-layout-icon" href="#\1"[^>]*\/><\/svg><span>Andesite alloy<small>P1<\/small>/);
assert.match(processes, /<svg class="plan-icon"[^>]*><image[^>]*href="[^"]*andesite_alloy\.png"[^>]*\/><\/svg><span>Andesite alloy<small>/);
assert.match(flows, /<svg class="plan-icon"[^>]*><image[^>]*href="[^"]*andesite_alloy\.png"[^>]*\/><\/svg><span>Andesite alloy<small>P1 → Sink:/);
assert.match(flows, /<svg class="plan-icon"[^>]*>[^]*?lava_still\.png[^]*?<\/svg><span>Lava<small>/);
console.log("Plan icons passed: machine model, item output, item flow, and fluid flow");
bomButton.dispatchEvent(new Event("click"));
assert.match(element("#bom-content").innerHTML, /Dripstone cauldron<\/th><td class="numeric">≥ 292<\/td>/);
console.log("Machine-count display regression passed: canvas, Plan, and BOM show ≥ 292 for the edited plant");

let chainId = 0;
const createId = (prefix: string) => `${prefix}-${++chainId}`;
const { plant: chain, rootId } = createRecipeChainPlanner(recipes)
  .build({ type: "item", id: "minecraft:sand" }, 60, createId, "create:crushing/gravel");
const upstream = chain.components.find((component) => component.kind === "process" && component.recipeId === "create:milling/cobblestone")!;
const protectedChain = setPlantExactConstraints(chain, [{ kind: "machine-count", componentId: upstream.id }], 30, createId);
navigator.clipboard.readText = async () => plantTransferYaml(protectedChain, "graph", { positions: {}, portOrder: {} });
element("#import-plant").dispatchEvent(new Event("click"));
await new Promise<void>((resolve) => setImmediate(resolve));
Object.assign(globalThis, { CSS: { escape: (id: string) => id } });
const selectRoot = new Event("keydown", { cancelable: true });
Object.defineProperties(selectRoot, {
  key: { value: "Enter" },
  target: { value: { closest: () => null, matches: () => true, dataset: { component: rootId } } },
});
window.dispatchEvent(selectRoot);
assert.match(element("#selection-actions").innerHTML, /<button[^>]*disabled aria-describedby="swap-recipe-reason">Swap recipe<\/button>/);
assert.match(element("#selection-actions").innerHTML, /Can't swap: The branch has a custom constraint\./);
console.log("Protected upstream chain: Swap recipe stays visible and explains the custom constraint");

const marquee = element("#marquee");
Reflect.deleteProperty(marquee, "hidden");
marquee.setAttribute("hidden", "");
Object.assign(globalThis, {
  Element: TestElement,
  requestAnimationFrame: setImmediate,
  cancelAnimationFrame: clearImmediate,
});
function shiftPointer(kind: string, clientX: number, clientY: number, pointerId = 1) {
  canvas.dispatchEvent(Object.assign(new Event(kind, { cancelable: true }), {
    button: 0, shiftKey: true, pointerId, pointerType: pointerId === 1 ? "mouse" : "touch", clientX, clientY,
  }));
}
function dragMarquee() {
  shiftPointer("pointerdown", 20, 20);
  shiftPointer("pointermove", 160, 180);
  assert.deepEqual(["x", "y", "width", "height"].map((attribute) => marquee.getAttribute(attribute)), ["20", "20", "140", "160"]);
  assert.equal(marquee.getAttribute("hidden"), null, "Shift-drag must remove the SVG marquee's hidden attribute");
}
dragMarquee();
shiftPointer("pointerup", 160, 180);
assert.equal(marquee.getAttribute("hidden"), "", "releasing the pointer must hide the marquee");
dragMarquee();
shiftPointer("pointercancel", 160, 180);
assert.equal(marquee.getAttribute("hidden"), "", "cancelling the pointer must hide the marquee");
dragMarquee();
shiftPointer("pointerdown", 200, 220, 2);
assert.equal(marquee.getAttribute("hidden"), "", "switching from box selection to pinch must hide the marquee");
shiftPointer("pointercancel", 200, 220, 2);
shiftPointer("pointercancel", 160, 180);
dragMarquee();
element("#import-plant").dispatchEvent(new Event("click"));
await new Promise<void>((resolve) => setImmediate(resolve));
assert.equal(marquee.getAttribute("hidden"), "", "replacing the plant during a drag must hide the marquee");
shiftPointer("pointercancel", 160, 180);
console.log("Shift-drag marquee: outline shown during drag and hidden on release, cancel, pinch, or import");

const sandRecipes = ["create:crushing/gravel", "create:milling/sandstone"];
const testChainPlanner = createRecipeChainPlanner(recipes);
const removeGravel = { closest: () => ({ dataset: { removeChainRule: "item:minecraft:gravel" } }) };
function clickWithTarget(selector: string, target: object) {
  const event = new Event("click");
  Object.defineProperty(event, "target", { value: target });
  element(selector).dispatchEvent(event);
}
Object.assign(element("#chain-target-rate"), { select() {} });
Object.assign(globalThis, {
  Worker: class {
    onmessage?: (event: unknown) => void;
    postMessage({ id, target, rules }: import("../src/ui/recipe-chain-worker.ts").ChainTargetRequest) {
      if (id === undefined) return;
      const route = testChainPlanner.defaultRoute(target, rules);
      this.onmessage?.({ data: { id, route, options: testChainPlanner.alternatives(target, route) } });
    }
  },
});
function configureTarget(itemId: string) {
  element("#plan-chain").dispatchEvent(new Event("click"));
  clickWithTarget("#item-options", { closest: () => ({ dataset: { itemKey: `item:${itemId}` } }) });
  assert.ok(element("#chain-target").open);
}
configureTarget("minecraft:gravel");
element("#chain-stop-item").dispatchEvent(new Event("click"));
assert.equal(element("#chain-recipe-description").textContent, "Stopped · use as a raw input");
element("#chain-target").close();
configureTarget("minecraft:sand");
const explicitSandRecipe = Object.assign(new TestElement(), { dataset: { recipe: sandRecipes[1] } });
Object.assign(element("#recipe-options"), { querySelectorAll: () => [explicitSandRecipe] });
element("#chain-target-recipe").dispatchEvent(new Event("click"));
assert.ok(element("#recipe-picker").open);
explicitSandRecipe.dispatchEvent(new Event("click"));
assert.equal(element("#chain-recipe-description").textContent, sandRecipes[1]);
assert.equal(element("#chain-prefer-route").disabled, false, "a recipe chosen in the picker can be preferred");
clickWithTarget("#chain-rule-list", removeGravel);
assert.equal(element("#chain-recipe-description").textContent, sandRecipes[1], "removing an unrelated rule must preserve the explicitly selected recipe");
assert.equal(element("#chain-recipe-automatic").hidden, false);
element("#chain-recipe-automatic").dispatchEvent(new Event("click"));
assert.equal(element("#chain-recipe-description").textContent, `Automatic · ${sandRecipes[0]}`);
console.log("Plan chain: removing an unrelated rule keeps the chosen recipe");

element("#chain-stop-item").dispatchEvent(new Event("click"));
assert.equal(element("#chain-recipe-description").textContent, "Stopped · use as a raw input");
element("#chain-target-recipe").dispatchEvent(new Event("click"));
explicitSandRecipe.focus();
const querySelector = document.querySelector;
document.querySelector = ((selector: string) => selector === "dialog[open]"
  ? ["#recipe-picker", "#chain-target"].map(element).find((dialog) => dialog.open) ?? null
  : querySelector(selector)) as typeof document.querySelector;
const undoStop = new Event("keydown", { cancelable: true });
Object.defineProperties(undoStop, {
  key: { value: "z" }, ctrlKey: { value: true }, target: { value: document.activeElement },
});
window.dispatchEvent(undoStop);
document.querySelector = querySelector;
assert.equal(undoStop.defaultPrevented, true);
assert.equal(element("#recipe-picker").open, false);
assert.equal(element("#chain-target").open, true);
assert.deepEqual(JSON.parse(storage.get("createrate:chain-rules")!), {});
assert.equal(element("#chain-recipe-description").textContent, `Automatic · ${sandRecipes[0]}`);
element("#chain-target-rate").value = "60";
element("#chain-target-form").dispatchEvent(new Event("submit", { cancelable: true }));
assert.ok(JSON.parse(storage.get("createrate:plant")!).components.some(({ recipeId }: { recipeId?: string }) => recipeId === sandRecipes[0]));
console.log("Plan chain: undoing a stop from the recipe picker restores automatic expansion");

element("#chain-target").close();
const carrot = { type: "item" as const, id: "minecraft:carrot" };
const carrotPlanner = createRecipeChainPlanner(recipes);
const carrotRecipe = "createrate:natural/carrot";
assert.equal(carrotPlanner.defaultRecipe(carrot), undefined, "automatic planning uses raw carrots");
const carrotPlan = carrotPlanner.build(carrot, 60, createId, carrotRecipe);
assert.equal(carrotPlanner.swapOptions(carrotPlan.plant, carrotPlan.rootId), undefined);
navigator.clipboard.readText = async () => plantTransferYaml(carrotPlan.plant, "graph", { positions: {}, portOrder: {} });
element("#import-plant").dispatchEvent(new Event("click"));
await new Promise<void>((resolve) => setImmediate(resolve));
const editCarrot = new Event("contextmenu", { cancelable: true });
Object.defineProperty(editCarrot, "target", {
  value: { closest: () => ({ dataset: { component: carrotPlan.rootId } }) },
});
canvas.dispatchEvent(editCarrot);
assert.match(element("#selection-actions").innerHTML, /data-selection-action="prefer-route"/);
assert.doesNotMatch(element("#selection-actions").innerHTML, /data-selection-action="swap-recipe"/);
clickWithTarget("#selection-actions", { closest: () => ({ dataset: { selectionAction: "prefer-route" } }) });
assert.deepEqual(JSON.parse(storage.get("createrate:chain-rules")!), { "item:minecraft:carrot": carrotRecipe });
assert.match(element("#selection-actions").innerHTML, /data-selection-action="prefer-route"[^>]*aria-pressed="true"/);
console.log("Plan chain: a sole carrot producer can be preferred from its node popover");
