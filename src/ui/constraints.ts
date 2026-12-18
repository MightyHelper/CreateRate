import { constraintTargetsFor, constraintUnit, displayToPerMinuteRate, isDiscretePlantQuantity, normalizeRateDisplayUnits, perMinuteToDisplayRate, rateDisplayUnit, ratePeriods, replacePlantConstraints, samePlantQuantity, savePlantConstraintSet } from "../core/index.ts";
import type { RateDisplayUnits } from "../core/index.ts";
import type { RateDisplayOverrides } from "../core/rate-units.ts";
import type { Plant, PlantComponent, PlantQuantityRef, Resource } from "../plant.ts";
import type { Recipe } from "../recipes.ts";
import { evaluateNumericExpression } from "./numeric-expression.ts";
import { getRateDisplayUnits, rateDisplayKey, rateUnitsFor, setRateDisplayUnits } from "./rate-display.ts";

type Dependencies = {
  getPlant: () => Plant;
  setPlant: (plant: Plant) => void;
  getRecipe: (id: string) => Recipe | undefined;
  getRateDisplayOverrides: () => RateDisplayOverrides;
  setRateDisplayOverride: (key: string, units?: RateDisplayUnits) => void;
  save: () => void;
  render: () => void;
  setStatus: (message: string) => void;
  nextId: (prefix: string) => string;
  dispatchGesture: (target: PlantQuantityRef) => void;
  closeDialog: () => void;
};

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const boundInputs = ["#constraint-equals", "#constraint-minimum", "#constraint-maximum"];

