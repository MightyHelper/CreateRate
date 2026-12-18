import { plantProcessMetrics, recipeOutputPorts, resourceKey } from "../core/index.ts";
import type { Plant, PlantComponent, RateDisplayUnits, Resource } from "../core/index.ts";
import type { RateDisplayOverrides } from "../core/rate-units.ts";
import type { PlantRateAnalysis } from "../plant-analysis.ts";
import type { MachineLayoutRules, Recipe } from "../recipes.ts";
import { flowWarningText, rateText, rateUnitsFor } from "./rate-display.ts";
import { addQuantities, machineCountDisplay, quantityText, stressQuantity } from "./quantity-display.ts";
import type { DisplayQuantity } from "./quantity-display.ts";

type SummaryState = {
  plant: Plant;
  recipesById: Map<string, Recipe>;
  rateAnalysis?: PlantRateAnalysis;
  machineLayoutRules: MachineLayoutRules;
  rateDisplayUnits: RateDisplayUnits;
  rateDisplayOverrides?: RateDisplayOverrides;
};
type EquipmentCount = { quantity?: DisplayQuantity; unresolved: boolean };

export function createPlantSummaries(root: Document, getState: () => SummaryState, onPanelChange: () => void) {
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
  return { render, close, get activePanel() { return active?.panel; } };
}

function processRows({ plant, recipesById, rateAnalysis }: SummaryState) {
  return plant.components.flatMap((component) => {
    if (component.kind !== "process") return [];
    const recipe = recipesById.get(component.recipeId);
    return [{ component, recipe, metrics: plantProcessMetrics(plant, component.id, recipe, rateAnalysis) }];
  });
}

function planMarkup(state: SummaryState) {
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
      return `${escapeHtml(resourceName(resource))}<small>${rateText(portRates.get(JSON.stringify([component.id, resourceKey(resource)])), resource, units)}</small>`;
    });
    const display = machineCountDisplay(plant, component.id, metrics.machineCount);
    const count = display.quantity?.relation === "exact" ? quantityText(display.quantity) : display.text;
    return `<tr><th scope="row">${escapeHtml(label(component.recipeId))}<small>${alias}</small></th><td>${outputs.join("<br>") || "—"}</td><td class="numeric">${count}</td></tr>`;
  });
  const components = new Map(plant.components.map((component) => [component.id, component]));
  const rates = new Map(rateAnalysis?.connectionRates.map((entry) => [entry.connectionId, entry]));
  const flows = plant.connections.map(({ id, from, to, secondary }) => {
    const endpoint = (componentId: string) => escapeHtml(aliases.get(componentId) ?? boundaryName(components.get(componentId)));
    const resource = escapeHtml(resourceName(from.resource));
    const units = rateUnitsFor({ kind: "connection-rate", connectionId: id }, rateDisplayOverrides, rateDisplayUnits);
    const entry = rates.get(id);
    const warnings = entry?.warnings?.map((warning) => `<small class="flow-warning">⚠ ${escapeHtml(flowWarningText(warning, from.resource, units))}</small>`).join("") ?? "";
    return `<tr><th scope="row">${resource}<small>${endpoint(from.componentId)} → ${endpoint(to.componentId)}${secondary ? " · Secondary" : ""}</small>${warnings}</th><td class="numeric">${rateText(entry?.rate, from.resource, units)}</td></tr>`;
  });
  return `<h3 id="plan-processes">Processes</h3>${processes.length
    ? table("plan-processes", ["Process", "Outputs", "Setups"], processes, [2]) : "<p>No processes yet.</p>"}
    <h3 id="plan-flows">Flows</h3>${flows.length
    ? table("plan-flows", ["Resource and route", "Rate"], flows, [1]) : "<p>No connected flows yet.</p>"}`;
}

export function summarizeEquipment(state: SummaryState) {
  const equipment = new Map<string, EquipmentCount>();
  let stress: DisplayQuantity = { value: 0, relation: "exact" };
  let missingStress = 0;
  const rows = processRows(state);
  const { basinMethods, basinModel, heaterModels } = state.machineLayoutRules;
  for (const { component, recipe, metrics } of rows) {
    if (!recipe || metrics.tracksStress) {
      const demand = stressQuantity(metrics);
      if (!demand) missingStress++;
      else stress = addQuantities(stress, demand);
    }
    if (!recipe) continue;
    const { quantity } = machineCountDisplay(state.plant, component.id, metrics.machineCount);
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
  const summary = [
    missingStress ? `${missingStress} ${missingStress === 1 ? "process has" : "processes have"} unresolved stress and ${missingStress === 1 ? "is" : "are"} not included.` : "",
    stress.relation === "approximate" ? "Includes inferred setup counts." : "",
  ].filter(Boolean).join(" ");
  const rows = [...equipment].sort(([a], [b]) => label(a).localeCompare(label(b))).map(([id, { quantity, unresolved }]) => {
    const amount = quantity ? `${quantityText(quantity)}${unresolved ? " + ?" : ""}` : "?";
    return `<tr><th scope="row">${escapeHtml(label(id))}</th><td class="numeric">${amount}</td></tr>`;
  });
  return `<div class="stress-total"><h3>${missingStress ? "Modeled stress subtotal" : "Modeled stress demand"}</h3>
    <strong>${quantityText(stress)} SU</strong><p>${summary || "Based on the plant’s configured operating points."}</p></div>
    <h3 id="bom-equipment">Equipment</h3>
    <p>Recipe equipment only. Does not include belts, shafts, or fuel.</p>
    ${missingRecipes ? "<p>Equipment for missing recipes is not included.</p>" : ""}
    ${rows.length ? table("bom-equipment", ["Equipment", "Count"], rows, [1]) : "<p>No modeled equipment.</p>"}`;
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
  const name = `${resource.id.startsWith("#") ? "#" : ""}${label(resource.id)}`;
  return resource.nbt ? `${name} ${JSON.stringify(resource.nbt)}` : name;
}

function label(id: string) {
  const name = id.replace(/^#/, "").split(":").at(-1)!.split("/").at(-1)!.replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!);
}
