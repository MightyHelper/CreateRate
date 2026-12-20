import { strict as assert } from "node:assert";
import { test } from "node:test";
import type { Plant, PlantQuantityRef } from "../src/plant.ts";
import type { Recipe } from "../src/recipes.ts";
import type { RateDisplayOverrides, RateDisplayUnits } from "../src/core/rate-units.ts";
import { evaluateNumericExpression } from "../src/ui/numeric-expression.ts";

assert.equal(evaluateNumericExpression("9 * 3.38"), 30.42);
assert.equal(evaluateNumericExpression("0.3 - 0.2"), 0.1);
assert.equal(evaluateNumericExpression("0.07 * 100"), 7);
assert.equal(evaluateNumericExpression("2 + 3 * 4"), 14);
assert.equal(evaluateNumericExpression(" (2 + 3) * -(-.5 + 1.) "), -2.5);
assert.equal(evaluateNumericExpression("20 / 2 / 5 - 1 - 0.5"), 0.5);
assert.equal(evaluateNumericExpression("1.2345678901234567e-12"), 1.2345678901234567e-12);
assert.equal(evaluateNumericExpression("9007199254740993"), 9007199254740992);
assert.equal(evaluateNumericExpression("1e-324 * 5"), Number.MIN_VALUE);
assert.equal(evaluateNumericExpression("1.7976931348623157e308"), Number.MAX_VALUE);
for (const invalid of ["1e", "1 +", "1 2", "2**3", "(2+3", "2+3)", "2(3)", "2*x", "Math.PI", "1/0", "0/0", "1e308 * 2", "1e309", "(".repeat(129) + "1" + ")".repeat(129)]) {
  assert.throws(() => evaluateNumericExpression(invalid), Error, invalid);
}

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
const { createConstraintUi, RPM_PRESETS, sharedSelectionTargets } = await import("../src/ui/constraints.ts");
const { setPlantExactConstraints } = await import("../src/core/plant-constraints.ts");
const { formatNumber, pruneRateDisplayOverrides, rateDisplayKey, rateText, rateUnitsFor, setRateDisplayUnits } = await import("../src/ui/rate-display.ts");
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
assert.match(ui.flowControls(plant.connections), /= 150 B\/h/);
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.value === 2500));
assert.deepEqual(pruneRateDisplayOverrides(overrides, { ...plant, connections: [] }, new Map()), {
  [rateDisplayKey(target)!]: overrides[rateDisplayKey(target)!],
});
ui.open(flow);
assert.equal(Number(element("#constraint-equals").value), 150);
element("#constraint-equals").value = "75 * 2";
element("#constraint-period-unit").value = "minute";
element("#constraint-period-unit").handlers.change();
assert.equal(element("#constraint-unit-equals").textContent, "B/min");
assert.equal(Number(element("#constraint-equals").value), 2.5);
element("#constraint-equals").value = "5 / 2";
ui.save();
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.value === 2500));
ui.open(flow);
element("#constraint-period-unit").value = "hour";
element("#constraint-period-unit").handlers.change();
element("#constraint-units-default").handlers.click();
assert.equal(overrides[rateDisplayKey(flow)!], undefined);
assert.deepEqual(rateUnitsFor(waterPort, overrides), { amount: "items", period: "hour", fluidAmount: "buckets" });
assert.equal(rateUnitsFor(target, overrides).period, "minute");
ui.open(target);
element("#constraint-units-reset").handlers.click();
assert.equal(element("#constraint-unit-equals").textContent, "items/h");
assert.equal(overrides[rateDisplayKey(target)!], undefined);

setRateDisplayUnits({ amount: "items", period: "minute" });
ui.open(target);
const beforeExpression = plant;
const equals = element("#constraint-equals");
const minimum = element("#constraint-minimum");
const maximum = element("#constraint-maximum");
const form = element("#constraint-form");
equals.value = "  9 * 3.38  ";
equals.handlers.blur();
assert.equal(equals.value.trim(), "9 * 3.38");
assert.equal(plant, beforeExpression, "blur validates the field value but does not apply the dialog");
form.handlers.submit({ preventDefault() {} });
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 30.42));
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals"
  && constraint.value === 30.42 && constraint.expression === "9 * 3.38"));

setRateDisplayUnits({ amount: "items", period: "hour" });
ui.open(target);
assert.equal(equals.value, String(30.42 * 60));
form.handlers.submit({ preventDefault() {} });
setRateDisplayUnits({ amount: "items", period: "minute" });

