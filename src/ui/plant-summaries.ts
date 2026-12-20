import {
  HEATED_BLAZE_FUELS,
  defaultBlazeFuelSettings,
  fuelPerMinutePerBurner,
  parseHeatedBlazeFuelId,
  perMinuteToDisplayRate,
  plantBlazeFuelSummary,
  plantProcessMetrics,
  rateDisplayUnit,
  recipeOutputPorts,
  resourceKey,
} from "../core/index.ts";
import type { BlazeFuelSettings, BlazeFuelSummary, FuelQuantity, Plant, PlantComponent, RateDisplayUnits, Resource } from "../core/index.ts";
import type { RateDisplayOverrides } from "../core/rate-units.ts";
import type { PlantRateAnalysis } from "../plant-analysis.ts";
import { resourceDisplayName } from "./resource-name.ts";
import type { MachineLayoutRules, Recipe } from "../recipes.ts";
import { flowWarningText, formatNumber, rateText, rateUnitsFor } from "./rate-display.ts";
import { potionMixName } from "./recipe-name.ts";
import { addQuantities, machineCountDisplay, quantityText, stressQuantity, unknownMachineCount } from "./quantity-display.ts";
import type { DisplayQuantity } from "./quantity-display.ts";

type SummaryState = {
  plant: Plant;
  recipesById: Map<string, Recipe>;
  rateAnalysis?: PlantRateAnalysis;
  machineLayoutRules: MachineLayoutRules;
  rateDisplayUnits: RateDisplayUnits;
  rateDisplayOverrides?: RateDisplayOverrides;
  blazeFuel?: BlazeFuelSettings;
};
type PlanState = SummaryState & {
  renderResourceIcon: (resource: Resource, size: number) => string | undefined;
  renderMachineIcon: (recipe: Recipe, size: number) => string;
};
type EquipmentCount = { quantity?: DisplayQuantity; unresolved: boolean };
const planIconSize = 18;

export function createPlantSummaries(
  root: Document,
  getState: () => PlanState,
  onPanelChange: () => void,
  onBlazeFuelChange?: (next: BlazeFuelSettings) => void,
) {
  const views = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-summary-toggle]"), (button) => ({
    button,
    panel: root.querySelector<HTMLElement>(`#${button.getAttribute("aria-controls")}`)!,
  }));
  let active: typeof views[number] | undefined;
  function render() {
    if (!active) return;
    const state = getState();
    const plan = active.panel.id === "plan-panel";
    root.querySelector(plan ? "#plan-content" : "#bom-content")!.innerHTML = plan ? planMarkup(state) : bomMarkup(state);
  }
  function show(next?: typeof active) {
    active = next;
    for (const view of views) {
      const open = view === active;
      view.panel.hidden = !open;
      view.button.setAttribute("aria-expanded", String(open));
    }
    render();
    onPanelChange();
  }
  function close() {
    if (!active) return false;
    const { panel, button } = active;
    const restoreFocus = panel.contains(root.activeElement);
    show();
    if (restoreFocus) button.focus();
    return true;
  }
  for (const view of views) {
    view.button.addEventListener("click", () => active === view ? close() : show(view));
    view.panel.querySelector("[data-summary-close]")!.addEventListener("click", close);
  }
  root.querySelector("#bom-content")?.addEventListener("change", (event) => {
    const target = event.target as HTMLElement | null;
    if (!target || !onBlazeFuelChange) return;
    const current = getState().blazeFuel ?? defaultBlazeFuelSettings();
    if (target.matches("[data-blaze-fuel-toggle]")) {
      onBlazeFuelChange({ ...current, enabled: (target as HTMLInputElement).checked });
    } else if (target.matches("[data-blaze-fuel-select]")) {
      const heatedFuel = parseHeatedBlazeFuelId((target as HTMLSelectElement).value);
      if (heatedFuel) onBlazeFuelChange({ ...current, heatedFuel });
    }
  });
  return { render, close, get activePanel() { return active?.panel; } };
}

