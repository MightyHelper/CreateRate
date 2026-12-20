import { constraintTargetsFor, constraintUnit, displayToPerMinuteRate, isDiscretePlantQuantity, normalizeRateDisplayUnits, perMinuteToDisplayRate, rateDisplayUnit, ratePeriods, replacePlantConstraints, resourceKey, samePlantQuantity, savePlantConstraintSet, setPlantExactConstraints } from "../core/index.ts";
import type { RateDisplayUnits } from "../core/index.ts";
import type { RateDisplayOverrides } from "../core/rate-units.ts";
import { isGeneratedOperatingConstraint } from "../core/recipe-defaults.ts";
import type { Plant, PlantComponent, PlantConnection, PlantConstraint, PlantQuantityRef, Resource } from "../plant.ts";
import type { Recipe } from "../recipes.ts";
import { minimumOperatingRpm, validateOperatingConditions } from "../timing.ts";
import { evaluateNumericExpression } from "./numeric-expression.ts";
import { formatNumber, getRateDisplayUnits, rateDisplayKey, rateUnitsFor, setRateDisplayUnits } from "./rate-display.ts";
import { quantityText } from "./quantity-display.ts";
import type { DisplayQuantity } from "./quantity-display.ts";
import { resourceDisplayName } from "./resource-name.ts";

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
const boundRelations = ["equals", "at-least", "at-most"] as const;
type Bound = Extract<PlantConstraint, { kind: "bound" }>;
export const RPM_PRESETS = [16, 32, 64, 128, 256] as const;

function bulkTargetKey(target: PlantQuantityRef): string | undefined {
  if (target.kind === "rpm" || target.kind === "machine-count") return target.kind;
  if (target.kind === "port-rate") return `port-rate:${target.port.direction}:${resourceKey(target.port.resource)}`;
}

export function sharedSelectionTargets(groups: PlantQuantityRef[][]): PlantQuantityRef[][] {
  const [first, ...rest] = groups;
  return (first ?? []).flatMap((target) => {
    const key = bulkTargetKey(target);
    if (!key) return [];
    const matches = rest.flatMap((group) => group.find((candidate) => bulkTargetKey(candidate) === key) ?? []);
    return matches.length === rest.length ? [[target, ...matches]] : [];
  });
}