ui.open(target);
assert.equal(equals.value, "9 * 3.38");
const savedExpression = plant;
equals.value = "";
minimum.value = "1 / (2 - 2)";
minimum.handlers.blur();
assert.equal(minimum.value, "1 / (2 - 2)");
assert.equal(element("#constraint-error").hidden, false);
form.handlers.submit({ preventDefault() {} });
assert.equal(plant, savedExpression);
assert.equal(element("#constraint-editor").open, true);
minimum.value = "1 + 1";
maximum.value = "3 * 2";
element("#constraint-period-unit").value = "second";
element("#constraint-period-unit").handlers.change();
assert.equal(Number(minimum.value), 2 / 60);
assert.equal(Number(maximum.value), 6 / 60);
maximum.value = ".1 * 2";
form.handlers.submit({ preventDefault() {} });
assert.equal(element("#constraint-editor").open, false);
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "at-least" && constraint.value === 2));
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "at-most" && constraint.value === 12));
ui.open(target);
assert.equal(equals.value, "");
assert.equal(minimum.value, String(2 / 60));
assert.equal(maximum.value, ".1 * 2");

setRateDisplayUnits({ amount: "items", period: "minute" });
ui.open(target);
element("#constraint-units-reset").handlers.click();
assert.equal(minimum.value, "1 + 1");
equals.value = "0.3 - 0.2";
minimum.value = "0.1";
maximum.value = "";
form.handlers.submit({ preventDefault() {} });
assert.equal(element("#constraint-editor").open, false);
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 0.1));
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "at-least" && constraint.value === 0.1));

ui.open(target);
equals.value = "0.07 * 100";
minimum.value = "";
element("#constraint-integer").checked = true;
form.handlers.submit({ preventDefault() {} });
assert.equal(element("#constraint-editor").open, false);
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals" && constraint.value === 7));
assert.ok(plant.constraints.some((constraint) => constraint.kind === "integer"));
setRateDisplayUnits({ amount: "stacks", period: "minute" });

const buckets = { amount: "items", period: "minute", fluidAmount: "buckets" } as const;
const items = { amount: "items", period: "minute" } as const;
const rateCases: { unit: string; rate: string; bounds: number[]; integer: boolean; units: RateDisplayUnits; displayMinimum?: string; displayMaximum?: string; blurred?: string }[] = [
  { unit: "B/min", rate: "1.2 - 1.1", bounds: [100], integer: true, units: buckets, blurred: "1.2 - 1.1" },
  { unit: "B/min", rate: "1.001", bounds: [1001, 1001, 1001], integer: true, units: buckets, displayMinimum: "1.001", displayMaximum: "1.001" },
  { unit: "B/s", rate: "1/3", bounds: [20000], integer: true, units: { ...buckets, period: "second" } },
  { unit: "B/min", rate: "1.01 - 1", bounds: [10], integer: true, units: buckets, blurred: "1.01 - 1" },
  { unit: "items/h", rate: "1 + 1", bounds: [2 / 60, 2 / 60], integer: false, units: { ...items, period: "hour" }, displayMinimum: "2" },
  { unit: "items/min", rate: "0.3 - 0.2", bounds: [0.1, 0.1], integer: false, units: items, displayMinimum: "0.1" },
  { unit: "items/min", rate: "0.07 * 100", bounds: [7], integer: true, units: items },
  { unit: "items/min", rate: "1 / 3 * 3 - 1", bounds: [0], integer: false, units: items, blurred: "1 / 3 * 3 - 1" },
  { unit: "items/min", rate: "1 - 1 / 3 * 3", bounds: [0, 0], integer: false, units: items, displayMaximum: "0", blurred: "1 - 1 / 3 * 3" },
];
for (const { unit, rate, bounds, integer, units, displayMinimum, displayMaximum, blurred } of rateCases) {
  for (const blur of [false, true]) {
    await test(`${rate} ${unit} saves ${blur ? "after blur" : "without blur"}`, (context) => {
      ui.close();
      plant = { ...plant, constraints: [] };
      const quantity = units.fluidAmount ? flow : target;
      const key = rateDisplayKey(quantity)!;
      const previousUnits = overrides[key];
      context.after(() => {
        if (previousUnits) overrides[key] = previousUnits;
        else delete overrides[key];
      });
      overrides[key] = units;
      ui.open(quantity);
      element("#constraint-integer").checked = integer;
      equals.value = rate;
      minimum.value = displayMinimum ?? "";
      maximum.value = displayMaximum ?? "";
      if (blur) equals.handlers.blur();
      form.handlers.submit({ preventDefault() {} });
      assert.equal(element("#constraint-editor").open, false, element("#constraint-error").textContent);
      if (blur && blurred) assert.equal(equals.value, blurred);
      assert.deepEqual(plant.constraints.flatMap((c) => c.kind === "bound" ? [c.value] : []), bounds);
    });
  }
}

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
const potion = { type: "fluid" as const, id: "create:potion", nbt: { Potion: "minecraft:night_vision" } };
const minute = { amount: "items", period: "minute" } as const;
const potionRate = { state: "derived", perMinute: 1500 } as const;
assert.equal(rateText(potionRate, potion, minute), "1,500 mB/min (6 bottles/min)");
assert.equal(rateText(potionRate, potion, { ...minute, fluidAmount: "buckets" }), "1.5 B/min (1,500 mB/min)");
assert.equal(rateText(potionRate, potion, { ...minute, period: "second" }), "25 mB/s (0.1 bottles/s)");
assert.equal(rateText({ state: "underconstrained", minimum: 500, maximum: 1000 }, potion, minute), "500–1,000 mB/min (2–4 bottles/min)");
assert.equal(rateText(undefined, potion, minute), "? mB/min");
assert.equal(rateText(potionRate, water, minute), "1,500 mB/min");
console.log("Potion rate display: bottle equivalents, bucket overrides, and bounds verified");