function processRows({ plant, recipesById, rateAnalysis }: SummaryState) {
  return plant.components.flatMap((component) => {
    if (component.kind !== "process") return [];
    const recipe = recipesById.get(component.recipeId);
    return [{ component, recipe, metrics: plantProcessMetrics(plant, component.id, recipe, rateAnalysis) }];
  });
}

function planMarkup(state: PlanState) {
  const { plant, rateAnalysis, rateDisplayUnits, rateDisplayOverrides } = state;
  if (!plant.components.length) return "<p>Add a process or item to see your plant plan.</p>";
  const aliases = new Map<string, string>();
  const portRates = new Map((rateAnalysis?.portRates ?? []).filter(({ port }) => port.direction === "output")
    .map(({ port, rate }) => [JSON.stringify([port.componentId, resourceKey(port.resource)]), rate]));
  const processes = processRows(state).map(({ component, recipe, metrics }, index) => {
    const alias = `P${index + 1}`;
    aliases.set(component.id, alias);
    const outputs = recipeOutputPorts(recipe).map(({ resource }) => {
      const units = rateUnitsFor({ kind: "port-rate", port: { componentId: component.id, direction: "output", resource } }, rateDisplayOverrides, rateDisplayUnits);
      const rate = rateText(portRates.get(JSON.stringify([component.id, resourceKey(resource)])), resource, units);
      return planLabel(escapeHtml(resourceName(resource)), `<small>${rate}</small>`, state.renderResourceIcon(resource, planIconSize));
    });
    const display = machineCountDisplay(plant, component.id, metrics);
    const count = display.quantity?.relation === "exact" ? quantityText(display.quantity) : display.text;
    const hint = display.quantity ? "" : ` title="${unknownMachineCount}"`;
    const process = planLabel(escapeHtml(potionMixName(component.recipeId) ?? label(component.recipeId)), `<small>${alias}</small>`, recipe && state.renderMachineIcon(recipe, planIconSize));
    return `<tr><th scope="row">${process}</th><td>${outputs.join("") || "—"}</td><td class="numeric"${hint}>${count}</td></tr>`;
  });
  const components = new Map(plant.components.map((component) => [component.id, component]));
  const rates = new Map(rateAnalysis?.connectionRates.map((entry) => [entry.connectionId, entry]));
  const flows = plant.connections.map(({ id, from, to, secondary, channels }) => {
    const endpoint = (componentId: string) => escapeHtml(aliases.get(componentId) ?? boundaryName(components.get(componentId)));
    const resource = escapeHtml(resourceName(from.resource));
    const units = rateUnitsFor({ kind: "connection-rate", connectionId: id }, rateDisplayOverrides, rateDisplayUnits);
    const entry = rates.get(id);
    const warnings = entry?.warnings?.map((warning) => `<small class="flow-warning">⚠ ${escapeHtml(flowWarningText(warning, from.resource, units))}</small>`).join("") ?? "";
    const count = channels ?? entry?.channels ?? 1;
    const transport = channels !== undefined ? ` · Cap: ${formatNumber(count)}`
      : count > 1 ? ` · ${entry?.rate.state === "underconstrained" ? "≥" : ""}${formatNumber(count)} channels` : "";
    const route = `<small>${endpoint(from.componentId)} → ${endpoint(to.componentId)}${secondary ? " · Secondary" : ""}${transport}</small>`;
    const flow = planLabel(resource, route + warnings, state.renderResourceIcon(from.resource, planIconSize));
    return `<tr><th scope="row">${flow}</th><td class="numeric">${rateText(entry?.rate, from.resource, units)}</td></tr>`;
  });
  return `<h3 id="plan-processes">Processes</h3>${processes.length
    ? table("plan-processes", ["Process", "Outputs", "Setups"], processes, [2]) : "<p>No processes yet.</p>"}
    <h3 id="plan-flows">Flows</h3>${flows.length
    ? table("plan-flows", ["Resource and route", "Rate"], flows, [1]) : "<p>No connected flows yet.</p>"}`;
}

