import { normalizeBlazeFuelSettings } from "../core/index.ts";
import type { PlantComponent, PlantQuantityRef, PortRef } from "../core/index.ts";
import { createConstraintUi } from "./constraints.ts";
import { createPickers } from "./pickers.ts";
import { renderMachineIcon, renderRecipePreview, renderResourceIcon } from "./canvas.ts";
import { getRateDisplayUnits } from "./rate-display.ts";
import { createPlantSummaries } from "./plant-summaries.ts";
import { createGestureFramework } from "./gestures.ts";
import { resetPlant, setMenuOpen } from "./editor-controls.ts";
import { nextId, setStatus } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import {
  addItemBoundary,
  deleteSelection,
  expandBoundary,
  insertPoolInConnection,
  mergeBoundaries,
  openBackgroundPicker,
  splitConnection,
} from "./editor-plant-edits.ts";
import {
  cancelNodeDrag,
  cancelPortLink,
  handlePort,
  startBoxSelect,
  startCanvasPan,
  startCanvasPinch,
  startComponentDuplicate,
  startComponentMove,
  startPortAction,
} from "./editor-pointer.ts";
import { canvasState, center, fitView, iconState, render, toWorld, zoomAt } from "./editor-render.ts";
import {
  deselectCanvas,
  openComponentPopover,
  openFlowPopover,
  positionSelectionUi,
  renderSelectionUi,
  selectAllNodes,
  selectConstraintOwner,
  selectFlow,
  selectTappedComponent,
  toggleSelectedSecondary,
} from "./editor-selection.ts";
import { catalog, editor, interaction } from "./editor-state.ts";
import { save } from "./editor-storage.ts";
import { copyPlantYaml, importPlantFromClipboard } from "./editor-transfer.ts";
import { restoreEdit } from "./editor-undo.ts";

export let ui: {
  summaries: ReturnType<typeof createPlantSummaries>;
  constraintUi: ReturnType<typeof createConstraintUi>;
  pickers: ReturnType<typeof createPickers>;
  gestureFramework: ReturnType<typeof createGestureFramework>;
};