export function createConstraintUi(dependencies: Dependencies) {
  let editingTarget: PlantQuantityRef | undefined;
  let editingResource: Resource | undefined;
  let cleared = false;
  const displayedBounds = new Map<string, { text: string; value?: number; expression?: string }>();
  const amountSelect = $("#constraint-amount-unit");
  const periodSelect = $("#constraint-period-unit");
  const makeDefault = $<HTMLButtonElement>("#constraint-units-default");
  const useDefault = $<HTMLButtonElement>("#constraint-units-reset");
  periodSelect.innerHTML = ratePeriods().map(({ id, label }) => `<option value="${id}">${esc(label)}</option>`).join("");

  $("#selection-controls").addEventListener("click", (event) => {
    const element = event.target as Element;
    const preset = element.closest<HTMLButtonElement>("[data-rpm-preset]");
    const form = preset?.closest<HTMLFormElement>("form");
    if (preset && form) { applyInline(form, Number(preset.dataset.rpmPreset), undefined, true); return; }
    const button = element.closest<HTMLButtonElement>("[data-constraint-target]");
    if (!button) return;
    try { dependencies.dispatchGesture(JSON.parse(button.dataset.constraintTarget!) as PlantQuantityRef); }
    catch { dependencies.setStatus("Could not open constraint editor"); }
  });
  $("#selection-controls").addEventListener("input", (event) => {
    (event.target as HTMLElement).removeAttribute("data-expression-fallback");
  });
  $("#selection-controls").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.matches("[data-inline-targets]")) return;
    const input = form.querySelector<HTMLInputElement>("input")!;
    try {
      const value = readDisplayValue(input);
      if (value === undefined) throw new Error("Enter a value to apply");
      if (input.hasAttribute("data-expression-fallback") && input.value === input.defaultValue) return;
      applyInline(form, value, inputExpression(input.value));
    } catch (error) { inlineError(form, error); }
  });
  $("#constraint-clear").addEventListener("click", clear);
  $("#constraint-close").addEventListener("click", dependencies.closeDialog);
  $("#constraint-form").addEventListener("submit", (event) => { event.preventDefault(); save(); });
  $("#constraint-form").addEventListener("input", (event) => {
    const input = event.target as HTMLElement;
    if (!input.matches("input")) return;
    displayedBounds.delete(`#${input.id}`);
    cleared = false;
    $("#constraint-error").hidden = true;
  });
  for (const selector of boundInputs) {
    const input = $<HTMLInputElement>(selector);
    input.addEventListener("blur", () => {
      if (!editingTarget) return;
      try {
        const value = readDisplayValue(input);
        if (!inputExpression(input.value)) input.value = value === undefined ? "" : String(value);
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

  return { controlsFor, flowControls, open, close, save, clear };

  function close() { editingTarget = undefined; $("#constraint-editor").close(); }

  function controlsFor(components: PlantComponent[], stress?: DisplayQuantity): string {
    if (!components.length) return "";
    const groups = components.map((component) => constraintTargetsFor(component, component.kind === "process" ? dependencies.getRecipe(component.recipeId) : undefined));
    const bulk = components.length > 1;
    const fields = bulk ? sharedSelectionTargets(groups) : groups[0].map((target) => [target]);
    if (!fields.length) return '<p class="selection-note">These nodes have no shared editable quantities.</p>';
    const ordered = [...fields.filter(([target]) => !isAdvancedOnly(target)), ...fields.filter(([target]) => isAdvancedOnly(target))];
    return (bulk ? '<p class="selection-note">Edits apply to all selected nodes.</p>' : "") + ordered.map((targets) => {
      const [target] = targets;
      const label = bulk && target.kind === "port-rate" ? `${target.port.direction === "input" ? "Input" : "Output"} ${resourceLabel(target.port.resource)}`
        : controlLabel(components[0], target);
      return isAdvancedOnly(target)
        ? constraintControl(target, label, target.kind === "stress" ? stress : undefined)
        : inlineControl(targets, label);
    }).join("");
  }

  function flowControls(flows: PlantConnection[]) {
    if (!flows.every(({ from }) => from.resource.type === flows[0].from.resource.type)) {
      return '<p class="selection-note">Item and fluid flow rates use different units. Select one type to edit rates together.</p>';
    }
    return (flows.length > 1 ? '<p class="selection-note">Edits apply to all selected flows.</p>' : "")
      + inlineControl(flows.map(({ id }) => ({ kind: "connection-rate", connectionId: id })), "Flow rate");
  }

  function inlineControl(targets: PlantQuantityRef[], label: string): string {
    const [target] = targets;
    const plant = dependencies.getPlant();
    const resource = targetResource(target, plant);
    const units = resource ? inlineRateUnits(targets, resource) : undefined;
    const unit = resource && units ? rateDisplayUnit(resource, units) : constraintUnit(target, plant);
    const bounds = targets.map((ref) => findBound(plant, ref, "equals"));
    const [first] = bounds;
    const mixed = bounds.some((bound) => bound?.value !== first?.value);
    const exact = mixed ? undefined : first?.value;
    const expression = bounds.every((bound) => bound?.expression === first?.expression) ? first?.expression : undefined;
    const data = esc(JSON.stringify(targets));
    const applyLabel = targets.length > 1 ? "Apply to all" : "Set";
    const advanced = targets.length === 1 ? `<button type="button" class="selection-advanced" data-constraint-target="${esc(JSON.stringify(target))}" aria-label="Advanced constraints: ${esc(label)}" title="${esc(constraintSummary(target))}">⋯</button>` : "";
    const rpmRecipes = target.kind === "rpm" ? recipesForRpmTargets(plant, targets) : [];
    const minimumRpm = Math.max(0, ...rpmRecipes.map(minimumOperatingRpm));
    const presets = target.kind === "rpm" ? `<div class="selection-presets" role="group" aria-label="RPM gear-ratio presets">
      ${RPM_PRESETS.map((rpm) => `<button type="button" data-rpm-preset="${rpm}" aria-pressed="${rpm === exact}" aria-label="Set ${rpm} RPM${targets.length > 1 ? " for all selected nodes" : ""}"${rpm < minimumRpm ? ` disabled title="Requires at least ${minimumRpm} RPM"` : ""}>${rpm}</button>`).join("")}</div>` : "";
    const displayValue = exact !== undefined && resource && units ? perMinuteToDisplayRate(exact, resource, units) : exact;
    const text = displayInputValue(displayValue, expression);
    const fallback = displayValue !== undefined && text === String(displayValue) && bounds.some((bound) => bound?.expression);
    return `<form class="selection-field" data-inline-targets="${data}" novalidate>
      <label><span>${esc(label)}${resource ? `<small>${esc(unit)}</small>` : ""}</span><input type="text" aria-label="${esc(label)}${resource ? ` (${esc(unit)})` : ""}" value="${esc(text)}" placeholder="${mixed ? "Mixed" : "Not set"}"${fallback ? " data-expression-fallback" : ""}></label>
      <button type="submit">${applyLabel}</button>${advanced}
      ${presets}<p class="constraint-error" role="alert" hidden></p>
    </form>`;
  }

  function applyInline(form: HTMLFormElement, value: number, expression?: string, fromPreset = false) {
    try {
      const targets = JSON.parse(form.dataset.inlineTargets!) as PlantQuantityRef[];
      const plant = dependencies.getPlant();
      const resource = targetResource(targets[0], plant);
      const exact = resource ? displayToPerMinuteRate(value, resource, inlineRateUnits(targets, resource)) : value;
      const matchesGeneratedDefault = fromPreset && targets.every((target) => {
        const bound = findBound(plant, target, "equals");
        return bound?.value === exact && isGeneratedOperatingConstraint(bound);
      });
      const focused = form.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
      const selector = focused?.dataset.rpmPreset ? `[data-rpm-preset="${focused.dataset.rpmPreset}"]`
        : focused?.matches("button") ? "button[type=submit]" : "input";
      if (!matchesGeneratedDefault) {
        for (const recipe of recipesForRpmTargets(plant, targets)) validateOperatingConditions(recipe, exact);
        dependencies.setPlant(setPlantExactConstraints(plant, targets, exact, dependencies.nextId, expression));
        dependencies.save();
      }
      dependencies.render();
      if (focused) {
        const replacement = $(`[data-inline-targets="${CSS.escape(form.dataset.inlineTargets!)}"]`);
        replacement?.querySelector<HTMLElement>(selector)?.focus();
      }
    } catch (error) { inlineError(form, error); }
  }

  function recipesForRpmTargets(plant: Plant, targets: PlantQuantityRef[]): Recipe[] {
    return targets.flatMap((target) => {
      if (target.kind !== "rpm") return [];
      const process = plant.components.find(({ id }) => id === target.componentId);
      return process?.kind === "process" ? dependencies.getRecipe(process.recipeId) ?? [] : [];
    });
  }

  function inlineError(form: HTMLFormElement, error: unknown) {
    const message = form.querySelector<HTMLElement>(".constraint-error")!;
    message.textContent = error instanceof Error ? error.message : "Invalid constraint";
    message.hidden = false;
  }

  function unitsFor(target: PlantQuantityRef) {
    return rateUnitsFor(target, dependencies.getRateDisplayOverrides());
  }

  function inlineRateUnits([first, ...rest]: PlantQuantityRef[], resource: Resource) {
    const units = unitsFor(first);
    const label = rateDisplayUnit(resource, units);
    return rest.every((target) => rateDisplayUnit(resource, unitsFor(target)) === label) ? units : getRateDisplayUnits();
  }

  function constraintControl(target: PlantQuantityRef, label: string, measured?: DisplayQuantity): string {
    const constrained = dependencies.getPlant().constraints.some((constraint) => samePlantQuantity(constraint.target, target));
    const summary = !constrained && measured ? `${quantityText(measured)} ${constraintUnit(target, dependencies.getPlant())}` : constraintSummary(target);
    return `<button type="button" class="constraint-button ${constrained ? "constrained" : "unset"}" data-constraint-target="${esc(JSON.stringify(target))}">${esc(label)} · ${esc(summary)}</button>`;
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
      return [`${symbol} ${formatNumber(value)} ${unit}`];
    });
    if (!constraints.some(({ kind }) => kind === "bound")) parts.unshift(`? ${unit}`);
    if (isDiscretePlantQuantity(target) && !constraints.some(({ kind }) => kind === "integer")) parts.push("integer");
    return parts.join(", ") || `? ${unit}`;
  }

  function open(target: PlantQuantityRef) {
    cleared = false;
    editingTarget = target;
    displayedBounds.clear();
    const plant = dependencies.getPlant();
    editingResource = targetResource(target, plant);
    const current = plant.constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
    const units = unitsFor(target);
    amountSelect.innerHTML = editingResource?.type === "fluid"
      ? '<option value="mB">mB</option><option value="buckets">Buckets (B)</option>'
      : '<option value="items">items</option><option value="stacks">stacks</option>';
    $("#constraint-rate-units").hidden = !editingResource;
    updateRateUnitControls(units);
    for (const [index, relation] of boundRelations.entries()) {
      const bound = findBound(plant, target, relation);
      writeBoundInput(boundInputs[index], units, bound?.value, bound?.expression);
    }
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
      const plant = dependencies.getPlant();
      const [exact, minimum, maximum] = boundInputs.map((selector) => readBoundInput(selector, units));
      dependencies.setPlant(cleared ? replacePlantConstraints(plant, editingTarget, []) : savePlantConstraintSet(plant, editingTarget, {
        exact: exact.value, minimum: minimum.value, maximum: maximum.value,
        exactExpression: exact.expression, minimumExpression: minimum.expression, maximumExpression: maximum.expression,
        integer: $("#constraint-integer").checked, powerOfTwo: $("#constraint-power-two").checked,
      }, dependencies.nextId));
      $("#constraint-editor").close();
      dependencies.save(); dependencies.render(); dependencies.setStatus(cleared ? "Constraints cleared" : "Constraints saved"); editingTarget = undefined;
    } catch (error) { showError(error); }
  }

  function clear() {
    if (!editingTarget) return;
    cleared = true;
    displayedBounds.clear();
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
      const values = boundInputs.map((selector) => readBoundInput(selector, previous));
      boundInputs.forEach((selector, index) => writeBoundInput(selector, next, values[index].value, values[index].expression));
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

  function writeBoundInput(selector: string, units: RateDisplayUnits, value?: number, expression?: string) {
    const display = value !== undefined && editingResource ? perMinuteToDisplayRate(value, editingResource, units) : value;
    const text = displayInputValue(display, expression);
    $(selector).value = text;
    displayedBounds.set(selector, { text, value, expression });
  }

  function readBoundInput(selector: string, units: RateDisplayUnits) {
    const input = $<HTMLInputElement>(selector);
    const display = readDisplayValue(input);
    const previous = displayedBounds.get(selector);
    if (previous?.text === input.value.trim()) return previous;
    const value = display === undefined || !editingResource ? display : displayToPerMinuteRate(display, editingResource, units);
    if (value !== undefined && !Number.isFinite(value)) throw new Error("Values must be finite and non-negative");
    return { value, expression: inputExpression(input.value) };
  }

  function showError(error: unknown) {
    $("#constraint-error").textContent = error instanceof Error ? error.message : "Invalid constraint";
    $("#constraint-error").hidden = false;
  }
}

function isAdvancedOnly(target: PlantQuantityRef): boolean {
  return target.kind === "stress" || target.kind === "stack-size";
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

function findBound(plant: Plant, target: PlantQuantityRef, relation: Bound["relation"]): Bound | undefined {
  return plant.constraints.find((constraint): constraint is Bound => constraint.kind === "bound" && constraint.relation === relation && samePlantQuantity(constraint.target, target));
}

function inputExpression(value: string): string | undefined {
  const raw = value.trim();
  return raw && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) ? raw : undefined;
}

function displayInputValue(value: number | undefined, expression?: string): string {
  if (value === undefined) return "";
  if (typeof expression === "string" && expression) {
    try {
      const evaluated = evaluateNumericExpression(expression);
      if (evaluated >= 0 && Math.abs(evaluated - value) <= 1e-9 * Math.abs(value) && Number.isFinite(value)) return expression;
    } catch {}
  }
  return String(value);
}

function readDisplayValue(input: HTMLInputElement): number | undefined {
  if (input.validity.badInput) throw new Error("Enter a valid number");
  const raw = input.value.trim();
  if (!raw) return undefined;
  const value = evaluateNumericExpression(raw);
  if (value < 0) throw new Error("Values must be finite and non-negative");
  return value;
}
function resourceLabel(resource: Resource): string {
  return resourceDisplayName(resource, resource.id.split(":").at(-1)!.replaceAll("_", " "));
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
