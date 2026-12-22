import { analyzePlantRates, legacyFluidConstraints, legacyFluidPorts } from "../core/index.ts";
import { clampCanvasZoom, fitCanvasView, renderCanvas, renderCanvasMovement, updateCanvasView } from "./canvas.ts";
import type { CanvasState } from "./canvas.ts";
import { getRateDisplayUnits } from "./rate-display.ts";
import { $, interactionPreview, setStatus, svg, world } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { activeFlowIds, positionSelectionUi, renderSelectionUi } from "./editor-selection.ts";
import { ui } from "./editor-services.ts";
import { catalog, editor, interaction } from "./editor-state.ts";

export let fittedScale = interaction.view.scale;

export let scheduledDragRender: number | undefined;

let pendingRenderAnalysis = false;

let scheduledNodeMoveFrame: number | undefined;

let pendingMovedIds = new Set<string>();

export function bindAnimationPlayback() {
  document.addEventListener("visibilitychange", updateAnimationPlayback);
  window.addEventListener("blur", updateAnimationPlayback);
  window.addEventListener("focus", updateAnimationPlayback);
  updateAnimationPlayback();
}

export function bindCanvasResize() {
  window.addEventListener("resize", render);
}

export function render(reanalyze = true) {
  if (scheduledNodeMoveFrame !== undefined) {
    cancelAnimationFrame(scheduledNodeMoveFrame);
    scheduledNodeMoveFrame = undefined;
    pendingMovedIds.clear();
  }
  if (scheduledDragRender !== undefined) {
    cancelAnimationFrame(scheduledDragRender);
    scheduledDragRender = undefined;
    reanalyze ||= pendingRenderAnalysis;
    pendingRenderAnalysis = false;
  }
  if (reanalyze) editor.rateAnalysis = catalog.recipes.length > 0 ? analyzePlantRates(editor.plant, catalog.recipesById) : undefined;
  $("#legacy-repair-open").hidden = legacyFluidPorts(editor.plant, (id) => catalog.recipesById.get(id)).length === 0 && legacyFluidConstraints(editor.plant, (id) => catalog.recipesById.get(id)).length === 0;
  renderCanvas(canvasState());
  updateAnimationPlayback();
  renderSelectionUi();
  if (reanalyze) ui.summaries.render();
  const problems = editor.rateAnalysis?.issues ?? [];
  if (problems.length) setStatus(`${editor.rateAnalysis?.status}: ${problems[0]}`);
  else if (editor.rateAnalysis?.status === "underconstrained" && $("#status").textContent?.startsWith("invalid:")) setStatus("Rates are underconstrained");
}

export function updateCanvasAndSelectionView() {
  updateCanvasView(canvasState());
  positionSelectionUi();
}

export function scheduleDragRender(reanalyze = false) {
  pendingRenderAnalysis ||= reanalyze;
  if (scheduledDragRender !== undefined) return;
  scheduledDragRender = requestAnimationFrame(() => {
    scheduledDragRender = undefined;
    const shouldReanalyze = pendingRenderAnalysis;
    pendingRenderAnalysis = false;
    render(shouldReanalyze);
  });
}

export function scheduleNodeMoveRender(ids: string[]) {
  for (const id of ids) pendingMovedIds.add(id);
  if (scheduledNodeMoveFrame !== undefined) return;
  scheduledNodeMoveFrame = requestAnimationFrame(() => {
    scheduledNodeMoveFrame = undefined;
    const movedIds = [...pendingMovedIds];
    pendingMovedIds.clear();
    renderCanvasMovement(canvasState(), movedIds);
    positionSelectionUi();
  });
}

export function updateAnimationPlayback() {
  const pause = document.hidden || !document.hasFocus();
  document.querySelectorAll<SVGSVGElement>("svg").forEach((element) => {
    if (pause) element.pauseAnimations();
    else element.unpauseAnimations();
  });
}

export function iconState() {
  return { itemIcons: catalog.itemIcons, itemAnimations: catalog.itemAnimations, itemModelIds: catalog.itemModelIds, itemModels: catalog.itemModels, machineModelIds: catalog.machineModelIds, machineModels: catalog.machineModels, machineLayoutRules: catalog.machineLayoutRules };
}

export function canvasState(): CanvasState {
  return {
    ...iconState(), svg, world, interactionPreview, plant: editor.plant, recipesById: catalog.recipesById, rateAnalysis: editor.rateAnalysis, rateDisplayUnits: getRateDisplayUnits(), rateDisplayOverrides: editor.rateDisplayOverrides, positions: editor.positions, portOrder: editor.portOrder, view: interaction.view, selectedIds: interaction.selectedIds, selectedFlowIds: activeFlowIds(),
    pendingPort: interaction.pendingPort, previewPoint: interaction.previewPoint, reorderingPort: interaction.gesture?.kind === "port-reorder" ? interaction.gesture.port : undefined,
  };
}

export function fitView() {
  const fittedView = fitCanvasView(canvasState(), svg.getBoundingClientRect());
  if (!fittedView) return;
  interaction.view = fittedView;
  fittedScale = fittedView.scale;
  updateCanvasAndSelectionView();
}

export function zoomAt(factor: number, point: Point) {
  const scale = clampCanvasZoom(interaction.view.scale * factor, fittedScale);
  const worldPoint = { x: (point.x - interaction.view.x) / interaction.view.scale, y: (point.y - interaction.view.y) / interaction.view.scale };
  interaction.view = { scale, x: point.x - worldPoint.x * scale, y: point.y - worldPoint.y * scale }; updateCanvasAndSelectionView();
}

export function screenPoint(event: MouseEvent | WheelEvent): Point { const rect = svg.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }

export function toWorld(p: Point): Point { return { x: (p.x - interaction.view.x) / interaction.view.scale, y: (p.y - interaction.view.y) / interaction.view.scale }; }

export function center(): Point { return { x: svg.clientWidth / 2, y: svg.clientHeight / 2 }; }