console.log("Constraint units: expressions, mixed overrides, default fallback, and canonical bucket bounds verified");
const paintButtons = [...paintUi.controlsFor([mixer]).matchAll(/aria-label="Advanced constraints: Input paint([^"]*)" title="([^"]*)"/g)].map((match) => `${match[1]} · ${match[2]}`);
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

const machines = (componentId: string): PlantQuantityRef => ({ kind: "machine-count", componentId });
const rpm = (componentId: string): PlantQuantityRef => ({ kind: "rpm", componentId });
const second = { ...mixer, id: "mixer-2" };
const portRate = (componentId: string, index: number): PlantQuantityRef => ({ kind: "port-rate", port: { componentId, direction: "input", resource: paintRecipe.inputs[index] } });
assert.deepEqual(sharedSelectionTargets([
  [machines(mixer.id), rpm(mixer.id), portRate(mixer.id, 0), portRate(mixer.id, 1)],
  [machines(second.id), rpm(second.id), portRate(second.id, 1)],
]), [[machines(mixer.id), machines(second.id)], [rpm(mixer.id), rpm(second.id)], [portRate(mixer.id, 1), portRate(second.id, 1)]]);

setRateDisplayUnits({ amount: "stacks", period: "second" });
plant = { ...plant, components: [...plant.components, mixer, second], constraints: [
  { id: "minimum", kind: "bound", target: machines(second.id), relation: "at-least", value: 2, expression: "1 + 1" },
  { id: "maximum", kind: "bound", target: machines(second.id), relation: "at-most", value: 4, expression: "2 * 2" },
] };
const nextId = (prefix: string) => `${prefix}-${counter++}`;
const inlineUi = createConstraintUi({
  getPlant: () => plant, setPlant: (next) => { plant = next; },
  getRecipe: (id) => id === paintRecipe.id ? paintRecipe : undefined,
  getRateDisplayOverrides: () => overrides, setRateDisplayOverride() {},
  save() {}, render() {}, setStatus() {}, nextId, dispatchGesture() {}, closeDialog() {},
});
const exactValues = () => plant.constraints.flatMap((constraint) => constraint.kind === "bound" && constraint.relation === "equals" ? [constraint.value] : []);
const saved = plant;
assert.throws(() => setPlantExactConstraints(plant, [machines(mixer.id), machines(second.id)], 5, nextId), /Equality must fit/);
assert.throws(() => setPlantExactConstraints(plant, [machines(mixer.id)], 1.5, nextId), /integer/);
assert.deepEqual(plant, saved);