function planLabel(name: string, detail: string, icon?: string) {
  const visual = icon ? `<svg class="plan-icon" viewBox="0 0 ${planIconSize} ${planIconSize}" width="${planIconSize}" height="${planIconSize}" aria-hidden="true">${icon}</svg>` : "";
  return `<div class="plan-label">${visual}<span>${name}${detail}</span></div>`;
}

export function summarizeEquipment(state: SummaryState) {
  const equipment = new Map<string, EquipmentCount>();
  let stress: DisplayQuantity = { value: 0, relation: "exact" };
  let missingStress = 0;
  const rows = processRows(state);
  const { basinMethods, basinModel, heaterModels } = state.machineLayoutRules;
  for (const { component, recipe, metrics } of rows) {
    const { quantity } = machineCountDisplay(state.plant, component.id, metrics);
    if (!recipe || metrics.tracksStress) {
      const demand = stressQuantity(state.plant, component.id, metrics, quantity);
      if (!demand) missingStress++;
      else stress = addQuantities(stress, demand);
    }
    if (!recipe) continue;
    function add(id: string, units = 1) {
      const entry: EquipmentCount = equipment.get(id) ?? { unresolved: false };
      if (!quantity) entry.unresolved = true;
      else {
        const part = { ...quantity, value: units * quantity.value };
        entry.quantity = entry.quantity ? addQuantities(entry.quantity, part) : part;
      }
      equipment.set(id, entry);
    }
    if (recipe.sequence?.some((step) => step.machine)) {
      for (const step of recipe.sequence) if (step.machine) add(step.machine, recipe.loops ?? 1);
    } else if (recipe.machine === "crushing_wheels") add("crushing_wheel", 2);
    else if (recipe.machine) add(recipe.machine, recipe.machineUnits);
    const heater = recipe.heatRequirement && heaterModels[recipe.heatRequirement];
    if (heater) add(heater);
    if (basinModel && (heater || basinMethods.includes(recipe.method))) add(basinModel);
  }
  return { equipment, stress, missingStress, processes: rows.length, missingRecipes: rows.filter(({ recipe }) => !recipe).length };
}

function bomMarkup(state: SummaryState) {
  const { equipment, stress, missingStress, processes, missingRecipes } = summarizeEquipment(state);
  if (!processes) return "<p>Add a process to see its equipment and stress demand.</p>";
  const fuelSummary = plantBlazeFuelSummary(
    state.plant,
    (id) => state.recipesById.get(id),
    state.rateAnalysis,
    state.blazeFuel ?? defaultBlazeFuelSettings(),
  );
  const summary = [
    missingStress ? `${missingStress} ${missingStress === 1 ? "process has" : "processes have"} unresolved stress and ${missingStress === 1 ? "is" : "are"} not included.` : "",
    stress.relation === "approximate" ? "Includes inferred setup counts." : "",
  ].filter(Boolean).join(" ");
  const rows = [...equipment].sort(([a], [b]) => label(a).localeCompare(label(b))).map(([id, { quantity, unresolved }]) => {
    const amount = quantity ? `${quantityText(quantity)}${unresolved ? " + ?" : ""}` : "?";
    return `<tr><th scope="row">${escapeHtml(label(id))}</th><td class="numeric">${amount}</td></tr>`;
  });
  const equipmentNote = fuelSummary.enabled && fuelSummary.hasBurners
    ? "Recipe equipment only. Does not include belts or shafts."
    : "Recipe equipment only. Does not include belts, shafts, or fuel.";
  return `<div class="stress-total"><h3>${missingStress ? "Modeled stress subtotal" : "Modeled stress demand"}</h3>
    <strong>${quantityText(stress)} SU</strong><p>${summary || "Based on the plant’s configured operating points."}</p></div>
    <h3 id="bom-equipment">Equipment</h3>
    <p>${equipmentNote}</p>
    ${missingRecipes ? "<p>Equipment for missing recipes is not included.</p>" : ""}
    ${rows.length ? table("bom-equipment", ["Equipment", "Count"], rows, [1]) : "<p>No modeled equipment.</p>"}
    ${blazeFuelMarkup(fuelSummary, state.rateDisplayUnits)}`;
}