export function createConstraintUi(dependencies: Dependencies) {
  let editingTarget: PlantQuantityRef | undefined;
  let editingResource: Resource | undefined;
  let cleared = false;
  const amountSelect = $("#constraint-amount-unit");
  const periodSelect = $("#constraint-period-unit");
  const makeDefault = $<HTMLButtonElement>("#constraint-units-default");
  const useDefault = $<HTMLButtonElement>("#constraint-units-reset");
  periodSelect.innerHTML = ratePeriods().map(({ id, label }) => `<option value="${id}">${esc(label)}</option>`).join("");

  $("#selection-controls").addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-constraint-target]");
    if (!button) return;
    try { dependencies.dispatchGesture(JSON.parse(button.dataset.constraintTarget!) as PlantQuantityRef); }
    catch { dependencies.setStatus("Could not open constraint editor"); }
  });
  $("#constraint-clear").addEventListener("click", clear);
  $("#constraint-close").addEventListener("click", dependencies.closeDialog);
  $("#constraint-form").addEventListener("submit", (event) => { event.preventDefault(); save(); });
  $("#constraint-form").addEventListener("input", (event) => {
    if (!(event.target as HTMLElement).matches("input")) return;
    cleared = false;
    $("#constraint-error").hidden = true;
  });
  for (const selector of boundInputs) {
    const input = $<HTMLInputElement>(selector);
    input.addEventListener("blur", () => {
      if (!editingTarget) return;
      try {
        const round = !editingResource || displayToPerMinuteRate(1, editingResource, unitsFor(editingTarget)) === 1;
        const value = readNumberExpression(input, { round });
        input.value = value === undefined ? "" : String(value);
      } catch (error) { showError(error); }
    });
  }
  amountSelect.addEventListener("change", selectRateUnits);
  periodSelect.addEventListener("change", selectRateUnits);
  makeDefault.addEventListener("click", () => {
    if (!editingTarget || !editingResource) return;
    const global = getRateDisplayUnits();
    const units = unitsFor(editingTarget);
    setRateDisplayUnits(editingResource.type === "fluid"
      ? { ...global, period: units.period, fluidAmount: units.fluidAmount }
      : { ...global, period: units.period, amount: units.amount });
    applyRateUnits();
  });
  useDefault.addEventListener("click", () => changeRateUnits(getRateDisplayUnits()));

  return { controlsFor, controlFor: constraintControl, open, close, save, clear };

  function close() { editingTarget = undefined; $("#constraint-editor").close(); }

  function controlsFor(component: PlantComponent): string {
    return constraintTargetsFor(component, component.kind === "process" ? dependencies.getRecipe(component.recipeId) : undefined)
      .map((target) => constraintControl(target, controlLabel(component, target)))
      .join("");
  }

  function unitsFor(target: PlantQuantityRef) {
    return rateUnitsFor(target, dependencies.getRateDisplayOverrides());
  }

  function constraintControl(target: PlantQuantityRef, label: string): string {
    const constrained = dependencies.getPlant().constraints.some((constraint) => samePlantQuantity(constraint.target, target));
    return `<button type="button" class="constraint-button ${constrained ? "constrained" : "unset"}" data-constraint-target="${esc(JSON.stringify(target))}">${esc(label)} · ${esc(constraintSummary(target))}</button>`;
  }

  function constraintSummary(target: PlantQuantityRef): string {
    const plant = dependencies.getPlant();
    const constraints = plant.constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
    const resource = targetResource(target, plant);
    const units = unitsFor(target);
    const unit = resource ? rateDisplayUnit(resource, units) : constraintUnit(target, plant);
    const parts = constraints.flatMap((constraint) => {
      if (constraint.kind === "integer") return ["integer"];
      if (constraint.kind === "power-of-two") return ["2ⁿ"];
      const symbol = constraint.relation === "equals" ? "=" : constraint.relation === "at-least" ? "≥" : "≤";
      const value = resource ? perMinuteToDisplayRate(constraint.value, resource, units) : constraint.value;
      return [`${symbol} ${formatValue(value)} ${unit}`];
    });
    if (!constraints.some(({ kind }) => kind === "bound")) parts.unshift(`? ${unit}`);
    if (isDiscretePlantQuantity(target) && !constraints.some(({ kind }) => kind === "integer")) parts.push("integer");
    return parts.join(", ") || `? ${unit}`;
  }

  function open(target: PlantQuantityRef) {
    cleared = false;
    editingTarget = target;
    editingResource = targetResource(target, dependencies.getPlant());
    const current = dependencies.getPlant().constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
    const valueFor = (relation: "equals" | "at-least" | "at-most") => current.find((constraint) => constraint.kind === "bound" && constraint.relation === relation)?.value;
    const units = unitsFor(target);
    amountSelect.innerHTML = editingResource?.type === "fluid"
      ? '<option value="mB">mB</option><option value="buckets">Buckets (B)</option>'
      : '<option value="items">items</option><option value="stacks">stacks</option>';
    $("#constraint-rate-units").hidden = !editingResource;
    updateRateUnitControls(units);
    setNumberInput("#constraint-equals", valueFor("equals"), editingResource, units);
    setNumberInput("#constraint-minimum", valueFor("at-least"), editingResource, units);
    setNumberInput("#constraint-maximum", valueFor("at-most"), editingResource, units);
    const integer = current.some(({ kind }) => kind === "integer") || isDiscretePlantQuantity(target);
    $("#constraint-integer").checked = integer;
    $("#constraint-integer").disabled = isDiscretePlantQuantity(target);
    $("#constraint-power-two").checked = current.some(({ kind }) => kind === "power-of-two");
    const unit = constraintUnit(target, dependencies.getPlant());
    const displayUnit = editingResource ? rateDisplayUnit(editingResource, units) : unit;
    for (const selector of ["#constraint-unit-equals", "#constraint-unit-minimum", "#constraint-unit-maximum"]) $(selector).textContent = displayUnit;
    $("#constraint-title").textContent = constraintTitle(target);
    $("#constraint-error").hidden = true;
    $("#constraint-clear").disabled = current.length === 0;
    $("#constraint-editor").showModal();
    $("#constraint-equals").focus();
  }

  function save() {
    if (!editingTarget) return;
    try {
      const units = unitsFor(editingTarget);
      const exact = readNumberInput("#constraint-equals", editingResource, units);
      const minimum = readNumberInput("#constraint-minimum", editingResource, units);
      const maximum = readNumberInput("#constraint-maximum", editingResource, units);
      dependencies.setPlant(cleared ? replacePlantConstraints(dependencies.getPlant(), editingTarget, []) : savePlantConstraintSet(dependencies.getPlant(), editingTarget, {
        exact, minimum, maximum, integer: $("#constraint-integer").checked, powerOfTwo: $("#constraint-power-two").checked,
      }, dependencies.nextId));
      $("#constraint-editor").close();
      dependencies.save(); dependencies.render(); dependencies.setStatus(cleared ? "Constraints cleared" : "Constraints saved"); editingTarget = undefined;
    } catch (error) { showError(error); }
  }

  function clear() {
    if (!editingTarget) return;
    cleared = true;
    for (const selector of boundInputs) $(selector).value = "";
    $("#constraint-integer").checked = isDiscretePlantQuantity(editingTarget);
    $("#constraint-power-two").checked = false;
    $("#constraint-error").hidden = true;
  }

  function selectRateUnits() {
    if (!editingTarget || !editingResource) return;
    const current = unitsFor(editingTarget);
    changeRateUnits(normalizeRateDisplayUnits(editingResource.type === "fluid"
      ? { ...current, fluidAmount: amountSelect.value, period: periodSelect.value }
      : { ...current, amount: amountSelect.value, period: periodSelect.value }), true);
  }

  function updateRateUnitControls(units: RateDisplayUnits) {
    amountSelect.value = editingResource?.type === "fluid" ? units.fluidAmount ?? "mB" : units.amount;
    periodSelect.value = units.period;
    const key = editingTarget && rateDisplayKey(editingTarget);
    makeDefault.disabled = useDefault.disabled = !key || !dependencies.getRateDisplayOverrides()[key];
  }

  function changeRateUnits(next: RateDisplayUnits, override = false) {
    if (!editingTarget || !editingResource) return;
    const previous = unitsFor(editingTarget);
    try {
      const values = boundInputs.map((selector) => readNumberInput(selector, editingResource, previous));
      boundInputs.forEach((selector, index) => setNumberInput(selector, values[index], editingResource, next));
    } catch (error) {
      updateRateUnitControls(previous);
      showError(error);
      return;
    }
    $("#constraint-error").hidden = true;
    applyRateUnits(override ? next : undefined);
  }

  function applyRateUnits(override?: RateDisplayUnits) {
    if (!editingTarget || !editingResource) return;
    const key = rateDisplayKey(editingTarget);
    if (!key) return;
    dependencies.setRateDisplayOverride(key, override);
    const units = unitsFor(editingTarget);
    updateRateUnitControls(units);
    const unit = rateDisplayUnit(editingResource, units);
    for (const selector of ["#constraint-unit-equals", "#constraint-unit-minimum", "#constraint-unit-maximum"]) $(selector).textContent = unit;
    dependencies.render();
  }

  function showError(error: unknown) {
    $("#constraint-error").textContent = error instanceof Error ? error.message : "Invalid constraint";
    $("#constraint-error").hidden = false;
  }
}

