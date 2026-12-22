import { plantBlazeFuelSummary, plantProcessMetrics, resourceKey, setPlantConnectionChannels, setPlantConnectionSecondary } from "../core/index.ts";
import type { PlantComponent, PlantQuantityRef } from "../core/index.ts";
import { flowWarningText, formatNumber, getRateDisplayUnits, rateUnitsFor } from "./rate-display.ts";
import { formatFuelRate } from "./plant-summaries.ts";
import { machineCountDisplay, quantityText, stressQuantity } from "./quantity-display.ts";
import { positionSelectionPopover } from "./selection-position.ts";
import { editSelectedChainRule, openRecipeSwap, singlePrimaryOutput } from "./editor-chain.ts";
import { $, escapeHtml, setStatus, short, svg, world } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { updateGestureHelp } from "./editor-gesture-help.ts";
import { registerTap } from "./editor-pointer.ts";
import { render } from "./editor-render.ts";
import { ui } from "./editor-services.ts";
import { catalog, editor, interaction } from "./editor-state.ts";
import { save } from "./editor-storage.ts";

const emptyFlowSelection: ReadonlySet<string> = new Set();

export function observeSelectionPopover() {
  new ResizeObserver(positionSelectionUi).observe($("#selection-info"), { box: "border-box" });
}

export function bindSelectionControls() {
  $("#delete-selected").addEventListener("click", () => ui.gestureFramework.dispatch("selection.delete"));
  $("#close-selection").addEventListener("click", closeSelectionPopover);
  $("#selection-controls").addEventListener("submit", (event) => {
    const form = event.target as HTMLFormElement;
    if (!form.matches("[data-flow-channels]")) return;
    event.preventDefault();
    const input = form.querySelector("input")!;
    try {
      updateSelectedFlowChannels(input.valueAsNumber);
    } catch (error) {
      input.setCustomValidity(error instanceof Error ? error.message : "Invalid channel cap");
      input.reportValidity();
    }
  });
  $("#selection-controls").addEventListener("input", (event) => {
    const input = event.target as HTMLInputElement;
    if (input.matches("[data-flow-channels] input")) input.setCustomValidity("");
  });
  $("#selection-controls").addEventListener("click", (event) => {
    if ((event.target as Element).closest("[data-clear-flow-channels]")) updateSelectedFlowChannels();
  });
  $("#selection-actions").addEventListener("click", (event) => {
    const action = (event.target as Element).closest<HTMLButtonElement>("[data-selection-action]")?.dataset.selectionAction;
    if (!action) return;
    if (action === "swap-recipe") {
      openRecipeSwap(interaction.selected);
      return;
    }
    if (action === "prefer-route" || action === "stop-expanding") {
      editSelectedChainRule(action);
      return;
    }
    if (action === "produce" || action === "use") {
      const component = editor.plant.components.find(({ id }) => id === interaction.selected);
      if (component?.kind !== "supply" && component?.kind !== "demand") return;
      ui.gestureFramework.dispatch((action === "produce") === (component.kind === "supply") ? "boundary.expand" : "boundary.expand-reverse", { component });
      return;
    }
    const connection = editor.plant.connections.find(({ id }) => id === interaction.selected);
    if (!connection) return;
    if (action === "secondary") ui.gestureFramework.dispatch("selection.secondary", connection);
    else {
      const path = world.querySelector<SVGPathElement>(`[data-edge="${CSS.escape(connection.id)}"] .edge-hit`);
      if (path) ui.gestureFramework.dispatch(action === "insert-pool" ? "arrow.insert-pool" : "arrow.split", { id: connection.id, at: path.getPointAtLength(path.getTotalLength() / 2) });
    }
  });
}

