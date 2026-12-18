import { strict as assert } from "node:assert";
import type { Plant, PlantQuantityRef } from "../src/plant.ts";
import type { Recipe } from "../src/recipes.ts";
import type { RateDisplayOverrides } from "../src/core/rate-units.ts";

const elements = new Map<string, any>();
function element(selector: string) {
  if (!elements.has(selector)) elements.set(selector, {
    value: "", validity: { badInput: false }, checked: false, hidden: false, disabled: false, textContent: "", innerHTML: "", open: false,
    handlers: {} as Record<string, (event?: unknown) => void>,
    addEventListener(name: string, handler: (event?: unknown) => void) { this.handlers[name] = handler; },
    showModal() { this.open = true; }, close() { this.open = false; }, focus() {},
  });
  return elements.get(selector);
}
(globalThis as any).document = { querySelector: element };
(globalThis as any).localStorage = { getItem: () => null, setItem() {} };
const { createConstraintUi } = await import("../src/ui/constraints.ts");
const { pruneRateDisplayOverrides, rateDisplayKey, rateUnitsFor, setRateDisplayUnits } = await import("../src/ui/rate-display.ts");
setRateDisplayUnits({ amount: "items", period: "minute" });
const resource = { type: "item" as const, id: "minecraft:iron_ingot" };
const target: PlantQuantityRef = { kind: "port-rate", port: { componentId: "source", direction: "output", resource } };
let plant: Plant = { id: "plant", components: [{ id: "source", kind: "supply", resource }], connections: [], constraints: [] };
let counter = 0;
const overrides: RateDisplayOverrides = {};
const ui = createConstraintUi({
  getPlant: () => plant, setPlant: (next) => { plant = next; }, getRecipe: () => undefined,
  getRateDisplayOverrides: () => overrides,
  setRateDisplayOverride: (key, units) => { if (units) overrides[key] = units; else delete overrides[key]; },
  save() {}, render() {}, setStatus() {}, nextId: (prefix) => `${prefix}-${counter++}`,
  dispatchGesture() {}, closeDialog() {},
});

// A failure in a later field must not partially convert an earlier field.
ui.open(target);
element("#constraint-equals").value = "120";
element("#constraint-minimum").value = "-1";
element("#constraint-period-unit").value = "second";
assert.doesNotThrow(() => element("#constraint-period-unit").handlers.change());
assert.equal(element("#constraint-period-unit").value, "minute");
assert.equal(element("#constraint-equals").value, "120");
assert.equal(element("#constraint-minimum").value, "-1");
assert.equal(element("#constraint-error").hidden, false);
element("#constraint-minimum").value = "";
element("#constraint-period-unit").value = "second";
element("#constraint-period-unit").handlers.change();
assert.equal(Number(element("#constraint-equals").value), 2);
ui.save();
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 120));

// Amount changes must provide the same atomic behavior.
ui.open(target);
element("#constraint-units-reset").handlers.click();
ui.close();
plant = { ...plant, constraints: [] };
ui.open(target);
element("#constraint-equals").value = "128";
element("#constraint-maximum").value = "-1";
element("#constraint-amount-unit").value = "stacks";
assert.doesNotThrow(() => element("#constraint-amount-unit").handlers.change());
assert.equal(element("#constraint-amount-unit").value, "items");
assert.equal(element("#constraint-equals").value, "128");
assert.equal(element("#constraint-maximum").value, "-1");
element("#constraint-maximum").value = "";
element("#constraint-amount-unit").value = "stacks";
element("#constraint-amount-unit").handlers.change();
assert.equal(Number(element("#constraint-equals").value), 2);
ui.save();
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 128));

for (const selector of ["#constraint-equals", "#constraint-minimum", "#constraint-maximum"]) {
  ui.open(target);
  const saved = plant;
  const field = element(selector);
  // The browser exposes an incomplete number like "1e" as an empty value with badInput.
  field.value = "";
  field.validity.badInput = true;
  element("#constraint-form").handlers.submit({ preventDefault() {} });
  assert.equal(plant, saved, `${selector} must not replace saved constraints on bad input`);
  assert.equal(element("#constraint-editor").open, true);
  assert.equal(element("#constraint-error").hidden, false);

  element("#constraint-period-unit").value = "second";
  element("#constraint-period-unit").handlers.change();
  assert.equal(element("#constraint-period-unit").value, "minute");
  assert.equal(element("#constraint-error").hidden, false);

  field.validity.badInput = false;
  element("#constraint-equals").value = "3";
  element("#constraint-form").handlers.submit({ preventDefault() {} });
  assert.equal(element("#constraint-editor").open, false);
  assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 192));
}