function blazeFuelMarkup(summary: BlazeFuelSummary, units: RateDisplayUnits) {
  if (!summary.hasBurners) return "";
  const toggle = `<label class="fuel-toggle"><input type="checkbox" data-blaze-fuel-toggle${summary.enabled ? " checked" : ""}> Account for Blaze Burner fuel</label>`;
  if (!summary.enabled) {
    return `<section class="fuel-section" aria-labelledby="bom-fuel"><h3 id="bom-fuel">Blaze Burner fuel</h3>${toggle}<p class="fuel-note">Ignored (assuming infinite fuel).</p></section>`;
  }
  const fuelSelect = summary.heatedProcesses > 0
    ? `<label class="fuel-select"><span>Regular heated fuel</span><select data-blaze-fuel-select>${HEATED_BLAZE_FUELS.map((option) => {
        const resource: Resource = { type: "item", id: option.itemId };
        const rate = formatFuelRate({ value: fuelPerMinutePerBurner(option), relation: "exact" }, resource, units);
        return `<option value="${option.id}"${option.id === summary.heatedFuel ? " selected" : ""}>${escapeHtml(option.label)} · ${escapeHtml(rate)}/burner</option>`;
      }).join("")}</select></label>`
    : "";
  const notes = [...new Set(summary.totals.flatMap(({ notes }) => notes))];
  const rows = summary.totals.map((total) => {
    const resource: Resource = { type: "item", id: total.itemId };
    const burners = total.burners ? `${quantityText(total.burners)}${total.unresolved ? " + ?" : ""}` : "?";
    const rate = total.perMinute ? `${formatFuelRate(total.perMinute, resource, units)}${total.unresolved ? " + ?" : ""}` : "?";
    return `<tr><th scope="row">${escapeHtml(total.label)}</th><td class="numeric">${burners}</td><td class="numeric">${escapeHtml(rate)}</td></tr>`;
  });
  const missingNote = summary.missingBurners
    ? `<p class="fuel-note">${summary.missingBurners} heated ${summary.missingBurners === 1 ? "process has" : "processes have"} an unresolved burner count and ${summary.missingBurners === 1 ? "is" : "are"} not included.</p>`
    : "";
  return `<section class="fuel-section" aria-labelledby="bom-fuel">
    <h3 id="bom-fuel">Blaze Burner fuel</h3>
    ${toggle}
    ${fuelSelect}
    ${notes.map((note) => `<p class="fuel-note">${escapeHtml(note)}</p>`).join("")}
    ${missingNote}
    ${rows.length ? table("bom-fuel", ["Fuel", "Burners", "Rate"], rows, [1, 2]) : ""}
  </section>`;
}

export function formatFuelRate(quantity: FuelQuantity, resource: Resource, units: RateDisplayUnits): string {
  const prefix = { exact: "", minimum: "≥ ", maximum: "≤ ", approximate: "≈ " }[quantity.relation];
  const value = perMinuteToDisplayRate(quantity.value, resource, units);
  return `${prefix}${formatNumber(value)} ${rateDisplayUnit(resource, units)}`;
}

function table(labelId: string, columns: string[], rows: string[], numericColumns: number[]) {
  return `<table aria-labelledby="${labelId}"><thead><tr>${columns.map((column, index) =>
    `<th scope="col"${numericColumns.includes(index) ? ' class="numeric"' : ""}>${column}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table>`;
}

function boundaryName(component?: PlantComponent): string {
  if (!component || component.kind === "process") return "Unknown";
  return `${({ supply: "Source", demand: "Sink", pool: "Pool" })[component.kind]}: ${resourceName(component.resource)}`;
}

function resourceName(resource: Resource) {
  return resourceDisplayName(resource, `${resource.id.startsWith("#") ? "#" : ""}${label(resource.id)}`);
}

function label(id: string) {
  const name = id.replace(/^#/, "").split(":").at(-1)!.split("/").at(-1)!.replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