export function renderSelectionUi() {
  const components = new Map(editor.plant.components.map((component) => [component.id, component]));
  const picked = interaction.selectedIds.has(interaction.selected) ? components.get(interaction.selected) : undefined;
  const flows = selectedConnections();
  const pickedConnection = flows.length === 1 ? flows[0] : undefined;
  $("#selection-kind").textContent = interaction.selectedIds.size > 1 || flows.length > 1 ? "Bulk edit" : pickedConnection ? "Flow"
    : picked?.kind === "process" ? "Process" : picked?.kind === "supply" ? "Infinite input"
      : picked?.kind === "demand" ? "Infinite output" : picked ? "Storage pool" : "";
  $("#delete-selected").textContent = flows.length > 1 ? "Delete flows" : pickedConnection ? "Delete flow" : "Delete";
  $("#selection-label").textContent = flows.length > 1 ? `${flows.length} flows selected` : interaction.selectedIds.size > 1 ? `${interaction.selectedIds.size} nodes selected` : picked
    ? short(picked.kind === "process" ? picked.recipeId : picked.resource.id)
    : pickedConnection ? short(pickedConnection.from.resource.id) : "";
  const metrics = picked?.kind === "process" && interaction.selectedIds.size === 1
    ? plantProcessMetrics(editor.plant, picked.id, catalog.recipesById.get(picked.recipeId), editor.rateAnalysis) : undefined;
  const selectedStress = picked && metrics ? stressQuantity(editor.plant, picked.id, metrics, machineCountDisplay(editor.plant, picked.id, metrics).quantity) : undefined;
  $("#selection-controls").innerHTML = flows.length ? ui.constraintUi.flowControls(flows)
    : ui.constraintUi.controlsFor(editor.plant.components.filter(({ id }) => interaction.selectedIds.has(id)), selectedStress);
  if (pickedConnection) {
    const entry = editor.rateAnalysis?.connectionRates.find(({ connectionId }) => connectionId === pickedConnection.id);
    const required = entry?.requiredChannels;
    const automatic = required === undefined ? "Auto (rate unresolved)" : !Number.isFinite(required) ? "Auto (no capacity)"
      : `Auto (${entry?.rate.state === "underconstrained" ? "≥" : ""}${formatNumber(required)})`;
    $("#selection-controls").innerHTML += `<form class="selection-field" data-flow-channels>
      <label><span>Channel cap<small>${automatic}</small></span><input aria-label="Channel cap" type="number" min="1" step="1" required value="${pickedConnection.channels ?? ""}" placeholder="Auto"></label>
      <button type="submit">Set</button>${pickedConnection.channels === undefined ? "" : '<button type="button" data-clear-flow-channels>Use auto</button>'}
    </form>`;
    const units = rateUnitsFor({ kind: "connection-rate", connectionId: pickedConnection.id }, editor.rateDisplayOverrides, getRateDisplayUnits());
    for (const warning of entry?.warnings ?? []) {
      const note = document.createElement("p");
      note.className = "selection-note flow-warning";
      note.textContent = `⚠ ${flowWarningText(warning, pickedConnection.from.resource, units)}`;
      $("#selection-controls").append(note);
    }
  } else if (picked?.kind === "process" && interaction.selectedIds.size === 1 && editor.blazeFuel.enabled) {
    const fuelEntry = plantBlazeFuelSummary(editor.plant, (id) => catalog.recipesById.get(id), editor.rateAnalysis, editor.blazeFuel)
      .byProcess.find(({ componentId }) => componentId === picked.id);
    if (fuelEntry) {
      const note = document.createElement("p");
      note.className = "selection-note fuel-note";
      const rate = fuelEntry.perMinute
        ? formatFuelRate(fuelEntry.perMinute, { type: "item", id: fuelEntry.fuel.itemId }, getRateDisplayUnits())
        : "?";
      const burners = fuelEntry.burners
        ? `${quantityText(fuelEntry.burners)} burner${fuelEntry.burners.value === 1 && fuelEntry.burners.relation === "exact" ? "" : "s"}`
        : "burner count unresolved";
      note.textContent = `Blaze Burner fuel: ${fuelEntry.fuel.shortLabel} · ${rate} (${burners})`;
      $("#selection-controls").append(note);
    }
  }
  const swap = interaction.selectedIds.size === 1 && picked?.kind === "process" ? editor.chainPlanner?.swapOptions(editor.plant, picked.id) : undefined;
  const output = interaction.selectionPopoverOpen && interaction.selectedIds.size === 1 && picked?.kind === "process" ? singlePrimaryOutput(picked.id) : undefined;
  const stop = output ? editor.chainPlanner?.stopOptions(editor.plant, output.from.componentId) : undefined;
  const prefer = output && picked?.kind === "process"
    ? `<button type="button" data-selection-action="prefer-route" title="Use this recipe in future plans" aria-pressed="${editor.chainRules[resourceKey(output.from.resource)] === picked.recipeId}"><span aria-hidden="true">★</span> Prefer route</button>` : "";
  const stopAction = stop && "reason" in stop
    ? `<button type="button" disabled title="${escapeHtml(stop.reason)}">Stop expanding</button>`
    : stop ? '<button type="button" data-selection-action="stop-expanding" title="Use a raw input here and in future plans"><span aria-hidden="true">■</span> Stop expanding</button>' : "";
  const swapAction = swap && "reason" in swap
    ? `<button type="button" disabled aria-describedby="swap-recipe-reason">Swap recipe</button><p id="swap-recipe-reason" class="selection-note">Can't swap: ${escapeHtml(swap.reason)}</p>`
    : swap ? '<button type="button" data-selection-action="swap-recipe" title="Replace this recipe and rebuild its upstream branch"><span aria-hidden="true">⇄</span> Swap recipe</button>' : "";
  $("#selection-actions").innerHTML = interaction.selectedIds.size > 1 ? "" : picked?.kind === "supply" || picked?.kind === "demand"
    ? '<button type="button" data-selection-action="produce">Produce</button><button type="button" data-selection-action="use">Use</button>'
    : pickedConnection ? `<button type="button" data-selection-action="secondary">${pickedConnection.secondary ? "Mark primary" : "Mark secondary"}</button><button type="button" data-selection-action="insert-pool">Insert pool</button><button type="button" data-selection-action="split">Split flow</button>`
      : swapAction + prefer + stopAction;
  positionSelectionUi();
  updateGestureHelp();
}