ui.open(target);
const beforeClear = plant;
element("#constraint-clear").handlers.click();
assert.equal(element("#constraint-equals").value, "");
assert.equal(plant, beforeClear);
ui.close();
assert.equal(plant, beforeClear);
ui.open(target);
element("#constraint-clear").handlers.click();
let submitted = false;
element("#constraint-form").handlers.submit({ preventDefault: () => { submitted = true; } });
assert.equal(submitted, true);
assert.equal(plant.constraints.length, 0);

const water = { type: "fluid" as const, id: "minecraft:water" };
const waterSource = { componentId: "water-source", direction: "output" as const, resource: water };
const waterSink = { componentId: "water-sink", direction: "input" as const, resource: water };
const flow = { kind: "connection-rate" as const, connectionId: "water-flow" };
const waterPort = { kind: "port-rate" as const, port: waterSink };
plant = {
  ...plant,
  components: [...plant.components, { id: "water-source", kind: "supply", resource: water }, { id: "water-sink", kind: "demand", resource: water }],
  connections: [{ id: flow.connectionId, from: waterSource, to: waterSink }],
  constraints: [{ id: "water-limit", target: flow, kind: "bound", relation: "equals", value: 2500 }],
};
ui.open(flow);
assert.equal(element("#constraint-unit-equals").textContent, "mB/min");
element("#constraint-amount-unit").value = "buckets";
element("#constraint-amount-unit").handlers.change();
element("#constraint-period-unit").value = "hour";
element("#constraint-period-unit").handlers.change();
assert.equal(Number(element("#constraint-equals").value), 150);
assert.equal(element("#constraint-unit-equals").textContent, "B/h");
assert.equal(rateUnitsFor(target, overrides).amount, "stacks");
assert.deepEqual(rateUnitsFor(waterPort, overrides), { amount: "items", period: "minute" });
ui.save();
assert.match(ui.controlFor(flow, "Flow rate"), /= 150 B\/h/);
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.value === 2500));
assert.deepEqual(pruneRateDisplayOverrides(overrides, { ...plant, connections: [] }, new Map()), {
  [rateDisplayKey(target)!]: overrides[rateDisplayKey(target)!],
});
ui.open(flow);
assert.equal(Number(element("#constraint-equals").value), 150);
element("#constraint-units-default").handlers.click();
assert.equal(overrides[rateDisplayKey(flow)!], undefined);
assert.deepEqual(rateUnitsFor(waterPort, overrides), { amount: "items", period: "hour", fluidAmount: "buckets" });
assert.equal(rateUnitsFor(target, overrides).period, "minute");
ui.open(target);
element("#constraint-units-reset").handlers.click();
assert.equal(element("#constraint-unit-equals").textContent, "items/h");
assert.equal(overrides[rateDisplayKey(target)!], undefined);
setRateDisplayUnits({ amount: "items", period: "minute" });

const paintRecipe: Recipe = {
  id: "railways:mixing/palettes/dye/gray_from_black_white",
  method: "mixing",
  inputs: [
    { type: "fluid", id: "railways:paint", amount: 125, nbt: { Color: "black" } },
    { type: "fluid", id: "railways:paint", amount: 125, nbt: { Color: "white" } },
  ],
  output: { type: "fluid", id: "railways:paint", nbt: { Color: "gray" } },
  outputAmount: 250,
  outputs: [{ resource: { type: "fluid", id: "railways:paint", nbt: { Color: "gray" } }, amount: 250 }],
};
const mixer = { id: "mixer", kind: "process", recipeId: paintRecipe.id } as const;
const paintUi = createConstraintUi({
  getPlant: () => ({ ...plant, components: [mixer] }),
  getRecipe: (id) => id === paintRecipe.id ? paintRecipe : undefined,
  getRateDisplayOverrides: () => overrides, setRateDisplayOverride() {},
  setPlant() {}, save() {}, render() {}, setStatus() {}, nextId: (prefix) => prefix,
  dispatchGesture() {}, closeDialog() {},
});
console.log("Constraint units: mixed overrides, default fallback, and canonical bucket bounds verified");
const paintButtons = [...paintUi.controlsFor(mixer).matchAll(/>Input paint([^<]*)<\/button>/g)].map((match) => match[1]);
const paintTitles = paintRecipe.inputs.map((resource) => {
  paintUi.open({ kind: "port-rate", port: { componentId: mixer.id, direction: "input", resource } });
  return element("#constraint-title").textContent;
});
assert.deepEqual({ paintButtons, paintTitles }, {
  paintButtons: [" {&quot;Color&quot;:&quot;black&quot;} · ? mB/min", " {&quot;Color&quot;:&quot;white&quot;} · ? mB/min"],
  paintTitles: [
    'Set input rate constraint · paint {"Color":"black"}',
    'Set input rate constraint · paint {"Color":"white"}',
  ],
});