function inlineForm(targets: PlantQuantityRef[], value: string, expressionFallback?: string) {
  const error = { textContent: "", hidden: true };
  const input = {
    value, defaultValue: expressionFallback, validity: { badInput: false },
    hasAttribute: () => expressionFallback !== undefined,
    removeAttribute: () => { expressionFallback = undefined; },
  };
  const form = {
    dataset: { inlineTargets: JSON.stringify(targets) }, matches: () => true, contains: () => false,
    querySelector: (selector: string) => selector === "input" ? input : error,
  };
  return { form, input, error, submit: () => element("#selection-controls").handlers.submit({ target: form, preventDefault() {} }) };
}
const flowRate: PlantQuantityRef = { kind: "connection-rate", connectionId: "flow" };
assert.doesNotMatch(paintUi.controlsFor([mixer]), /type="number"/);
assert.match(paintUi.controlsFor([mixer]), /type="text" aria-label="RPM"/);
assert.match(paintUi.controlsFor([mixer], { value: 0, relation: "exact" }), />Stress · 0 SU<\/button>/);
for (const targets of [[machines(mixer.id)], [rpm(mixer.id)], [target], [flowRate], [machines(mixer.id), machines(second.id)]]) {
  for (const value of ["1e", "-3", "abc", "1 +", "1 / 0", " "]) {
    const invalid = inlineForm(targets, value);
    const before = plant;
    invalid.submit();
    assert.equal(plant, before, `${targets[0].kind} must not commit ${value}`);
    assert.equal(invalid.error.hidden, false);
    assert.match(invalid.error.textContent, /valid number|non-negative|Enter a value to apply/);
  }
}
const bulkMachines = inlineForm([machines(mixer.id), machines(second.id)], " 1 + 2 ");
bulkMachines.submit();
assert.equal(bulkMachines.error.hidden, true);
assert.deepEqual(exactValues(), [3, 3]);
assert.equal(plant.constraints.filter(({ kind }) => kind === "integer").length, 2);
assert.ok(plant.constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "at-most" && constraint.value === 4));
assert.deepEqual(plant.constraints.flatMap((constraint) => constraint.kind === "bound" && constraint.relation !== "equals" ? [constraint.expression] : []), ["1 + 1", "2 * 2"]);
assert.match(inlineUi.controlsFor([mixer, second]), /aria-label="Machines" value="1 \+ 2"/);
inlineForm([machines(mixer.id)], "6 / 2").submit();
assert.match(inlineUi.controlsFor([mixer, second]), /aria-label="Machines" value="3"/);
assert.match(inlineUi.controlsFor([mixer, second]), /aria-label="Machines" value="3"[^>]* data-expression-fallback/);
const beforeBulkFallback = plant;
inlineForm([machines(mixer.id), machines(second.id)], "3", "3").submit();
assert.equal(plant, beforeBulkFallback);
const invalidBulk = inlineForm([machines(mixer.id), machines(second.id)], "6");
const beforeInvalid = plant;
invalidBulk.submit();
assert.equal(plant, beforeInvalid);
assert.equal(invalidBulk.error.hidden, false);

const trailingDecimal = inlineForm([machines(mixer.id)], "3.");
trailingDecimal.submit();
assert.equal(trailingDecimal.error.hidden, true);

const inlineRate = inlineForm([target], "2");
inlineRate.submit();
assert.equal(inlineRate.error.hidden, true);
assert.deepEqual(exactValues(), [3, 3, 7680]);
const inlineRpm = inlineForm([rpm(mixer.id), rpm(second.id)], "");
inlineForm([rpm(mixer.id), rpm(second.id)], "2 * 32").submit();
assert.match(inlineUi.controlsFor([mixer, second]), /aria-label="RPM" value="2 \* 32"/);
const preset = { dataset: { rpmPreset: String(RPM_PRESETS[2]) }, closest: () => inlineRpm.form };
element("#selection-controls").handlers.click({ target: { closest: () => preset } });
assert.equal(inlineRpm.error.hidden, true);
assert.deepEqual(exactValues(), [3, 3, 7680, 64, 64]);
assert.match(inlineUi.controlsFor([mixer, second]), /aria-label="RPM" value="64"/);
const fractionalRate = inlineForm([target], "0.5");
fractionalRate.submit();
assert.equal(fractionalRate.error.hidden, true);
assert.deepEqual(exactValues(), [3, 3, 64, 64, 1920]);