function updateSelectedFlowChannels(channels?: number) {
  editor.plant = setPlantConnectionChannels(editor.plant, interaction.selected, channels);
  save(); render();
  setStatus(channels === undefined ? "Flow channels set to auto" : `Flow capped at ${channels} channel${channels === 1 ? "" : "s"}`);
}

export function positionSelectionUi() {
  const panel = $("#selection-info");
  if (!interaction.selectionPopoverOpen) { panel.hidden = true; return; }
  const summaryObstacle = ui.summaries.activePanel ?? document.querySelector<HTMLElement>(".summary-rail");
  const summaryRect = summaryObstacle?.getBoundingClientRect();
  const summaryLeft = summaryRect && summaryRect.width > 0 ? summaryRect.left : undefined;
  positionSelectionPopover(panel, world, svg, interaction.selected, interaction.selectedIds, activeFlowIds(), summaryLeft);
}

export function closeSelectionPopover() {
  const focusInPopover = $("#selection-info").contains(document.activeElement);
  const id = interaction.selected || interaction.selectedIds.values().next().value;
  const attribute = interaction.selectedIds.size ? "data-component" : "data-edge";
  interaction.selectionPopoverOpen = false;
  positionSelectionUi();
  updateGestureHelp();
  if (focusInPopover && id) world.querySelector<SVGGElement>(`g[${attribute}="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

export function dismissSelection() {
  const active = document.activeElement;
  const focusedGroup = world.contains(active) ? active?.closest<SVGGElement>("g[data-edge], g[data-component]") : undefined;
  const id = focusedGroup
    ? focusedGroup.dataset.component ?? focusedGroup.dataset.edge
    : $("#selection-info").contains(active) ? interaction.selected || interaction.selectedIds.values().next().value : undefined;
  const attribute = (focusedGroup ? focusedGroup.dataset.component !== undefined : interaction.selectedIds.size) ? "data-component" : "data-edge";
  ui.gestureFramework.dispatch("background.deselect");
  if (id) world.querySelector<SVGGElement>(`g[${attribute}="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

export function activeFlowIds(): ReadonlySet<string> {
  return !interaction.selectedIds.size && interaction.selectedFlowIds.has(interaction.selected) ? interaction.selectedFlowIds : emptyFlowSelection;
}

export function selectedConnections() {
  const ids = activeFlowIds();
  return ids.size ? editor.plant.connections.filter(({ id }) => ids.has(id)) : [];
}

export function selectFlow({ id, focus, additive }: { id: string; focus?: boolean; additive?: boolean }) {
  interaction.selectionPopoverOpen = false;
  interaction.selectedFlowIds = additive ? new Set(activeFlowIds()) : new Set();
  if (additive && interaction.selectedFlowIds.has(id)) interaction.selectedFlowIds.delete(id);
  else interaction.selectedFlowIds.add(id);
  interaction.selected = interaction.selectedFlowIds.has(id) ? id : interaction.selectedFlowIds.values().next().value ?? "";
  interaction.selectedIds.clear();
  render(false);
  if (focus) world.querySelector<SVGGElement>(`g[data-edge="${CSS.escape(id)}"]`)?.focus();
}

export function openComponentPopover({ id }: { id: string }) {
  if (!editor.plant.components.some((component) => component.id === id)) return;
  if (!interaction.selectedIds.has(id)) interaction.selectedIds = new Set([id]);
  interaction.selected = id;
  interaction.selectedFlowIds.clear();
  interaction.selectionPopoverOpen = true;
  render(false);
}

export function openFlowPopover({ id }: { id: string }) {
  if (!editor.plant.connections.some((connection) => connection.id === id)) return;
  if (!activeFlowIds().has(id)) interaction.selectedFlowIds = new Set([id]);
  interaction.selected = id;
  interaction.selectedIds.clear();
  interaction.selectionPopoverOpen = true;
  render(false);
}

export function selectConstraintOwner(target: PlantQuantityRef) {
  const componentId = target.kind === "connection-rate" ? undefined
    : target.kind === "port-rate" ? target.port.componentId : target.componentId;
  if (componentId && !editor.plant.components.some(({ id }) => id === componentId)) return;
  const connection = target.kind === "connection-rate" ? editor.plant.connections.find(({ id }) => id === target.connectionId) : undefined;
  if (target.kind === "connection-rate" && !connection) return;
  interaction.selected = connection?.id ?? componentId ?? "";
  interaction.selectedFlowIds = connection ? new Set([connection.id]) : new Set();
  interaction.selectedIds.clear();
  if (componentId) interaction.selectedIds.add(componentId);
  for (const element of world.querySelectorAll<SVGGElement>("g[data-component]")) {
    element.classList.toggle("selected", interaction.selectedIds.has(element.dataset.component ?? ""));
  }
  for (const element of world.querySelectorAll<SVGGElement>(".edge-group")) {
    element.classList.toggle("selected", activeFlowIds().has(element.dataset.edge ?? ""));
  }
  renderSelectionUi();
}

export function deselectCanvas() {
  interaction.selectionPopoverOpen = false;
  interaction.selected = "";
  interaction.selectedIds.clear();
  interaction.selectedFlowIds.clear();
  render();
}

export function selectTappedComponent(component: PlantComponent, point: Point, ctrlKey: boolean, pointerType: string, wasSelected = false, wasPopoverOpen = false) {
  const touchEdit = pointerType !== "mouse" && wasSelected && !wasPopoverOpen;
  if (component.kind === "process" || component.kind === "pool") {
    interaction.lastTap = undefined;
    if (touchEdit) {
      ui.gestureFramework.dispatch("component.edit", { id: component.id });
      return;
    }
    interaction.selectionPopoverOpen = false;
    interaction.selected = component.id;
    interaction.selectedIds.clear(); interaction.selectedIds.add(component.id);
    render();
    setStatus(component.kind === "process"
      ? (pointerType === "mouse" ? "Process selected" : "Process selected · Tap again to edit")
      : `Storage pool · ${component.resource.id}${pointerType === "mouse" ? "" : " · Tap again to edit"}`);
    return;
  }
  if (registerTap(`boundary:${component.id}`, point, ctrlKey)) {
    interaction.selectionPopoverOpen = false;
    interaction.selected = component.id;
    interaction.selectedIds.clear(); interaction.selectedIds.add(component.id);
    render();
    window.setTimeout(() => ui.gestureFramework.dispatch(ctrlKey ? "boundary.expand-reverse" : "boundary.expand", { component }), 0);
    return;
  }
  if (wasPopoverOpen) {
    interaction.lastTap = undefined;
    interaction.selectionPopoverOpen = false;
    interaction.selected = component.id;
    interaction.selectedIds.clear(); interaction.selectedIds.add(component.id);
    render();
    return;
  }
  if (touchEdit) {
    ui.gestureFramework.dispatch("component.edit", { id: component.id });
    return;
  }
  interaction.selectionPopoverOpen = false;
  interaction.selected = component.id;
  interaction.selectedIds.clear(); interaction.selectedIds.add(component.id);
  render();
  const normalAction = component.kind === "supply" ? "produce" : "use";
  const controlAction = component.kind === "supply" ? "use" : "produce";
  const doubleGesture = pointerType === "mouse" ? "Double-click" : "Double-tap";
  setStatus(pointerType === "mouse" && ctrlKey
    ? `Ctrl-double-click to ${controlAction} ${short(component.resource.id)}`
    : `${doubleGesture} to ${normalAction} ${short(component.resource.id)}${pointerType === "mouse" ? ` · Ctrl-double-click to ${controlAction}` : ""}`);
}

export function selectAllNodes() {
  interaction.selectionPopoverOpen = false;
  interaction.selectedIds = new Set(editor.plant.components.map(({ id }) => id));
  interaction.selected = interaction.selectedIds.size === 1 ? interaction.selectedIds.values().next().value ?? "" : "";
  render();
  setStatus(`Selected ${interaction.selectedIds.size} node${interaction.selectedIds.size === 1 ? "" : "s"}`);
}

export function toggleSelectedSecondary(connection = editor.plant.connections.find(({ id }) => id === interaction.selected)) {
  if (!connection) return;
  editor.plant = setPlantConnectionSecondary(editor.plant, connection.id, !connection.secondary);
  save(); render(); setStatus(connection.secondary ? "Flow marked primary" : "Flow marked secondary");
}
