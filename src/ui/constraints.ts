import { constraintTargetsFor, constraintUnit, displayToPerMinuteRate, isDiscretePlantQuantity, normalizeRateDisplayUnits, perMinuteToDisplayRate, rateDisplayUnit, ratePeriods, replacePlantConstraints, resourceKey, samePlantQuantity, savePlantConstraintSet, setPlantExactConstraints } from "../core/index.ts";
import type { Plant, PlantComponent, PlantConnection, PlantQuantityRef, Resource } from "../plant.ts";
import type { Recipe } from "../recipes.ts";
import { minimumOperatingRpm, validateOperatingConditions } from "../timing.ts";
import { evaluateNumericExpression } from "./numeric-expression.ts";
import { getRateDisplayUnits, setRateDisplayUnits } from "./rate-display.ts";

type Dependencies = {
  getPlant: () => Plant;
  setPlant: (plant: Plant) => void;
  getRecipe: (id: string) => Recipe | undefined;
  save: () => void;
  render: () => void;
  setStatus: (message: string) => void;
  nextId: (prefix: string) => string;
  dispatchGesture: (target: PlantQuantityRef) => void;
  closeDialog: () => void;
};

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const boundInputs = ["#constraint-equals", "#constraint-minimum", "#constraint-maximum"];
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
  const amountSelect = $("#constraint-amount-unit");
  const periodSelect = $("#constraint-period-unit");
  amountSelect.innerHTML = '<option value="items">items</option><option value="stacks">stacks</option>';
  periodSelect.innerHTML = ratePeriods().map(({ id, label }) => `<option value="${id}">${esc(label)}</option>`).join("");

  $("#selection-controls").addEventListener("click", (event) => {
    const element = event.target as Element;
    const preset = element.closest<HTMLButtonElement>("[data-rpm-preset]");
    const form = preset?.closest<HTMLFormElement>("form");
    if (preset && form) { applyInline(form, Number(preset.dataset.rpmPreset)); return; }
    const button = element.closest<HTMLButtonElement>("[data-constraint-target]");
    if (!button) return;
    try { dependencies.dispatchGesture(JSON.parse(button.dataset.constraintTarget!) as PlantQuantityRef); }
    catch { dependencies.setStatus("Could not open constraint editor"); }
  });
  $("#selection-controls").addEventListener("submit", (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    if (!form.matches("[data-inline-targets]")) return;
    const input = form.querySelector<HTMLInputElement>("input")!;
    try {
      const value = readInlineNumber(input);
      if (value === undefined) throw new Error("Enter a value to apply");
      applyInline(form, value);
    } catch (error) { inlineError(form, error); }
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
        const value = readDisplayValue(input);
        input.value = value === undefined ? "" : String(value);
      } catch (error) { showError(error); }
    });
  }
  amountSelect.addEventListener("change", changeRateUnits);
  periodSelect.addEventListener("change", changeRateUnits);

  return { controlsFor, flowControls, open, close, save, clear };

  function close() { editingTarget = undefined; $("#constraint-editor").close(); }

  function controlsFor(components: PlantComponent[]): string {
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
        ? constraintControl(target, label, constraintUnit(target, dependencies.getPlant()))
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
    const unit = resource ? rateDisplayUnit(resource, getRateDisplayUnits()) : constraintUnit(target, plant);
    const values = targets.map((ref) => plant.constraints.flatMap((constraint) => constraint.kind === "bound" && constraint.relation === "equals"
      && samePlantQuantity(constraint.target, ref) ? [constraint.value] : [])[0]);
    const mixed = values.some((value) => value !== values[0]);
    const exact = mixed ? undefined : values[0];
    const data = esc(JSON.stringify(targets));
    const applyLabel = targets.length > 1 ? "Apply to all" : "Set";
    const advanced = targets.length === 1 ? `<button type="button" class="selection-advanced" data-constraint-target="${esc(JSON.stringify(target))}" aria-label="Advanced constraints: ${esc(label)}" title="${esc(constraintSummary(target, unit))}">⋯</button>` : "";
    const rpmRecipes = target.kind === "rpm" ? recipesForRpmTargets(plant, targets) : [];
    const minimumRpm = Math.max(0, ...rpmRecipes.map(minimumOperatingRpm));
    const presets = target.kind === "rpm" ? `<div class="selection-presets" role="group" aria-label="RPM gear-ratio presets">
      ${RPM_PRESETS.map((rpm) => `<button type="button" data-rpm-preset="${rpm}" aria-pressed="${rpm === exact}" aria-label="Set ${rpm} RPM${targets.length > 1 ? " for all selected nodes" : ""}"${rpm < minimumRpm ? ` disabled title="Requires at least ${minimumRpm} RPM"` : ""}>${rpm}</button>`).join("")}</div>` : "";
    return `<form class="selection-field" data-inline-targets="${data}" novalidate>
      <label><span>${esc(label)}${resource ? `<small>${esc(unit)}</small>` : ""}</span><input type="text" inputmode="decimal" aria-label="${esc(label)}${resource ? ` (${esc(unit)})` : ""}" value="${exact === undefined ? "" : editingValue(exact, resource)}" placeholder="${mixed ? "Mixed" : "Not set"}"></label>
      <button type="submit">${applyLabel}</button>${advanced}
      ${presets}<p class="constraint-error" role="alert" hidden></p>
    </form>`;
  }

  function applyInline(form: HTMLFormElement, value: number) {
    try {
      const targets = JSON.parse(form.dataset.inlineTargets!) as PlantQuantityRef[];
      const plant = dependencies.getPlant();
      const resource = targetResource(targets[0], plant);
      const exact = resource ? displayToPerMinuteRate(value, resource, getRateDisplayUnits()) : value;
      for (const recipe of recipesForRpmTargets(plant, targets)) validateOperatingConditions(recipe, exact);
      const focused = form.contains(document.activeElement) ? document.activeElement as HTMLElement : undefined;
      const selector = focused?.dataset.rpmPreset ? `[data-rpm-preset="${focused.dataset.rpmPreset}"]`
        : focused?.matches("button") ? "button[type=submit]" : "input";
      dependencies.setPlant(setPlantExactConstraints(plant, targets, exact, dependencies.nextId));
      dependencies.save();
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

  function constraintControl(target: PlantQuantityRef, label: string, unit: string): string {
    const constrained = dependencies.getPlant().constraints.some((constraint) => samePlantQuantity(constraint.target, target));
    return `<button type="button" class="constraint-button ${constrained ? "constrained" : "unset"}" data-constraint-target="${esc(JSON.stringify(target))}">${esc(label)} · ${esc(constraintSummary(target, unit))}</button>`;
  }

  function constraintSummary(target: PlantQuantityRef, unit: string): string {
    const constraints = dependencies.getPlant().constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
    const parts = constraints.flatMap((constraint) => {
      if (constraint.kind === "integer") return ["integer"];
      if (constraint.kind === "power-of-two") return ["2ⁿ"];
      const symbol = constraint.relation === "equals" ? "=" : constraint.relation === "at-least" ? "≥" : "≤";
      const resource = targetResource(target, dependencies.getPlant());
      const value = editingValue(constraint.value, resource);
      return [`${symbol} ${formatValue(value)} ${resource ? rateDisplayUnit(resource, getRateDisplayUnits()) : unit}`];
    });
    if (!constraints.some(({ kind }) => kind === "bound")) {
      const resource = targetResource(target, dependencies.getPlant());
      parts.unshift(`? ${resource ? rateDisplayUnit(resource, getRateDisplayUnits()) : unit}`);
    }
    if (isDiscretePlantQuantity(target) && !constraints.some(({ kind }) => kind === "integer")) parts.push("integer");
    return parts.join(", ") || `? ${unit}`;
  }

  function open(target: PlantQuantityRef) {
    cleared = false;
    editingTarget = target;
    editingResource = targetResource(target, dependencies.getPlant());
    const current = dependencies.getPlant().constraints.filter((constraint) => samePlantQuantity(constraint.target, target));
    const valueFor = (relation: "equals" | "at-least" | "at-most") => current.find((constraint) => constraint.kind === "bound" && constraint.relation === relation)?.value;
    const units = getRateDisplayUnits();
    amountSelect.value = units.amount; periodSelect.value = units.period;
    $("#constraint-rate-units").hidden = !editingResource;
    $("#constraint-amount-unit").hidden = editingResource?.type === "fluid";
    $("#constraint-fluid-unit").hidden = editingResource?.type !== "fluid";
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
      const units = getRateDisplayUnits();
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

  function changeRateUnits() {
    const previous = getRateDisplayUnits();
    const next = normalizeRateDisplayUnits({ amount: $("#constraint-amount-unit").value, period: $("#constraint-period-unit").value });
    try {
      const values = editingResource ? boundInputs.map((selector) => readNumberInput(selector, editingResource, previous)) : [];
      if (editingResource) boundInputs.forEach((selector, index) => setNumberInput(selector, values[index], editingResource, next));
    } catch (error) {
      amountSelect.value = previous.amount;
      periodSelect.value = previous.period;
      showError(error);
      return;
    }
    $("#constraint-error").hidden = true;
    setRateDisplayUnits(next);
    if (editingResource) {
      const unit = rateDisplayUnit(editingResource, next);
      for (const selector of ["#constraint-unit-equals", "#constraint-unit-minimum", "#constraint-unit-maximum"]) $(selector).textContent = unit;
    }
    dependencies.render();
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

function editingValue(value: number, resource: Resource | undefined): number {
  return resource ? perMinuteToDisplayRate(value, resource, getRateDisplayUnits()) : value;
}

function constraintTitle(target: PlantQuantityRef): string {
  if (target.kind === "rpm") return "Set RPM constraint";
  if (target.kind === "machine-count") return "Set machine-count constraint";
  if (target.kind === "stack-size") return "Set stack-size constraint";
  if (target.kind === "stress") return "Set stress-usage constraint";
  if (target.kind === "connection-rate") return "Set flow-rate constraint";
  return `Set ${target.port.direction} rate constraint · ${resourceLabel(target.port.resource)}`;
}

function setNumberInput(selector: string, value: number | undefined, resource?: Resource, units = getRateDisplayUnits()) { $(selector).value = value === undefined ? "" : String(resource ? perMinuteToDisplayRate(value, resource, units) : value); }
function readNumberInput(selector: string, resource?: Resource, units = getRateDisplayUnits()): number | undefined {
  const value = readDisplayValue($<HTMLInputElement>(selector));
  return value === undefined || !resource ? value : displayToPerMinuteRate(value, resource, units);
}
function readDisplayValue(input: HTMLInputElement): number | undefined {
  if (input.validity.badInput) throw new Error("Enter a valid number");
  const raw = input.value.trim();
  if (!raw) return undefined;
  const value = evaluateNumericExpression(raw);
  if (value < 0) throw new Error("Values must be finite and non-negative");
  return value;
}
function readInlineNumber(input: HTMLInputElement): number | undefined {
  if (input.validity.badInput) throw new Error("Enter a valid number");
  const raw = input.value.trim();
  if (!raw) return undefined;
  if (!/^-?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) throw new Error("Enter a valid number");
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new Error("Values must be finite and non-negative");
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