export function initializeEditorServices() {
  const summaries = createPlantSummaries(document, () => ({
    plant: editor.plant,
    recipesById: catalog.recipesById,
    rateAnalysis: editor.rateAnalysis,
    machineLayoutRules: catalog.machineLayoutRules,
    rateDisplayUnits: getRateDisplayUnits(),
    rateDisplayOverrides: editor.rateDisplayOverrides,
    blazeFuel: editor.blazeFuel,
    renderResourceIcon: (resource, size) => renderResourceIcon(resource, iconState(), size),
    renderMachineIcon: (recipe, size) => renderMachineIcon(recipe, iconState(), size),
  }), positionSelectionUi, (next) => {
    editor.blazeFuel = normalizeBlazeFuelSettings(next);
    save();
    summaries.render();
    renderSelectionUi();
  });
  const constraintUi = createConstraintUi({
    getPlant: () => editor.plant,
    setPlant: (next) => { editor.plant = next; },
    getRecipe: (id) => catalog.recipesById.get(id),
    getRateDisplayOverrides: () => editor.rateDisplayOverrides,
    setRateDisplayOverride: (key, units) => {
      if (units) editor.rateDisplayOverrides[key] = units;
      else delete editor.rateDisplayOverrides[key];
      save();
    },
    save,
    render,
    setStatus,
    nextId,
    dispatchGesture: (target) => gestureFramework.dispatch("constraint.edit", target),
    closeDialog: () => gestureFramework.dispatch("dialog.close"),
  });
  const pickers = createPickers({
    getRecipes: () => catalog.recipes,
    getItems: () => catalog.knownItems,
    renderResourceIcon: (resource) => renderResourceIcon(resource, canvasState(), 28),
    renderRecipePreview: (recipe) => renderRecipePreview(recipe, canvasState()),
    addItem: addItemBoundary,
    setStatus,
  });
  const gestureFramework = createGestureFramework({
    "canvas.select-all": selectAllNodes,
    "canvas.undo": () => restoreEdit("undo"),
    "canvas.redo": () => restoreEdit("redo"),
    "selection.delete": deleteSelection,
    "canvas.cancel-link": cancelPortLink,
    "canvas.zoom": (payload: { factor?: number; point?: Point; event?: PointerEvent; points?: [Point, Point] }) => {
      if (payload.factor !== undefined && payload.point) zoomAt(payload.factor, payload.point);
      else if (payload.event && payload.points) startCanvasPinch(payload.event, payload.points);
    },
    "canvas.pan-middle": startCanvasPan,
    "background.pan": startCanvasPan,
    "background.deselect": deselectCanvas,
    "background.add-process": ({ location }: { location: Point }) => openBackgroundPicker(false, location),
    "background.add-item": ({ location }: { location: Point }) => openBackgroundPicker(true, location),
    "component.select": ({ component, point, ctrlKey, pointerType, wasSelected, wasPopoverOpen }: { component: PlantComponent; point: Point; ctrlKey: boolean; pointerType: string; wasSelected?: boolean; wasPopoverOpen?: boolean }) => selectTappedComponent(component, point, ctrlKey, pointerType, wasSelected, wasPopoverOpen),
    "component.edit": openComponentPopover,
    "component.move": startComponentMove,
    "component.cancel-drag": cancelNodeDrag,
    "component.duplicate": startComponentDuplicate,
    "component.box-select": startBoxSelect,
    "process.reorder-input-output": startPortAction,
    "port.connect": ({ port, touch }: { port: PortRef; touch: boolean }) => handlePort(port, touch),
    "boundary.expand": ({ component }: { component: Extract<PlantComponent, { kind: "supply" | "demand" }> }) => expandBoundary(component, false),
    "boundary.expand-reverse": ({ component }: { component: Extract<PlantComponent, { kind: "supply" | "demand" }> }) => expandBoundary(component, true),
    "boundary.merge": ({ sourceId, targetId }: { sourceId: string; targetId: string }) => mergeBoundaries(sourceId, targetId),
    "arrow.select": selectFlow,
    "arrow.edit": openFlowPopover,
    "arrow.insert-pool": ({ id, at }: { id: string; at: Point }) => insertPoolInConnection(id, at),
    "arrow.split": ({ id, at }: { id: string; at: Point }) => splitConnection(id, at),
    "selection.secondary": toggleSelectedSecondary,
    "controls.menu": ({ open }: { open: boolean }) => setMenuOpen(open),
    "controls.dismiss-menu": () => setMenuOpen(false),
    "controls.add-process": () => { setMenuOpen(false); openBackgroundPicker(false, toWorld(center())); },
    "controls.add-item": () => { setMenuOpen(false); openBackgroundPicker(true, toWorld(center())); },
    "controls.fit-view": () => { setMenuOpen(false); fitView(); },
    "controls.reset": resetPlant,
    "controls.export-full": () => { setMenuOpen(false); copyPlantYaml("full"); },
    "controls.export-graph": () => { setMenuOpen(false); copyPlantYaml("graph"); },
    "controls.import": importPlantFromClipboard,
    "constraint.edit": (target: PlantQuantityRef) => {
      interaction.selectionPopoverOpen = false;
      selectConstraintOwner(target);
      constraintUi.open(target);
    },
    "constraint.move-node": startComponentMove,
    "dialog.close": () => {
      const dialog = document.querySelector<HTMLDialogElement>("dialog[open]");
      if (dialog?.id === "constraint-editor") constraintUi.close();
      else dialog?.close();
    },
  });
  ui = { summaries, constraintUi, pickers, gestureFramework };
}

export function bindDialogCancellation() {
  document.querySelectorAll<HTMLButtonElement>("dialog button[value='cancel']").forEach((button) => {
    button.addEventListener("click", (event) => { event.preventDefault(); ui.gestureFramework.dispatch("dialog.close"); });
  });
}