function targetResource(target: PlantQuantityRef, plant: Plant): Resource | undefined {
  if (target.kind === "port-rate") return target.port.resource;
  if (target.kind !== "connection-rate") return undefined;
  return plant.connections.find(({ id }) => id === target.connectionId)?.from.resource;
}

function constraintTitle(target: PlantQuantityRef): string {
  if (target.kind === "rpm") return "Set RPM constraint";
  if (target.kind === "machine-count") return "Set machine-count constraint";
  if (target.kind === "stack-size") return "Set stack-size constraint";
  if (target.kind === "stress") return "Set stress-usage constraint";
  if (target.kind === "connection-rate") return "Set flow-rate constraint";
  return `Set ${target.port.direction} rate constraint · ${resourceLabel(target.port.resource)}`;
}

function setNumberInput(selector: string, value: number | undefined, resource: Resource | undefined, units: RateDisplayUnits) { $(selector).value = value === undefined ? "" : String(resource ? perMinuteToDisplayRate(value, resource, units) : value); }
function readNumberInput(selector: string, resource: Resource | undefined, units: RateDisplayUnits): number | undefined {
  const convert = resource ? (value: number) => displayToPerMinuteRate(value, resource, units) : undefined;
  return readNumberExpression($<HTMLInputElement>(selector), { convert });
}
function readNumberExpression(input: HTMLInputElement, options: Parameters<typeof evaluateNumericExpression>[1]): number | undefined {
  if (input.validity.badInput) throw new Error("Enter a valid number");
  const raw = input.value.trim();
  if (!raw) return undefined;
  const value = evaluateNumericExpression(raw, options);
  if (value < 0) throw new Error("Values must be finite and non-negative");
  return value;
}
function formatValue(value: number): string { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value); }
function resourceLabel(resource: Resource): string {
  const name = resource.id.split(":").at(-1)!.replaceAll("_", " ");
  return resource.nbt ? `${name} ${JSON.stringify(resource.nbt)}` : name;
}

function controlLabel(component: PlantComponent, target: PlantQuantityRef): string {
  if (target.kind === "rpm") return "RPM";
  if (target.kind === "machine-count") return "Machines";
  if (target.kind === "stack-size") return "Input stack";
  if (target.kind === "stress") return "Stress";
  if (target.kind !== "port-rate") return "Flow rate";
  if (component.kind === "pool") return `Pool ${target.port.direction}`;
  if (component.kind !== "process") return `${component.kind === "supply" ? "Supply" : "Demand"} rate`;
  return `${target.port.direction === "input" ? "Input" : "Output"} ${resourceLabel(target.port.resource)}`;
}
function esc(value: string): string { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!); }