overrides[rateDisplayKey(target)!] = { amount: "items", period: "minute" };
assert.match(inlineUi.controlsFor([plant.components[0]]), /aria-label="Supply rate \(items\/min\)" value="1920"/);
inlineForm([target], "30").submit();
assert.deepEqual(exactValues(), [3, 3, 64, 64, 30]);
inlineForm([target], "9 * 3.38").submit();
assert.deepEqual(exactValues(), [3, 3, 64, 64, 30.42]);
assert.match(inlineUi.controlsFor([plant.components[0]]), /aria-label="Supply rate \(items\/min\)" value="9 \* 3\.38"/);
overrides[rateDisplayKey(target)!] = { amount: "items", period: "hour" };
assert.match(inlineUi.controlsFor([plant.components[0]]), /aria-label="Supply rate \(items\/h\)" value="1825\.2"/);
assert.match(inlineUi.controlsFor([plant.components[0]]), /value="1825\.2"[^>]* data-expression-fallback/);
const rateFallback = inlineForm([target], "1825.2", "1825.2");
const beforeRateFallback = plant;
rateFallback.submit();
assert.equal(plant, beforeRateFallback);
overrides[rateDisplayKey(target)!] = { amount: "items", period: "minute" };
assert.match(inlineUi.controlsFor([plant.components[0]]), /value="9 \* 3\.38"/);
overrides[rateDisplayKey(target)!] = { amount: "items", period: "hour" };
element("#selection-controls").handlers.input({ target: rateFallback.input });
rateFallback.submit();
overrides[rateDisplayKey(target)!] = { amount: "items", period: "minute" };
assert.match(inlineUi.controlsFor([plant.components[0]]), /value="30\.42"/);

const waterConnection = plant.connections.find(({ from }) => from.resource.type === "fluid")!;
const waterRate: PlantQuantityRef = { kind: "connection-rate", connectionId: waterConnection.id };
overrides[rateDisplayKey(waterRate)!] = { amount: "items", period: "minute", fluidAmount: "buckets" };
assert.match(inlineUi.flowControls([waterConnection]), /aria-label="Flow rate \(B\/min\)"/);
inlineForm([waterRate], "2.5").submit();
assert.equal(exactValues().at(-1), 2500);

const otherConnection = { ...waterConnection, id: "other-water" };
plant = { ...plant, connections: [...plant.connections, otherConnection] };
assert.match(inlineUi.flowControls([waterConnection, otherConnection]), /aria-label="Flow rate \(mB\/s\)"/);
inlineForm([waterRate, { kind: "connection-rate", connectionId: otherConnection.id }], "5").submit();
assert.deepEqual(exactValues().slice(-2), [300, 300]);
assert.match(inlineUi.flowControls([waterConnection]), /aria-label="Flow rate \(B\/min\)" value="0.3"/);

const stacksPerSecond = { amount: "stacks" as const, period: "second" as const };
assert.equal(formatNumber(0), "0");
assert.equal(formatNumber(-0), "0");
assert.equal(formatNumber(0.5), "0.5");
assert.equal(formatNumber(0.01), "0.01");
assert.equal(formatNumber(0.005), "0.005");
assert.equal(rateText({ state: "derived", perMinute: 0 }, resource, stacksPerSecond), "0 stacks/s");
assert.equal(rateText({ state: "constrained", perMinute: 0.5 }, resource, stacksPerSecond), "0.00013 stacks/s");
assert.equal(rateText({ state: "underconstrained", minimum: 0.5 }, resource, stacksPerSecond), "≥ 0.00013 stacks/s");
assert.equal(rateText({ state: "underconstrained", minimum: 0, maximum: 0.5 }, resource, stacksPerSecond), "≤ 0.00013 stacks/s");
assert.notEqual(rateText({ state: "constrained", perMinute: 1e-6 }, resource, stacksPerSecond), "0 stacks/s");
const tinyFlow = { id: "tiny-item-flow", from: { componentId: "source", direction: "output" as const, resource }, to: { componentId: "sink", direction: "input" as const, resource } };
const tinyTarget: PlantQuantityRef = { kind: "connection-rate", connectionId: tinyFlow.id };
plant = {
  ...plant,
  connections: [...plant.connections, tinyFlow],
  constraints: [...plant.constraints, { id: "tiny-bound", target: tinyTarget, kind: "bound", relation: "equals", value: 0.5 }],
};
overrides[rateDisplayKey(tinyTarget)!] = stacksPerSecond;
assert.match(inlineUi.flowControls([tinyFlow]), /title="= 0\.00013 stacks\/s"/);
