import {
  addPlantComponent,
  addPlantBoundaryAtPort,
  canAttachPlantResource,
  addPlantRecipe,
  addPlantRecipeAtPort,
  addPlantRecipeAtBoundary,
  analyzePlantRates,
  canonicalizePlantResources,
  collectRecipeItems,
  createPlant,
  createRecipeChainPlanner,
  defaultBlazeFuelSettings,
  deletePlantFlow,
  deletePlantSelection,
  duplicatePlantSelection,
  repairInvalidPlantSelfConnections,
  expandPlantBoundary,
  insertPoolInPlantConnection,
  loadBrowserRecipeCatalog,
  legacyFluidConstraints,
  legacyFluidPorts,
  mergePlantResourceComponents,
  normalizeBlazeFuelSettings,
  removeDisconnectedPlantBoundaries,
  recipesForPlantBoundary,
  recipeOutputPorts,
  resourceKey,
  resourcesMatch,
  repairLegacyFluidConstraint,
  repairLegacyFluidPort,
  parsePlantTransferYaml,
  plantTransferYaml,
  plantBlazeFuelSummary,
  plantProcessMetrics,
  splitPlantConnection,
  splitAndRepairLegacyFluidPort,
  setPlantConnectionChannels,
  setPlantConnectionSecondary,
  togglePlantConnection,
} from "../core/index.ts";
import type { Plant, PlantComponent, PlantConstraint, PlantQuantityRef, PlantTransferMode, PortRef, Resource } from "../core/index.ts";
import type { RecipeChainRoute, RecipeChainRules } from "../core/recipe-chain.ts";
import { loadBrowserItemModels } from "../recipe-queries.ts";
import { nbtContains } from "../resource-nbt.ts";
import type { Recipe } from "../recipes.ts";
import type { PlantRateAnalysis } from "../plant-analysis.ts";
import { createConstraintUi } from "./constraints.ts";
import { createPickers } from "./pickers.ts";
import { evaluateNumericExpression } from "./numeric-expression.ts";
import { canonicalizePortOrder, clampCanvasZoom, fitCanvasView, marqueeSelection, orderedPorts, portPoint, processGeometry, renderCanvas, renderCanvasInteractionPreview, renderCanvasMovement, renderMachineIcon, renderRecipePreview, renderResourceIcon, resolveCanvasPort, updateCanvasView, updateEdgeTooltip } from "./canvas.ts";
import type { CanvasState } from "./canvas.ts";
import { resourceDisplayName } from "./resource-name.ts";
import { flowWarningText, formatNumber, getRateDisplayUnits, pruneRateDisplayOverrides, rateUnitsFor, setRateDisplayUnits } from "./rate-display.ts";
import { createHistory } from "./history.ts";
import { createPlantSummaries, formatFuelRate } from "./plant-summaries.ts";
import { machineCountDisplay, quantityText, stressQuantity } from "./quantity-display.ts";
import { positionSelectionPopover } from "./selection-position.ts";
import { normalizeRateDisplayOverrides } from "../core/rate-units.ts";
import { cancelDrag, createGestureFramework, exceedsDragThreshold, HOLD_MS, isDoubleTap, isDraggingComponent, movedPositions, portGesture, gestureContextPath as resolveGestureContext } from "./gestures.ts";
import type { GestureContext, GestureModality, GestureState, Tap } from "./gestures.ts";
import type { ChainTargetRequest, ChainTargetResponse, ChainWorkerRequest } from "./recipe-chain-worker.ts";
import { potionMixName } from "./recipe-name.ts";

type Point = { x: number; y: number };
const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const svg = $("#plant-canvas");
const marquee = document.querySelector<SVGRectElement>("#marquee")!;
const world = $("#world");
const interactionPreview = $("#interaction-preview");
const menuToggle = $("#menu-toggle");
const menuItems = $("#canvas-menu-items");
const recipes: Recipe[] = [];
let recipesById = new Map<string, Recipe>();
let recipeCatalogLoaded = false;
let itemTags: Record<string, string[]> = {};
let fluidTags: Record<string, string[]> = {};
let itemAnimations: CanvasState["itemAnimations"] = {};
let itemModelIds: CanvasState["itemModelIds"] = {};
let itemModels: CanvasState["itemModels"] = {};
let machineModelIds: CanvasState["machineModelIds"] = {};
let machineModels: CanvasState["machineModels"] = {};
let machineLayoutRules: CanvasState["machineLayoutRules"] = { blockStep: 16, basinMethods: [], basinModel: "", heaterModels: {} };
let itemIcons: Record<string, string> = {};
let knownItems: Resource[] = [];
let chainPlanner: ReturnType<typeof createRecipeChainPlanner> | undefined;
let chainTarget: ChainTargetRequest & { route?: RecipeChainRoute; options?: Recipe[]; recipe?: Recipe } | undefined;
let chainRequestId = 0;
let chainWorker: Worker | undefined;
let chainRules = load<RecipeChainRules>("chain-rules", {});
let plant: Plant = loadPlant();
let rateAnalysis: PlantRateAnalysis | undefined;
let positions: Record<string, Point> = load("positions", {});
let portOrder: Record<string, { input?: string[]; output?: string[] }> = load("port-order", {});
let rateDisplayOverrides = normalizeRateDisplayOverrides(load("rate-display-overrides", {}));
let blazeFuel = normalizeBlazeFuelSettings(load("blaze-fuel", null));
const history = createHistory(editState());
let view = { x: 0, y: 0, scale: 1 };
let fittedScale = view.scale;
let scheduledDragRender: number | undefined;
let pendingRenderAnalysis = false;
let scheduledNodeMoveFrame: number | undefined;
let pendingMovedIds = new Set<string>();
let selected = "";
let selectedIds = new Set<string>();
let selectedFlowIds = new Set<string>();
let selectionPopoverOpen = false;
const emptyFlowSelection: ReadonlySet<string> = new Set();
let pendingPort: { componentId: string; direction: "input" | "output"; resource: Resource } | undefined;
let previewPoint: Point | undefined;
let lastTap: Tap | undefined;
const pointers = new Map<number, Point>();
let gesture: { kind: "pan" | "move" | "duplicate" | "pending" | "pinch" | "box-select" | "link" | "reorder-or-link" | "port-reorder" | "flow"; id?: string; ids?: string[]; origins?: Record<string, Point>; port?: PortRef; pointerType?: string; button?: number; start: Point; origin: Point; timer?: number; moved?: boolean; background?: boolean; duplicated?: boolean; wasSelected?: boolean; wasPopoverOpen?: boolean; pinchDistance?: number; pinchScale?: number; constraintTarget?: PlantQuantityRef; initialPlant?: Plant; initialPositions?: Record<string, Point>; initialPortOrder?: typeof portOrder; initialSelected?: string; initialSelectedIds?: string[] } | undefined;

let dispatchGesture!: (id: string, payload?: unknown) => void;
const summaries = createPlantSummaries(document, () => ({
  plant, recipesById, rateAnalysis, machineLayoutRules, rateDisplayUnits: getRateDisplayUnits(), rateDisplayOverrides, blazeFuel,
  renderResourceIcon: (resource, size) => renderResourceIcon(resource, iconState(), size),
  renderMachineIcon: (recipe, size) => renderMachineIcon(recipe, iconState(), size),
}), positionSelectionUi, (next) => {
  blazeFuel = normalizeBlazeFuelSettings(next);
  save();
  summaries.render();
  renderSelectionUi();
});
const constraintUi = createConstraintUi({
  getPlant: () => plant,
  setPlant: (next) => { plant = next; },
  getRecipe: (id) => recipesById.get(id),
  getRateDisplayOverrides: () => rateDisplayOverrides,
  setRateDisplayOverride: (key, units) => {
    if (units) rateDisplayOverrides[key] = units;
    else delete rateDisplayOverrides[key];
    save();
  },
  save,
  render,
  setStatus,
  nextId,
  dispatchGesture: (target) => dispatchGesture("constraint.edit", target),
  closeDialog: () => dispatchGesture("dialog.close"),
});
const pickers = createPickers({
  getRecipes: () => recipes,
  getItems: () => knownItems,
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
    selectionPopoverOpen = false;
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
dispatchGesture = (id, payload) => gestureFramework.dispatch(id, payload);
new MutationObserver(() => updateGestureHelp()).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
new ResizeObserver(positionSelectionUi).observe($("#selection-info"), { box: "border-box" });
document.querySelectorAll<HTMLButtonElement>("dialog button[value='cancel']").forEach((button) => {
  button.addEventListener("click", (event) => { event.preventDefault(); gestureFramework.dispatch("dialog.close"); });
});
let helpPath: GestureContext[] = ["background", "canvas"];
let helpModality: GestureModality = matchMedia("(pointer: coarse)").matches ? "touch" : "mouse";
let helpPointer: Point | undefined;
let lastGestureHelpMarkup = "";

const loadingRecipes = "Loading recipes…";
setStatus(loadingRecipes);
loadBrowserRecipeCatalog().then((catalog) => {
  recipes.push(...catalog.recipes);
  itemTags = catalog.itemTags;
  fluidTags = catalog.fluidTags;
  itemIcons = catalog.itemIcons;
  itemAnimations = catalog.itemAnimations;
  itemModelIds = catalog.itemModelIds;
  machineModelIds = catalog.machineModelIds;
  machineModels = catalog.machineModels;
  machineLayoutRules = catalog.machineLayoutRules;
  knownItems = collectRecipeItems(recipes, itemTags, fluidTags);
  recipesById = new Map(recipes.map((recipe) => [recipe.id, recipe]));
  chainPlanner = createRecipeChainPlanner(recipes);
  $("#plan-chain").disabled = false;
  plant = canonicalizePlantResources(plant, itemTags, fluidTags);
  portOrder = canonicalizePortOrder(portOrder, itemTags, fluidTags);
  recipeCatalogLoaded = true;
  repairInvalidSelfConnections();
  persist();
  history.rebase(editState());
  fitView();
  if ($("#status").textContent === loadingRecipes) setStatus("Ready");
  render();
  void loadBrowserItemModels().then((models) => {
    if (!models) return;
    itemModels = models;
    renderCanvas(canvasState());
    updateAnimationPlayback();
  });
}).catch(() => setStatus("Could not load the generated recipe catalog; run make build"));

menuToggle.addEventListener("click", () => gestureFramework.dispatch("controls.menu", { open: menuItems.hidden }));
function updatePointerGestureHelp(event: PointerEvent) {
  helpPointer = { x: event.clientX, y: event.clientY };
  updateGestureHelp(document.elementFromPoint(event.clientX, event.clientY), event.pointerType === "touch" ? "touch" : "mouse");
}
for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) {
  document.addEventListener(type, updatePointerGestureHelp, { passive: true });
}
const tagPreview = $("#tag-preview");
let tagPreviewIdentity = "";
let tagPreviewHideTimer = 0;
document.addEventListener("pointerover", (event) => {
  const target = (event.target as Element).closest<HTMLElement>("[data-tag-alternatives]");
  if (!target) return;
  window.clearTimeout(tagPreviewHideTimer);
  const tagId = target.dataset.tagId;
  const type = target.dataset.tagType === "fluid" ? "fluid" : "item";
  let alternatives: unknown;
  try { alternatives = JSON.parse(target.dataset.tagAlternatives ?? "[]"); } catch { return; }
  if (!tagId || !Array.isArray(alternatives) || !alternatives.every((id) => typeof id === "string")) return;
  const identity = `${type}:${tagId}:${alternatives.join("|")}`;
  if (identity !== tagPreviewIdentity) {
    tagPreviewIdentity = identity;
    tagPreview.innerHTML = `<strong class="tag-preview-title">${escapeHtml(tagId)} · ${alternatives.length} matching resources</strong><div class="tag-preview-items">${alternatives.map((id) => {
      const resource = { type, id } as Resource;
      const icon = renderResourceIcon(resource, canvasState(), 28);
      return `<span class="tag-preview-item" title="${escapeHtml(id)}"><span class="tag-preview-icon">${icon ? `<svg viewBox="0 0 28 28">${icon}</svg>` : `<span class="tag-preview-fallback">${escapeHtml(tagFallback(id))}</span>`}</span><span>${escapeHtml(id)}</span></span>`;
    }).join("")}</div>`;
  }
  if (!tagPreview.matches(":popover-open")) tagPreview.showPopover();
  tagPreview.setAttribute("aria-hidden", "false");
  positionTagPreview(event);
});
document.addEventListener("pointermove", (event) => {
  if (tagPreview.matches(":popover-open")) positionTagPreview(event);
});
document.addEventListener("pointerout", (event) => {
  const target = (event.target as Element).closest<HTMLElement>("[data-tag-alternatives]");
  if (!target) return;
  if (event.relatedTarget instanceof Element && target.contains(event.relatedTarget)) return;
  window.clearTimeout(tagPreviewHideTimer);
  tagPreviewHideTimer = window.setTimeout(() => {
    if (tagPreview.matches(":popover-open")) tagPreview.hidePopover();
    tagPreview.setAttribute("aria-hidden", "true");
    tagPreviewIdentity = "";
  }, 80);
});
document.addEventListener("pointerdown", (event) => {
  if (!(event.target as Element).closest(".canvas-menu") && !menuItems.hidden) gestureFramework.dispatch("controls.dismiss-menu");
});
document.addEventListener("visibilitychange", updateAnimationPlayback);
window.addEventListener("blur", updateAnimationPlayback);
window.addEventListener("focus", updateAnimationPlayback);
updateAnimationPlayback();
$("#fit-view").addEventListener("click", () => gestureFramework.dispatch("controls.fit-view"));
$("#add-process").addEventListener("click", () => gestureFramework.dispatch("controls.add-process"));
$("#add-item").addEventListener("click", () => gestureFramework.dispatch("controls.add-item"));
$("#plan-chain").addEventListener("click", () => pickers.openTargetPicker(configureChain));
$("#chain-target-recipe").addEventListener("click", () => {
  const request = chainTarget;
  if (!request?.options?.length) return;
  pickers.openRecipePicker(`Produce ${short(request.target.id)} · Plan chain`, request.options, (recipe) => {
    request.recipe = recipe;
    renderChainRecipeChoice();
  });
});
$("#chain-recipe-automatic").addEventListener("click", () => {
  if (!chainTarget) return;
  chainTarget.recipe = undefined;
  renderChainRecipeChoice();
  $("#chain-target-recipe").focus();
});
$("#chain-target-close").addEventListener("click", () => $("#chain-target").close());
$("#chain-prefer-route").addEventListener("click", () => {
  if (!chainTarget) return;
  const recipeId = chainRecipeChoice();
  if (!recipeId) return;
  const key = resourceKey(chainTarget.target);
  updateChainRule(key, chainRules[key] === recipeId ? undefined : recipeId);
  refreshChainRules();
});
$("#chain-stop-item").addEventListener("click", () => {
  if (!chainTarget) return;
  const key = resourceKey(chainTarget.target);
  updateChainRule(key, chainRules[key] === null ? undefined : null);
  refreshChainRules();
});
$("#chain-rule-list").addEventListener("click", (event) => {
  const key = (event.target as Element).closest<HTMLButtonElement>("[data-remove-chain-rule]")?.dataset.removeChainRule;
  if (!key) return;
  updateChainRule(key, undefined);
  refreshChainRules(true);
});
$<HTMLDialogElement>("#chain-target").addEventListener("close", (event) => {
  if (!(event.currentTarget as HTMLDialogElement).open) chainTarget = undefined;
});
$("#chain-target-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!chainTarget?.route || !chainPlanner) return;
  try {
    const rate = evaluateNumericExpression($("#chain-target-rate").value);
    const chain = chainPlanner.build(chainTarget.target, rate, nextId, chainTarget.recipe?.id, chainTarget.route, chainRules);
    const right = Math.max(0, ...plant.components.map(({ id }) => positions[id]?.x ?? 0));
    const depth = Math.max(...chain.depths.values());
    const origin = { x: plant.components.length ? right + (depth + 1) * 460 : 0, y: 0 };
    placeChain(chain.plant.components, chain.depths, origin, chain.targetId);
    plant = {
      ...plant,
      components: [...plant.components, ...chain.plant.components],
      connections: [...plant.connections, ...chain.plant.connections],
      constraints: [...plant.constraints, ...chain.plant.constraints],
    };
    $("#chain-target").close();
    const searchLimit = chain.searchLimitedInputs.length
      ? ` · Automatic recipe search limit reached at ${chain.searchLimitedInputs.join(", ")} (unexpanded inputs)`
      : "";
    finishChainEdit(chain.cycleInputs, `Recipe chain expanded${searchLimit}`);
  } catch (error) {
    const message = $("#chain-target-error");
    message.textContent = error instanceof Error ? error.message : "Could not expand chain";
    message.hidden = false;
  }
});
$("#reset-plant").addEventListener("click", () => gestureFramework.dispatch("controls.reset"));
$("#export-full").addEventListener("click", () => gestureFramework.dispatch("controls.export-full"));
$("#export-graph").addEventListener("click", () => gestureFramework.dispatch("controls.export-graph"));
$("#import-plant").addEventListener("click", () => gestureFramework.dispatch("controls.import"));
$("#delete-selected").addEventListener("click", () => gestureFramework.dispatch("selection.delete"));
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
    openRecipeSwap(selected);
    return;
  }
  if (action === "prefer-route" || action === "stop-expanding") {
    editSelectedChainRule(action);
    return;
  }
  if (action === "produce" || action === "use") {
    const component = plant.components.find(({ id }) => id === selected);
    if (component?.kind !== "supply" && component?.kind !== "demand") return;
    gestureFramework.dispatch((action === "produce") === (component.kind === "supply") ? "boundary.expand" : "boundary.expand-reverse", { component });
    return;
  }
  const connection = plant.connections.find(({ id }) => id === selected);
  if (!connection) return;
  if (action === "secondary") gestureFramework.dispatch("selection.secondary", connection);
  else {
    const path = world.querySelector<SVGPathElement>(`[data-edge="${CSS.escape(connection.id)}"] .edge-hit`);
    if (path) gestureFramework.dispatch(action === "insert-pool" ? "arrow.insert-pool" : "arrow.split", { id: connection.id, at: path.getPointAtLength(path.getTotalLength() / 2) });
  }
});

$("#legacy-repair-open").addEventListener("click", () => { renderLegacyRepair(); $("#legacy-repair").showModal(); });
$("#legacy-repair-close").addEventListener("click", () => $("#legacy-repair").close());
$("#legacy-repair-options").addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLButtonElement>("[data-legacy-port]");
  if (!button) return;
  const findRecipe = (id: string) => recipesById.get(id);
  const isConstraint = button.dataset.legacyKind === "constraint";
  const entries = isConstraint ? legacyFluidConstraints(plant, findRecipe) : legacyFluidPorts(plant, findRecipe);
  const entry = entries[Number(button.dataset.legacyPort)];
  const candidate = entry?.candidates[Number(button.dataset.legacyCandidate)];
  if (!entry || !candidate) return;
  try {
    if (button.dataset.legacySplit && "connectionId" in entry) {
      const edge = plant.connections.find(({ id }) => id === entry.connectionId)!;
      const otherId = entry.port.direction === "input" ? edge.from.componentId : edge.to.componentId;
      const id = nextId("fluid-repair");
      plant = splitAndRepairLegacyFluidPort(plant, entry.connectionId, entry.port.direction, candidate, id, findRecipe);
      const original = positions[otherId] ?? { x: 0, y: 0 };
      positions[id] = { x: original.x + 90, y: original.y + 90 };
    } else {
      plant = isConstraint && "constraintId" in entry
        ? repairLegacyFluidConstraint(plant, entry.constraintId, candidate, findRecipe)
        : "connectionId" in entry ? repairLegacyFluidPort(plant, entry.connectionId, entry.port.direction, candidate, findRecipe) : plant;
    }
    save(); render(); renderLegacyRepair();
  } catch (error) {
    $("#legacy-repair-error").textContent = error instanceof Error ? error.message : "Could not repair this connection";
    $("#legacy-repair-error").hidden = false;
  }
});

function renderLegacyRepair() {
  const ports = legacyFluidPorts(plant, (id) => recipesById.get(id));
  const constraints = legacyFluidConstraints(plant, (id) => recipesById.get(id));
  $("#legacy-repair-error").hidden = true;
  const renderEntry = (entry: { port: PortRef; candidates: Resource[] }, index: number, kind: string, id: string) => {
    const edge = kind === "connection" ? plant.connections.find((item) => item.id === id) : undefined;
    const otherId = edge && (entry.port.direction === "input" ? edge.from.componentId : edge.to.componentId);
    const other = plant.components.find((component) => component.id === otherId);
    const shared = other && other.kind !== "process" && plant.connections.filter((item) => item.from.componentId === otherId || item.to.componentId === otherId).length > 1;
    return `<section><p>${escapeHtml(kind)} ${escapeHtml(id)} · ${escapeHtml(entry.port.componentId)} ${entry.port.direction} · ${escapeHtml(entry.port.resource.id)}</p>${shared ? "<p>Shared resource: splitting creates a separate source, sink, or pool for this flow. Existing resource constraints stay with the original.</p>" : ""}${entry.candidates.map((candidate, candidateIndex) => `<button type="button" data-legacy-kind="${kind}" data-legacy-port="${index}" data-legacy-candidate="${candidateIndex}" ${shared ? 'data-legacy-split="true"' : ""}>${shared ? "Split and use " : ""}${escapeHtml(candidate.nbt ? JSON.stringify(candidate.nbt) : candidate.id)}</button>`).join(" ")}</section>`;
  };
  $("#legacy-repair-options").innerHTML = ports.map((entry, index) => renderEntry(entry, index, "connection", entry.connectionId)).join("") + constraints.map((entry, index) => renderEntry(entry, index, "constraint", entry.constraintId)).join("") || "<p>No unresolved fluid ports remain.</p>";
}
window.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement | null;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing && !isTextEntry(target) && (key === "z" || key === "y")) {
    event.preventDefault();
    gestureFramework.dispatch(key === "y" || event.shiftKey ? "canvas.redo" : "canvas.undo");
    return;
  }
  if (document.querySelector("dialog[open]")) {
    if (event.key === "Escape") { event.preventDefault(); gestureFramework.dispatch("dialog.close"); }
    return;
  }
  if (event.key === "Escape") {
    if (!menuItems.hidden) { event.preventDefault(); gestureFramework.dispatch("controls.dismiss-menu"); menuToggle.focus(); return; }
    if (gesture?.kind === "move" || gesture?.kind === "duplicate") {
      event.preventDefault(); gestureFramework.dispatch("component.cancel-drag"); return;
    }
    if (pendingPort) { event.preventDefault(); gestureFramework.dispatch("canvas.cancel-link"); return; }
    if (selectionPopoverOpen) { event.preventDefault(); closeSelectionPopover(); return; }
    if (selected || selectedIds.size) { event.preventDefault(); dismissSelection(); return; }
    if (summaries.close()) { event.preventDefault(); return; }
  }
  if (target?.closest(".plant-summaries")) return;
  if ((event.key === "Enter" || event.key === " ") && target?.matches("[data-edge], g[data-component]")) {
    event.preventDefault();
    if (target.dataset.edge !== undefined) gestureFramework.dispatch("arrow.select", { id: target.dataset.edge, focus: true, additive: event.ctrlKey || event.metaKey });
    else if (target.dataset.component !== undefined) {
      selectionPopoverOpen = false;
      selected = target.dataset.component; selectedIds = new Set([selected]); lastTap = undefined;
      render();
      world.querySelector<SVGGElement>(`g[data-component="${CSS.escape(selected)}"]`)?.focus();
    }
    return;
  }
  const formEntry = isTextEntry(target) || target?.tagName === "SELECT";
  if ((event.ctrlKey || event.metaKey) && key === "a" && !event.altKey && !formEntry) {
    event.preventDefault();
    gestureFramework.dispatch("canvas.select-all");
    return;
  }
  if (event.key !== "Delete" && event.key !== "Backspace") return;
  if (formEntry) return;
  if (selectedIds.size === 0 && activeFlowIds().size === 0) return;
  event.preventDefault(); gestureFramework.dispatch("selection.delete");
});
$("#plant-canvas").addEventListener("pointerdown", pointerDown);
$("#plant-canvas").addEventListener("pointermove", pointerMove);
$("#plant-canvas").addEventListener("pointerup", pointerUp);
$("#plant-canvas").addEventListener("pointercancel", pointerCancel);
$("#plant-canvas").addEventListener("contextmenu", (event) => {
  const target = (event.target as Element).closest<SVGElement>("g[data-component], [data-edge]");
  if (!target) return;
  event.preventDefault();
  if ((event as PointerEvent).pointerType === "touch" || gesture?.pointerType && gesture.pointerType !== "mouse") return;
  if (target.dataset.edge !== undefined) {
    if (event.shiftKey || event.ctrlKey) gestureFramework.dispatch("arrow.split", { id: target.dataset.edge, at: toWorld(screenPoint(event)) });
    else gestureFramework.dispatch("arrow.edit", { id: target.dataset.edge });
    return;
  }
  if (target.dataset.component !== undefined) {
    lastTap = undefined;
    gestureFramework.dispatch("component.edit", { id: target.dataset.component });
  }
});
$("#plant-canvas").addEventListener("wheel", (event) => {
  event.preventDefault(); gestureFramework.dispatch("canvas.zoom", { factor: event.deltaY < 0 ? 1.1 : 1 / 1.1, point: screenPoint(event) });
}, { passive: false });
window.addEventListener("resize", render);

function addRecipe(recipe: Recipe, position: Point) {
  const pending = pendingPort;
  const result = pending
    ? addPlantRecipeAtPort(plant, recipe, pending, {
      createId: nextId,
      resourcesMatch: (a, b) => resourcesMatch(a, b, itemTags, fluidTags),
      findRecipe: (id) => recipesById.get(id),
    })
    : addPlantRecipe(plant, recipe, nextId);
  plant = result.plant;
  if (pending) { pendingPort = undefined; previewPoint = undefined; }
  positions[result.processId] = position;
  placeRecipeBoundaries(result.createdComponents, result.processId, position);
  selectionPopoverOpen = false;
  selected = result.processId; selectedIds.clear(); selectedIds.add(result.processId); save(); render(); setStatus(pending ? "Process added and connected" : "Process added");
}

function expandBoundary(component: Extract<PlantComponent, { kind: "supply" | "demand" }>, ctrlKey = false) {
  if (!recipeCatalogLoaded) return;
  const matchResource = (a: Resource, b: Resource) => resourcesMatch(a, b, itemTags, fluidTags);
  const action = component.kind === "supply"
    ? (ctrlKey ? "use" : "produce")
    : (ctrlKey ? "produce" : "use");
  const outputMatches = (resource: Resource) => component.kind === "demand"
    ? resourceKey(resource) === resourceKey(component.resource)
    : matchResource(resource, component.resource) && nbtContains(resource.nbt, component.resource.nbt) && plant.connections.filter((edge) => edge.from.componentId === component.id)
      .every((edge) => canAttachPlantResource(plant, resource, edge.to, (id) => recipesById.get(id)));
  const matchingRecipes = recipesForPlantBoundary(recipes, component, matchResource, action, outputMatches);
  const title = `${action[0].toUpperCase()}${action.slice(1)} ${short(component.resource.id)}`;
  pickers.openRecipePicker(title, matchingRecipes, (recipe) => {
    const oldPosition = positions[component.id] ?? { x: 0, y: 0 };
    const result = ctrlKey
      ? addPlantRecipeAtBoundary(plant, component.id, recipe, { createId: nextId, resourcesMatch: matchResource })
      : expandPlantBoundary(plant, component.id, recipe, { createId: nextId, resourcesMatch: matchResource, findRecipe: (id) => recipesById.get(id) });
    plant = result.plant;
    for (const id of "removedComponentIds" in result ? result.removedComponentIds : []) delete positions[id];
    const position = { x: oldPosition.x + (component.kind === "supply" ? (ctrlKey ? 260 : -260) : (ctrlKey ? -260 : 260)), y: oldPosition.y };
    positions[result.processId] = position;
    placeRecipeBoundaries(result.createdComponents, result.processId, position);
    selectionPopoverOpen = false;
    selected = result.processId; selectedIds.clear(); selectedIds.add(result.processId);
    save(); render();
  });
}

function placeRecipeBoundaries(components: PlantComponent[], processId: string, position: Point) {
  let inputIndex = 0, outputIndex = 0;
  for (const component of components) {
    if (component.kind === "supply") positions[component.id] = { x: position.x - 210, y: position.y + inputIndex++ * 92 };
    else if (component.kind === "demand") positions[component.id] = { x: position.x + 360, y: position.y + outputIndex++ * 92 };
  }
}

function configureChain(target: Resource) {
  $("#chain-target-item").innerHTML = `${chainRuleIcon(target, 28)}<span>${escapeHtml(resourceDisplayName(target))}</span>`;
  $("#chain-target-rate-label").textContent = `Target rate (${target.type === "fluid" ? "mB" : "items"}/min)`;
  $("#chain-target").showModal();
  requestChainOptions(target);
  $("#chain-target-rate").focus();
  $("#chain-target-rate").select();
}

function requestChainOptions(target: Resource, recipe?: Recipe) {
  const request: ChainTargetRequest = { id: ++chainRequestId, target, rules: chainRules };
  chainTarget = { ...request, recipe };
  $<HTMLButtonElement>("#chain-target-form button[type=submit]").disabled = true;
  $("#chain-target-error").hidden = true;
  renderChainRecipeChoice();
  try {
    if (!chainWorker) {
      chainWorker = new Worker(new URL("build/recipe-chain-worker.js", document.baseURI), { type: "module" });
      chainWorker.onmessage = ({ data }: MessageEvent<ChainTargetResponse>) => {
        if (data.id !== chainTarget?.id || !$<HTMLDialogElement>("#chain-target").open) return;
        if ("error" in data) {
          showChainOptionsError(data.error);
          return;
        }
        chainTarget.route = data.route;
        chainTarget.options = data.options.flatMap(({ id }) => {
          const recipe = recipesById.get(id);
          return recipe ? [recipe] : [];
        });
        if (chainTarget.recipe && !chainTarget.options.includes(chainTarget.recipe)) chainTarget.recipe = undefined;
        renderChainRecipeChoice();
        $<HTMLButtonElement>("#chain-target-form button[type=submit]").disabled = false;
      };
      chainWorker.onerror = () => {
        chainWorker?.terminate();
        chainWorker = undefined;
        showChainOptionsError("Could not start automatic recipe planning");
      };
      chainWorker.postMessage({ recipes } satisfies ChainWorkerRequest);
    }
    chainWorker.postMessage(request);
  } catch {
    showChainOptionsError("Could not start automatic recipe planning");
  }
}

function chainRecipeChoice() {
  return chainTarget?.recipe?.id ?? chainTarget?.route?.production?.producer.recipe.id;
}

function chainRuleIcon(resource: Resource, size: number) {
  const icon = renderResourceIcon(resource, iconState(), size);
  return icon ? `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${icon}</svg>` : "";
}

function renderChainRuleActions() {
  if (!chainTarget) return;
  const rule = chainRules[resourceKey(chainTarget.target)];
  const recipe = chainRecipeChoice();
  const prefer = $<HTMLButtonElement>("#chain-prefer-route");
  prefer.disabled = !chainTarget.route || !recipe;
  prefer.setAttribute("aria-pressed", String(recipe !== undefined && rule === recipe));
  $("#chain-stop-item").setAttribute("aria-pressed", String(rule === null));
  const entries = Object.entries(chainRules);
  $("#chain-saved-rules").hidden = !entries.length;
  $("#chain-rule-count").textContent = `Route rules (${entries.length})`;
  const items = new Map(knownItems.map((item) => [resourceKey(item), item]));
  $("#chain-rule-list").innerHTML = entries.map(([key, recipeId]) => {
    const item = items.get(key);
    const icon = item && chainRuleIcon(item, 24);
    const name = key.slice(key.indexOf(":") + 1);
    return `<li><div class="chain-rule-item">${icon ?? ""}<span>${escapeHtml(name)}<small>${recipeId === null ? "Raw input" : escapeHtml(recipeId)}</small></span></div><button type="button" data-remove-chain-rule="${escapeHtml(key)}" aria-label="Remove rule for ${escapeHtml(name)}">Remove</button></li>`;
  }).join("");
}

function updateChainRule(key: string, rule: string | null | undefined) {
  const next = { ...chainRules };
  if (rule === undefined) delete next[key];
  else next[key] = rule;
  chainRules = next;
}

function refreshChainRules(keepRecipeChoice = false) {
  save();
  if (chainTarget) requestChainOptions(chainTarget.target, keepRecipeChoice ? chainTarget.recipe : undefined);
}

function renderChainRecipeChoice() {
  if (!chainTarget) return;
  const automatic = chainTarget.route?.production?.producer.recipe.id;
  const chosen = chainTarget.recipe;
  const rule = chainRules[resourceKey(chainTarget.target)];
  const description = chosen ? potionMixName(chosen.id) ?? chosen.id : !chainTarget.route ? "Finding recipes…" :
    automatic ? `${rule === automatic ? "Preferred" : "Automatic"} · ${potionMixName(automatic) ?? automatic}`
      : rule === null ? "Stopped · use as a raw input" : "Automatic · use as a raw input";
  $("#chain-recipe-description").textContent = description;
  const button = $<HTMLButtonElement>("#chain-target-recipe");
  button.disabled = !chainTarget.options?.length;
  button.textContent = chosen ? "Change recipe…" : "Choose recipe…";
  $("#chain-recipe-automatic").hidden = !chosen;
  renderChainRuleActions();
}

function showChainOptionsError(error: string) {
  if (!$<HTMLDialogElement>("#chain-target").open) return;
  $("#chain-recipe-description").textContent = "Recipes unavailable";
  const message = $("#chain-target-error");
  message.textContent = error;
  message.hidden = false;
}

function openRecipeSwap(processId: string) {
  const planner = chainPlanner;
  const options = planner?.swapOptions(plant, processId);
  if (!planner || !options || "reason" in options) return;
  pickers.openRecipePicker(`Swap recipe for ${short(options.resource.id)}`, options.recipes, (recipe) => {
    const chain = planner.swap(plant, processId, recipe.id, nextId, chainRules);
    applyChainReplacement(processId, chain, "Recipe swapped and upstream branch rebuilt");
  });
}

function editSelectedChainRule(action: "prefer-route" | "stop-expanding") {
  const planner = chainPlanner;
  const component = plant.components.find(({ id }) => id === selected);
  if (!planner || component?.kind !== "process") return;
  const output = singlePrimaryOutput(component.id);
  if (!output) return;
  const key = resourceKey(output.from.resource);
  if (action === "prefer-route") {
    const clear = chainRules[key] === component.recipeId;
    updateChainRule(key, clear ? undefined : component.recipeId);
    save();
    render(false);
    setStatus(clear ? "Preferred recipe cleared" : `Preferred recipe saved for ${short(output.from.resource.id)}`);
    return;
  }
  try {
    const chain = planner.stop(plant, component.id, nextId);
    updateChainRule(key, null);
    applyChainReplacement(component.id, chain, `Stopped at ${short(output.from.resource.id)} · Raw input`);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not stop this branch");
  }
}

function singlePrimaryOutput(processId: string) {
  const outlets = plant.connections.filter(({ from, secondary }) => from.componentId === processId && !secondary);
  return outlets.length === 1 ? outlets[0] : undefined;
}

function applyChainReplacement(processId: string, chain: ReturnType<NonNullable<typeof chainPlanner>["swap"]>, message: string) {
  const origin = positions[processId] ?? { x: 0, y: 0 };
  for (const id of chain.removedComponentIds) {
    delete positions[id];
    delete portOrder[id];
  }
  placeChain(chain.plant.components, chain.depths, origin);
  plant = chain.plant;
  finishChainEdit(chain.cycleInputs, message, chain.rootId);
}

function placeChain(components: PlantComponent[], depths: Map<string, number>, origin: Point, targetId?: string) {
  const byId = new Map(components.map((component) => [component.id, component]));
  const bottoms = new Map<number, number>();
  const height = (component?: PlantComponent) => {
    const recipe = component?.kind === "process" ? recipesById.get(component.recipeId) : undefined;
    return recipe ? processGeometry(short(recipe.id), Math.max(recipe.inputs.length, recipeOutputPorts(recipe).length)).height : 72;
  };
  const occupied = plant.components.flatMap((component) => positions[component.id]
    ? [{ ...positions[component.id], height: height(component) }] : []);
  const place = (id: string, depth: number) => {
    const x = origin.x - depth * 460;
    const nodeHeight = height(byId.get(id));
    let y = bottoms.get(depth) ?? origin.y + (nodeHeight === 72 ? 62 : 0);
    if (depth !== 0 || bottoms.has(depth)) {
      for (const box of occupied.filter((box) => Math.abs(box.x - x) < 350).sort((a, b) => a.y - b.y)) {
        if (y + nodeHeight + 30 > box.y && y < box.y + box.height + 30) y = box.y + box.height + 30;
      }
    }
    positions[id] = { x, y };
    bottoms.set(depth, y + nodeHeight + 46);
  };
  if (targetId) place(targetId, -1);
  for (const [id, depth] of depths) if (id !== targetId) place(id, depth);
}

function finishChainEdit(cycleInputs: string[], message: string, processId?: string) {
  selectionPopoverOpen = false;
  selected = processId ?? "";
  selectedIds = new Set(processId ? [processId] : []);
  selectedFlowIds.clear();
  pendingPort = undefined;
  previewPoint = undefined;
  save();
  fitView();
  setStatus(cycleInputs.length ? `${message} · Cycle stopped at ${cycleInputs.join(", ")} (raw input)` : message);
  render();
}

function render(reanalyze = true) {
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
  if (reanalyze) rateAnalysis = recipes.length > 0 ? analyzePlantRates(plant, recipesById) : undefined;
  $("#legacy-repair-open").hidden = legacyFluidPorts(plant, (id) => recipesById.get(id)).length === 0 && legacyFluidConstraints(plant, (id) => recipesById.get(id)).length === 0;
  renderCanvas(canvasState());
  updateAnimationPlayback();
  renderSelectionUi();
  if (reanalyze) summaries.render();
  const problems = rateAnalysis?.issues ?? [];
  if (problems.length) setStatus(`${rateAnalysis?.status}: ${problems[0]}`);
  else if (rateAnalysis?.status === "underconstrained" && $("#status").textContent?.startsWith("invalid:")) setStatus("Rates are underconstrained");
}

function renderSelectionUi() {
  const components = new Map(plant.components.map((component) => [component.id, component]));
  const picked = selectedIds.has(selected) ? components.get(selected) : undefined;
  const flows = selectedConnections();
  const pickedConnection = flows.length === 1 ? flows[0] : undefined;
  $("#selection-kind").textContent = selectedIds.size > 1 || flows.length > 1 ? "Bulk edit" : pickedConnection ? "Flow"
    : picked?.kind === "process" ? "Process" : picked?.kind === "supply" ? "Infinite input"
      : picked?.kind === "demand" ? "Infinite output" : picked ? "Storage pool" : "";
  $("#delete-selected").textContent = flows.length > 1 ? "Delete flows" : pickedConnection ? "Delete flow" : "Delete";
  $("#selection-label").textContent = flows.length > 1 ? `${flows.length} flows selected` : selectedIds.size > 1 ? `${selectedIds.size} nodes selected` : picked
    ? short(picked.kind === "process" ? picked.recipeId : picked.resource.id)
    : pickedConnection ? short(pickedConnection.from.resource.id) : "";
  const metrics = picked?.kind === "process" && selectedIds.size === 1
    ? plantProcessMetrics(plant, picked.id, recipesById.get(picked.recipeId), rateAnalysis) : undefined;
  const selectedStress = picked && metrics ? stressQuantity(plant, picked.id, metrics, machineCountDisplay(plant, picked.id, metrics).quantity) : undefined;
  $("#selection-controls").innerHTML = flows.length ? constraintUi.flowControls(flows)
    : constraintUi.controlsFor(plant.components.filter(({ id }) => selectedIds.has(id)), selectedStress);
  if (pickedConnection) {
    const entry = rateAnalysis?.connectionRates.find(({ connectionId }) => connectionId === pickedConnection.id);
    const required = entry?.requiredChannels;
    const automatic = required === undefined ? "Auto (rate unresolved)" : !Number.isFinite(required) ? "Auto (no capacity)"
      : `Auto (${entry?.rate.state === "underconstrained" ? "≥" : ""}${formatNumber(required)})`;
    $("#selection-controls").innerHTML += `<form class="selection-field" data-flow-channels>
      <label><span>Channel cap<small>${automatic}</small></span><input aria-label="Channel cap" type="number" min="1" step="1" required value="${pickedConnection.channels ?? ""}" placeholder="Auto"></label>
      <button type="submit">Set</button>${pickedConnection.channels === undefined ? "" : '<button type="button" data-clear-flow-channels>Use auto</button>'}
    </form>`;
    const units = rateUnitsFor({ kind: "connection-rate", connectionId: pickedConnection.id }, rateDisplayOverrides, getRateDisplayUnits());
    for (const warning of entry?.warnings ?? []) {
      const note = document.createElement("p");
      note.className = "selection-note flow-warning";
      note.textContent = `⚠ ${flowWarningText(warning, pickedConnection.from.resource, units)}`;
      $("#selection-controls").append(note);
    }
  } else if (picked?.kind === "process" && selectedIds.size === 1 && blazeFuel.enabled) {
    const fuelEntry = plantBlazeFuelSummary(plant, (id) => recipesById.get(id), rateAnalysis, blazeFuel)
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
  const swap = selectedIds.size === 1 && picked?.kind === "process" ? chainPlanner?.swapOptions(plant, picked.id) : undefined;
  const output = selectionPopoverOpen && selectedIds.size === 1 && picked?.kind === "process" ? singlePrimaryOutput(picked.id) : undefined;
  const stop = output ? chainPlanner?.stopOptions(plant, output.from.componentId) : undefined;
  const prefer = output && picked?.kind === "process"
    ? `<button type="button" data-selection-action="prefer-route" title="Use this recipe in future plans" aria-pressed="${chainRules[resourceKey(output.from.resource)] === picked.recipeId}"><span aria-hidden="true">★</span> Prefer route</button>` : "";
  const stopAction = stop && "reason" in stop
    ? `<button type="button" disabled title="${escapeHtml(stop.reason)}">Stop expanding</button>`
    : stop ? '<button type="button" data-selection-action="stop-expanding" title="Use a raw input here and in future plans"><span aria-hidden="true">■</span> Stop expanding</button>' : "";
  const swapAction = swap && "reason" in swap
    ? `<button type="button" disabled aria-describedby="swap-recipe-reason">Swap recipe</button><p id="swap-recipe-reason" class="selection-note">Can't swap: ${escapeHtml(swap.reason)}</p>`
    : swap ? '<button type="button" data-selection-action="swap-recipe" title="Replace this recipe and rebuild its upstream branch"><span aria-hidden="true">⇄</span> Swap recipe</button>' : "";
  $("#selection-actions").innerHTML = selectedIds.size > 1 ? "" : picked?.kind === "supply" || picked?.kind === "demand"
    ? '<button type="button" data-selection-action="produce">Produce</button><button type="button" data-selection-action="use">Use</button>'
    : pickedConnection ? `<button type="button" data-selection-action="secondary">${pickedConnection.secondary ? "Mark primary" : "Mark secondary"}</button><button type="button" data-selection-action="insert-pool">Insert pool</button><button type="button" data-selection-action="split">Split flow</button>`
      : swapAction + prefer + stopAction;
  positionSelectionUi();
  updateGestureHelp();
}

function updateSelectedFlowChannels(channels?: number) {
  plant = setPlantConnectionChannels(plant, selected, channels);
  save(); render();
  setStatus(channels === undefined ? "Flow channels set to auto" : `Flow capped at ${channels} channel${channels === 1 ? "" : "s"}`);
}

function positionSelectionUi() {
  const panel = $("#selection-info");
  if (!selectionPopoverOpen) { panel.hidden = true; return; }
  const summaryObstacle = summaries.activePanel ?? document.querySelector<HTMLElement>(".summary-rail");
  const summaryRect = summaryObstacle?.getBoundingClientRect();
  const summaryLeft = summaryRect && summaryRect.width > 0 ? summaryRect.left : undefined;
  positionSelectionPopover(panel, world, svg, selected, selectedIds, activeFlowIds(), summaryLeft);
}

function closeSelectionPopover() {
  const focusInPopover = $("#selection-info").contains(document.activeElement);
  const id = selected || selectedIds.values().next().value;
  const attribute = selectedIds.size ? "data-component" : "data-edge";
  selectionPopoverOpen = false;
  positionSelectionUi();
  updateGestureHelp();
  if (focusInPopover && id) world.querySelector<SVGGElement>(`g[${attribute}="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

function updateCanvasAndSelectionView() {
  updateCanvasView(canvasState());
  positionSelectionUi();
}

function dismissSelection() {
  const active = document.activeElement;
  const focusedGroup = world.contains(active) ? active?.closest<SVGGElement>("g[data-edge], g[data-component]") : undefined;
  const id = focusedGroup
    ? focusedGroup.dataset.component ?? focusedGroup.dataset.edge
    : $("#selection-info").contains(active) ? selected || selectedIds.values().next().value : undefined;
  const attribute = (focusedGroup ? focusedGroup.dataset.component !== undefined : selectedIds.size) ? "data-component" : "data-edge";
  gestureFramework.dispatch("background.deselect");
  if (id) world.querySelector<SVGGElement>(`g[${attribute}="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
}

function activeFlowIds(): ReadonlySet<string> {
  return !selectedIds.size && selectedFlowIds.has(selected) ? selectedFlowIds : emptyFlowSelection;
}

function selectedConnections() {
  const ids = activeFlowIds();
  return ids.size ? plant.connections.filter(({ id }) => ids.has(id)) : [];
}

function selectFlow({ id, focus, additive }: { id: string; focus?: boolean; additive?: boolean }) {
  selectionPopoverOpen = false;
  selectedFlowIds = additive ? new Set(activeFlowIds()) : new Set();
  if (additive && selectedFlowIds.has(id)) selectedFlowIds.delete(id);
  else selectedFlowIds.add(id);
  selected = selectedFlowIds.has(id) ? id : selectedFlowIds.values().next().value ?? "";
  selectedIds.clear();
  render(false);
  if (focus) world.querySelector<SVGGElement>(`g[data-edge="${CSS.escape(id)}"]`)?.focus();
}

function openComponentPopover({ id }: { id: string }) {
  if (!plant.components.some((component) => component.id === id)) return;
  if (!selectedIds.has(id)) selectedIds = new Set([id]);
  selected = id;
  selectedFlowIds.clear();
  selectionPopoverOpen = true;
  render(false);
}

function openFlowPopover({ id }: { id: string }) {
  if (!plant.connections.some((connection) => connection.id === id)) return;
  if (!activeFlowIds().has(id)) selectedFlowIds = new Set([id]);
  selected = id;
  selectedIds.clear();
  selectionPopoverOpen = true;
  render(false);
}

function selectConstraintOwner(target: PlantQuantityRef) {
  const componentId = target.kind === "connection-rate" ? undefined
    : target.kind === "port-rate" ? target.port.componentId : target.componentId;
  if (componentId && !plant.components.some(({ id }) => id === componentId)) return;
  const connection = target.kind === "connection-rate" ? plant.connections.find(({ id }) => id === target.connectionId) : undefined;
  if (target.kind === "connection-rate" && !connection) return;
  selected = connection?.id ?? componentId ?? "";
  selectedFlowIds = connection ? new Set([connection.id]) : new Set();
  selectedIds.clear();
  if (componentId) selectedIds.add(componentId);
  for (const element of world.querySelectorAll<SVGGElement>("g[data-component]")) {
    element.classList.toggle("selected", selectedIds.has(element.dataset.component ?? ""));
  }
  for (const element of world.querySelectorAll<SVGGElement>(".edge-group")) {
    element.classList.toggle("selected", activeFlowIds().has(element.dataset.edge ?? ""));
  }
  renderSelectionUi();
}

function scheduleDragRender(reanalyze = false) {
  pendingRenderAnalysis ||= reanalyze;
  if (scheduledDragRender !== undefined) return;
  scheduledDragRender = requestAnimationFrame(() => {
    scheduledDragRender = undefined;
    const shouldReanalyze = pendingRenderAnalysis;
    pendingRenderAnalysis = false;
    render(shouldReanalyze);
  });
}

function scheduleNodeMoveRender(ids: string[]) {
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

function updateAnimationPlayback() {
  const pause = document.hidden || !document.hasFocus();
  document.querySelectorAll<SVGSVGElement>("svg").forEach((element) => {
    if (pause) element.pauseAnimations();
    else element.unpauseAnimations();
  });
}

function iconState() {
  return { itemIcons, itemAnimations, itemModelIds, itemModels, machineModelIds, machineModels, machineLayoutRules };
}

function canvasState(): CanvasState {
  return {
    ...iconState(), svg, world, interactionPreview, plant, recipesById, rateAnalysis, rateDisplayUnits: getRateDisplayUnits(), rateDisplayOverrides, positions, portOrder, view, selectedIds, selectedFlowIds: activeFlowIds(),
    pendingPort, previewPoint, reorderingPort: gesture?.kind === "port-reorder" ? gesture.port : undefined,
  };
}

function deleteSelection() {
  const flows = selectedConnections();
  if (flows.length) {
    try {
      const removed: string[] = [];
      plant = flows.reduce((next, { id }) => {
        const result = deletePlantFlow(next, id);
        removed.push(...result.removedComponentIds);
        return result.plant;
      }, plant);
      for (const id of removed) delete positions[id];
      selectionPopoverOpen = false;
      selected = ""; selectedFlowIds.clear(); save(); render();
      setStatus(flows.length === 1 ? "Flow deleted" : `${flows.length} flows deleted`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not delete flow"); }
    return;
  }
  const ids = [...selectedIds];
  const previousPositions = { ...positions };
  let result: ReturnType<typeof deletePlantSelection>;
  try { result = deletePlantSelection(plant, ids, nextId); }
  catch (error) { setStatus(error instanceof Error ? error.message : "Could not delete selection"); return; }
  plant = result.plant;
  for (const id of result.removedComponentIds) { delete positions[id]; delete portOrder[id]; selectedIds.delete(id); }
  for (const { id, result: process } of result.processes) {
    const position = positions[id] ?? previousPositions[id] ?? { x: 0, y: 0 };
    process.createdInputs.forEach((input, index) => { positions[input.id] = { x: position.x, y: position.y + index * 92 }; });
    process.createdOutputs.forEach((output, index) => { positions[output.id] = { x: position.x + 360, y: position.y + index * 92 }; });
  }
  selectionPopoverOpen = false;
  selected = selectedIds.values().next().value ?? "";
  if (result.deleted > 0) setStatus(result.mergedPools ? `Deleted ${result.deleted} node${result.deleted === 1 ? "" : "s"}; storage flows merged` : `Deleted ${result.deleted} selected node${result.deleted === 1 ? "" : "s"}`);
  save(); render();
}

function pruneDisconnectedBoundaries(before: Plant) {
  const result = removeDisconnectedPlantBoundaries(plant, before);
  plant = result.plant;
  for (const id of result.removedComponentIds) { delete positions[id]; selectedIds.delete(id); }
}

function repairInvalidSelfConnections() {
  const result = repairInvalidPlantSelfConnections(plant, { createId: nextId, findRecipe: (id) => recipesById.get(id) });
  plant = result.plant;
  for (const sink of result.createdComponents) {
    if (sink.kind !== "demand") continue;
    const edge = plant.connections.find((candidate) => candidate.to.componentId === sink.id);
    const process = edge && plant.components.find((candidate) => candidate.id === edge.from.componentId);
    if (process?.kind !== "process") continue;
    const recipe = recipesById.get(process.recipeId);
    const index = recipeOutputPorts(recipe).findIndex((output) => resourceKey(output.resource) === resourceKey(sink.resource));
    const position = positions[process.id] ?? { x: 0, y: 0 };
    positions[sink.id] = { x: position.x + 360, y: position.y + Math.max(index, 0) * 92 };
  }
  if (result.removedConnectionIds.length) setStatus(`Removed ${result.removedConnectionIds.length} invalid self-connection${result.removedConnectionIds.length === 1 ? "" : "s"}`);
}

function duplicateSelection(componentIds: string[]): string[] {
  const result = duplicatePlantSelection(plant, componentIds, { createId: nextId, findRecipe: (id) => recipesById.get(id) });
  plant = result.plant;
  const reverseIdMap = new Map([...result.componentIdMap].map(([originalId, copyId]) => [copyId, originalId]));
  for (const [originalId, copyId] of result.componentIdMap) {
    const order = portOrder[originalId];
    if (order) portOrder[copyId] = {
      ...(order.input ? { input: [...order.input] } : {}),
      ...(order.output ? { output: [...order.output] } : {}),
    };
    if (positions[originalId]) positions[copyId] = { ...positions[originalId] };
  }
  for (const id of result.createdComponentIds) {
    if (reverseIdMap.has(id)) continue;
    const component = plant.components.find(({ id: candidate }) => candidate === id);
    const edge = component?.kind === "supply"
      ? plant.connections.find((candidate) => candidate.from.componentId === id)
      : plant.connections.find((candidate) => candidate.to.componentId === id);
    const processId = component?.kind === "supply" ? edge?.to.componentId : edge?.from.componentId;
    const process = processId && plant.components.find(({ id: candidate }) => candidate === processId);
    if (!component || process?.kind !== "process") continue;
    const originalProcessId = reverseIdMap.get(process.id);
    const origin = positions[originalProcessId ?? ""] ?? { x: 0, y: 0 };
    const recipe = recipesById.get(process.recipeId);
    const list = component.kind === "supply" ? recipe?.inputs ?? [] : recipeOutputPorts(recipe);
    const index = list.findIndex((item) => resourceKey("resource" in item ? item.resource : item) === resourceKey(component.resource));
    positions[id] = { x: origin.x + (component.kind === "supply" ? -210 : 360), y: origin.y + Math.max(index, 0) * 92 };
  }
  return result.createdComponentIds;
}

function mergeBoundaries(sourceId: string, targetId: string) {
  const source = plant.components.find(({ id }) => id === sourceId);
  const target = plant.components.find(({ id }) => id === targetId);
  if (!source || !target || source.kind === "process" || target.kind === "process" || source.kind === "pool" || target.kind === "pool") return;
  try { plant = mergePlantResourceComponents(plant, sourceId, targetId, nextId); }
  catch (error) { setStatus(error instanceof Error ? error.message : "Could not merge resources"); return; }
  if (source.kind === target.kind) {
    delete positions[sourceId];
    selectedIds.delete(sourceId); selected = targetId; selectedIds.add(targetId);
    save(); render(); setStatus("Resource squares merged");
    return;
  }
  save(); render(); setStatus("Source connected to sink");
}

function splitConnection(connectionId: string, at: Point) {
  let result: ReturnType<typeof splitPlantConnection>;
  try { result = splitPlantConnection(plant, connectionId, nextId); }
  catch { return; }
  plant = result.plant;
  const { demandId, supplyId } = result;
  positions[demandId] = { x: at.x - 40, y: at.y + 24 };
  positions[supplyId] = { x: at.x + 40, y: at.y - 94 };
  selectionPopoverOpen = false;
  selected = ""; selectedIds.clear(); save(); render(); setStatus("Flow split into an output sink and input source");
}

function insertPoolInConnection(connectionId: string, at: Point) {
  let result: ReturnType<typeof insertPoolInPlantConnection>;
  try { result = insertPoolInPlantConnection(plant, connectionId, nextId); }
  catch { return; }
  plant = result.plant;
  positions[result.poolId] = { x: at.x - 26, y: at.y - 26 };
  selectionPopoverOpen = false;
  selected = result.poolId; selectedIds.clear(); selectedIds.add(result.poolId);
  save(); render(); setStatus("Storage pool inserted into flow");
}

function pointerDown(event: PointerEvent) {
  if (event.button === 2) return;
  const point = screenPoint(event); pointers.set(event.pointerId, point);
  svg.setPointerCapture(event.pointerId);
  if (pointers.size >= 2) {
    if (gesture?.kind !== "pinch") {
      gestureFramework.dispatch("canvas.zoom", { event, points: [...pointers.values()].slice(0, 2) as [Point, Point] });
    }
    return;
  }
  if (event.button === 1) {
    gestureFramework.dispatch("canvas.pan-middle", { event, point });
    return;
  }
  const target = (event.target as Element).closest<SVGElement>("g[data-component], [data-edge]");
  if (event.shiftKey && (event.pointerType === "mouse" || !target?.dataset.edge)) {
    gestureFramework.dispatch("component.box-select", { event, point, background: !target });
    return;
  }
  const constraintTarget = (event.target as Element).closest<SVGElement>("[data-constraint-target]");
  if (constraintTarget) {
    const target = (event.target as Element).closest<SVGGElement>("g[data-component]");
    const component = target && plant.components.find(({ id }) => id === target.dataset.component);
    if (component) {
      try {
        const quantity = JSON.parse(constraintTarget.dataset.constraintTarget!) as PlantQuantityRef;
        gestureFramework.dispatch("constraint.move-node", { event, point, component, constraintTarget: quantity });
      } catch { return; }
      return;
    }
  }
  const portElement = (event.target as Element).closest<SVGElement>("[data-port]");
  const portComponent = portElement && plant.components.find(({ id }) => id === portElement.dataset.component);
  if (portElement && portComponent) {
    const action = portGesture(event.pointerType, event.ctrlKey, portComponent.kind === "process");
    if (action === "hold-or-link") {
      startComponentGesture(event, point, portComponent, false, portFromElement(portElement));
      return;
    }
    if (action === "reorder-or-link") {
      gestureFramework.dispatch("process.reorder-input-output", { event, point, port: portFromElement(portElement) });
      return;
    }
    if (action === "link") {
      gesture = { kind: "link", start: point, origin: point, port: portFromElement(portElement) };
      return;
    }
  }
  if (target?.dataset.component) {
    const component = plant.components.find(({ id }) => id === target!.dataset.component)!;
    gestureFramework.dispatch(event.pointerType === "mouse" && event.altKey ? "component.duplicate" : "component.move", { event, point, component });
    return;
  }
  if (target?.dataset.edge) {
    const id = target.dataset.edge;
    const flow: NonNullable<typeof gesture> = {
      kind: "flow", id, start: point, origin: point, pointerType: event.pointerType,
      constraintTarget: constraintTarget ? { kind: "connection-rate", connectionId: id } : undefined,
    };
    gesture = flow;
    if (event.pointerType !== "mouse") event.preventDefault();
    if (event.pointerType !== "mouse") flow.timer = window.setTimeout(() => {
      if (gesture !== flow) return;
      lastTap = undefined;
      gesture = undefined;
      if (event.shiftKey) gestureFramework.dispatch("arrow.split", { id, at: toWorld(point) });
      else gestureFramework.dispatch("arrow.edit", { id });
    }, HOLD_MS);
    return;
  }
  gestureFramework.dispatch("background.pan", { event, point });
}

function pointerMove(event: PointerEvent) {
  if (event.pointerType === "mouse") updateEdgeTooltip(event, svg, view);
  const point = screenPoint(event);
  if (!pointers.has(event.pointerId)) {
    if (pendingPort) { previewPoint = toWorld(point); renderCanvasInteractionPreview(canvasState()); }
    return;
  }
  pointers.set(event.pointerId, point);
  if (pendingPort && gesture?.kind !== "port-reorder") previewPoint = toWorld(point);
  if (pointers.size >= 2 && gesture?.kind === "pinch") {
    const [a, b] = [...pointers.values()]; const mid = midpoint(a, b);
    const currentDistance = distance(a, b);
    if (!gesture.pinchDistance || gesture.pinchDistance < 1) {
      if (currentDistance >= 1) {
        gesture.start = mid;
        gesture.origin = { ...view };
        gesture.pinchDistance = currentDistance;
        gesture.pinchScale = view.scale;
      }
      return;
    }
    const scale = clampCanvasZoom(gesture.pinchScale! * currentDistance / gesture.pinchDistance, fittedScale);
    const worldAtMid = { x: (gesture.start.x - gesture.origin.x) / gesture.pinchScale!, y: (gesture.start.y - gesture.origin.y) / gesture.pinchScale! };
    view = { scale, x: mid.x - worldAtMid.x * scale, y: mid.y - worldAtMid.y * scale };
    updateCanvasAndSelectionView();
    if (pendingPort) renderCanvasInteractionPreview(canvasState());
    return;
  }
  if (!gesture) {
    if (pendingPort) { previewPoint = toWorld(point); renderCanvasInteractionPreview(canvasState()); }
    return;
  }
  classifyPointerMove(point);
  if (gesture.kind === "port-reorder") { previewPoint = toWorld(point); renderCanvasInteractionPreview(canvasState()); return; }
  if (gesture.kind === "box-select") {
    if (!gesture.moved) return;
    marquee.setAttribute("x", String(Math.min(gesture.start.x, point.x)));
    marquee.setAttribute("y", String(Math.min(gesture.start.y, point.y)));
    marquee.setAttribute("width", String(Math.abs(point.x - gesture.start.x)));
    marquee.setAttribute("height", String(Math.abs(point.y - gesture.start.y)));
    selectedIds = marqueeSelection(canvasState(), toWorld(gesture.start), toWorld(point));
    selected = selectedIds.values().next().value ?? "";
    scheduleDragRender(false); return;
  }
  if (gesture.kind === "duplicate") {
    let topologyChanged = false;
    if (gesture.moved && !gesture.duplicated) {
      gesture.ids = duplicateSelection(gesture.ids ?? []);
      topologyChanged = true;
      gesture.origins = Object.fromEntries(gesture.ids.map((id) => [id, { ...(positions[id] ?? { x: 0, y: 0 }) }]));
      gesture.duplicated = true;
      selectedIds = new Set(gesture.ids);
      selected = gesture.ids[0] ?? "";
      setStatus(`Duplicating ${gesture.ids.length} nodes`);
    }
    if (gesture.moved && gesture.ids && gesture.origins) {
      Object.assign(positions, movedPositions(gesture.origins, gesture.ids, gesture.start, point, view.scale));
      if (topologyChanged || scheduledDragRender !== undefined) scheduleDragRender(topologyChanged);
      else scheduleNodeMoveRender(gesture.ids);
    }
    return;
  }
  if (!gesture.moved) return;
  if (gesture.kind === "move" && gesture.id) {
    if (gesture.port && selected !== gesture.id) {
      selected = gesture.id;
      selectedIds = new Set(gesture.ids ?? [gesture.id]);
    }
    const origins = { ...gesture.origins, [gesture.id]: gesture.origins?.[gesture.id] ?? gesture.origin };
    Object.assign(positions, movedPositions(origins, gesture.ids ?? [gesture.id], gesture.start, point, view.scale));
    scheduleNodeMoveRender(gesture.ids ?? [gesture.id]);
  } else if (gesture.kind === "pan") {
    view.x = gesture.origin.x + point.x - gesture.start.x; view.y = gesture.origin.y + point.y - gesture.start.y; updateCanvasAndSelectionView();
  }
}

function classifyPointerMove(point: Point) {
  if (!gesture || gesture.moved || gesture.kind === "pinch") return;
  const touch = gesture.pointerType !== undefined && gesture.pointerType !== "mouse";
  const threshold = gesture.kind === "reorder-or-link" ? 7
    : touch && (gesture.kind === "pending" || gesture.kind === "flow" || gesture.kind === "move") ? 10
      : gesture.kind === "pan" ? 6 : 4;
  if (!exceedsDragThreshold(gesture.start, point, threshold)) return;
  gesture.moved = true;
  lastTap = undefined;
  if (gesture.kind === "pending" || gesture.kind === "flow") clearTimeout(gesture.timer);
  if (gesture.kind === "pending" || gesture.kind === "flow" && touch) {
    gesture = { kind: "pan", button: 0, pointerType: gesture.pointerType, start: gesture.start, origin: { x: view.x, y: view.y }, moved: true };
    return;
  }
  if (gesture.kind === "move" && selectionPopoverOpen) {
    selectionPopoverOpen = false;
    renderSelectionUi();
    const component = plant.components.find(({ id }) => id === gesture?.id);
    if (component) setStatus(`Moving ${component.kind === "process" ? "process" : component.kind === "pool" ? "pool" : "resource"}`);
  }
  if (gesture.kind === "reorder-or-link") {
    gesture.kind = "port-reorder";
    setStatus(`Reordering ${gesture.port?.direction}`);
  }
}

function pointerUp(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return;
  const point = screenPoint(event);
  const previous = pointers.get(event.pointerId)!;
  if (point.x !== previous.x || point.y !== previous.y) pointerMove(event);
  pointers.delete(event.pointerId); clearTimeout(gesture?.timer);
  if (gesture?.kind === "pinch") {
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      gesture = { kind: "pinch", pointerType: event.pointerType, start: midpoint(a, b), origin: { ...view }, pinchDistance: distance(a, b), pinchScale: view.scale };
    } else if (pointers.size === 1) {
      const [remaining] = [...pointers.values()];
      gesture = { kind: "pan", button: 0, pointerType: event.pointerType, start: remaining, origin: { x: view.x, y: view.y }, moved: true };
    } else {
      gesture = undefined;
      persist();
    }
    return;
  }
  if (isOutsideViewport(event) && (gesture?.kind === "move" || gesture?.kind === "duplicate")) {
    gestureFramework.dispatch("component.cancel-drag");
    return;
  }
  if (gesture?.kind === "link" || gesture?.kind === "reorder-or-link" || gesture?.kind === "pending" && gesture.port) {
    if (gesture.port && !gesture.moved) {
      lastTap = undefined;
      gestureFramework.dispatch("port.connect", { port: gesture.port, touch: gesture.kind === "pending" });
    }
    gesture = undefined; persist(); return;
  }
  if (gesture?.kind === "flow") {
    if (!gesture.moved) {
      lastTap = undefined;
      const additive = event.ctrlKey || event.metaKey;
      if (gesture.constraintTarget && !additive) gestureFramework.dispatch("constraint.edit", gesture.constraintTarget);
      else gestureFramework.dispatch("arrow.select", { id: gesture.id, additive });
    }
    gesture = undefined; return;
  }
  if (gesture?.kind === "port-reorder") {
    if (gesture.port) reorderPort(gesture.port, toWorld(screenPoint(event)));
    gesture = undefined; previewPoint = undefined; renderCanvasInteractionPreview(canvasState()); persist(); return;
  }
  if (gesture?.kind === "box-select") {
    marquee.setAttribute("hidden", "");
    if (!gesture.moved && gesture.background) handleBackgroundTap(point, true);
    else if (gesture.moved) render();
    gesture = undefined; persist(); return;
  }
  if (gesture?.kind === "move" && gesture.port && !gesture.moved) {
    lastTap = undefined;
  } else if (gesture?.constraintTarget && !gesture.moved) {
    lastTap = undefined;
    gestureFramework.dispatch("constraint.edit", gesture.constraintTarget);
  } else {
    if (gesture?.kind === "pending" && !gesture.moved) {
      const component = plant.components.find(({ id }) => id === gesture!.id);
      if (component) gestureFramework.dispatch("component.select", { component, point: screenPoint(event), ctrlKey: event.ctrlKey, pointerType: event.pointerType, wasSelected: gesture.wasSelected, wasPopoverOpen: gesture.wasPopoverOpen });
    }
    if (gesture?.kind === "move" && gesture.pointerType === "mouse" && !gesture.moved) {
      const component = plant.components.find(({ id }) => id === gesture!.id);
      if (component) gestureFramework.dispatch("component.select", { component, point: screenPoint(event), ctrlKey: event.ctrlKey, pointerType: event.pointerType });
    }
  }
  if (gesture?.kind === "pan" && !gesture.moved && gesture.button !== 1) {
    handleBackgroundTap(point, false);
  }
  if (gesture?.kind === "move" && gesture.moved && gesture.id) {
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<SVGElement>("[data-component]");
    const targetId = element?.dataset.component;
    if (targetId && targetId !== gesture.id) gestureFramework.dispatch("boundary.merge", { sourceId: gesture.id, targetId });
  }
  if (gesture?.kind === "duplicate" && gesture.duplicated) setStatus(`Duplicated ${gesture.ids?.length ?? 0} nodes`);
  const movedComponent = (gesture?.kind === "move" || gesture?.kind === "duplicate") && gesture.moved;
  gesture = undefined;
  if (movedComponent) save();
  else persist();
  if (movedComponent) renderSelectionUi();
}
function handleBackgroundTap(point: Point, shiftKey: boolean) {
  gestureFramework.dispatch("background.deselect");
  if (registerTap("background", point, shiftKey)) {
    const location = toWorld(point);
    window.setTimeout(() => gestureFramework.dispatch(shiftKey ? "background.add-item" : "background.add-process", { location }), 0);
  }
}

function registerTap(target: string, point: Point, modified: boolean) {
  const current = { target, point, modified, time: performance.now() };
  const double = isDoubleTap(lastTap, current);
  lastTap = double ? undefined : current;
  return double;
}

function openBackgroundPicker(itemPicker: boolean, location: Point) {
  if (!recipeCatalogLoaded) return;
  const pending = pendingPort;
  const cancelLink = pending ? () => {
    if (pendingPort === pending) gestureFramework.dispatch("canvas.cancel-link");
  } : undefined;
  if (itemPicker) {
    const options = pending
      ? knownItems.filter((item) => canAttachPlantResource(plant, item, pending, (id) => recipesById.get(id)))
      : knownItems;
    const kinds = pending
      ? pending.direction === "output" ? ["demand", "pool"] as const : ["supply", "pool"] as const
      : undefined;
    pickers.openItemPicker(location, options, kinds, cancelLink);
    return;
  }
  const addAtLocation = (recipe: Recipe) => addRecipe(recipe, location);
  if (!pending) {
    pickers.openRecipePicker("Add a process", recipes, addAtLocation);
    return;
  }
  const action = pending.direction === "output" ? "use" : "produce";
  const boundary = pending.direction === "output"
    ? { id: "pending-link", kind: "demand" as const, resource: pending.resource }
    : { id: "pending-link", kind: "supply" as const, resource: pending.resource };
  const matchResource = (a: Resource, b: Resource) => resourcesMatch(a, b, itemTags, fluidTags);
  const options = recipesForPlantBoundary(recipes, boundary, matchResource, action,
    (resource) => canAttachPlantResource(plant, resource, pending, (id) => recipesById.get(id)));
  pickers.openRecipePicker(`Connect ${short(pending.resource.id)} · choose a process`, options, addAtLocation, cancelLink);
}

function startCanvasPan({ event, point }: { event: PointerEvent; point: Point }) {
  svg.setPointerCapture(event.pointerId);
  gesture = { kind: "pan", button: event.button, pointerType: event.pointerType, start: point, origin: { x: view.x, y: view.y } };
  if (event.button === 1 || event.pointerType !== "mouse") event.preventDefault();
}

function startCanvasPinch(event: PointerEvent, [a, b]: [Point, Point]) {
  svg.setPointerCapture(event.pointerId);
  clearTimeout(gesture?.timer);
  if (isDraggingComponent(gesture)) save();
  lastTap = undefined;
  if (gesture?.kind === "box-select") marquee.setAttribute("hidden", "");
  gesture = { kind: "pinch", pointerType: event.pointerType, start: midpoint(a, b), origin: { ...view }, pinchDistance: distance(a, b), pinchScale: view.scale };
}

function startBoxSelect({ event, point, background = true }: { event: PointerEvent; point: Point; background?: boolean }) {
  selectionPopoverOpen = false;
  svg.setPointerCapture(event.pointerId);
  gesture = { kind: "box-select", start: point, origin: point, background };
  marquee.setAttribute("x", String(point.x)); marquee.setAttribute("y", String(point.y));
  marquee.setAttribute("width", "0"); marquee.setAttribute("height", "0");
  marquee.removeAttribute("hidden");
  event.preventDefault();
}

function startPortAction({ event, point, port }: { event: PointerEvent; point: Point; port: PortRef }) {
  svg.setPointerCapture(event.pointerId);
  gesture = { kind: "reorder-or-link", port, start: point, origin: point };
  event.preventDefault();
}

function startComponentMove({ event, point, component, constraintTarget }: { event: PointerEvent; point: Point; component: PlantComponent; constraintTarget?: PlantQuantityRef }) {
  startComponentGesture(event, point, component, false);
  if (gesture) gesture.constraintTarget = constraintTarget;
}

function startComponentDuplicate({ event, point, component }: { event: PointerEvent; point: Point; component: PlantComponent }) {
  startComponentGesture(event, point, component, true);
}

function startComponentGesture(event: PointerEvent, point: Point, component: PlantComponent, duplicate: boolean, port?: PortRef) {
  const worldPoint = toWorld(point);
  const initialSelected = selected, initialSelectedIds = [...selectedIds];
  const wasSelected = selectedIds.has(component.id);
  const wasPopoverOpen = selectionPopoverOpen;
  svg.setPointerCapture(event.pointerId);
  const ids = wasSelected ? [...selectedIds] : [component.id];
  const origins = Object.fromEntries(ids.map((id) => [id, positions[id] ?? (id === component.id ? worldPoint : { x: 0, y: 0 })]));
  if (event.pointerType === "mouse") {
    if (!port) {
      selectionPopoverOpen = false;
      selectedIds = new Set(ids);
      selected = component.id;
      renderSelectionUi();
    }
    gesture = { kind: duplicate ? "duplicate" : "move", id: component.id, ids, origins, pointerType: event.pointerType, start: point, origin: origins[component.id], ...(duplicate ? { initialPlant: plant, initialPositions: { ...positions }, initialPortOrder: { ...portOrder }, initialSelected, initialSelectedIds } : {}) };
  } else {
    const pending: NonNullable<typeof gesture> = { kind: "pending", id: component.id, ids, origins, port, pointerType: event.pointerType, wasSelected, wasPopoverOpen, start: point, origin: origins[component.id] };
    pending.timer = window.setTimeout(() => {
      if (gesture !== pending) return;
      lastTap = undefined;
      pending.kind = "move";
      pending.start = pointers.get(event.pointerId) ?? pending.start;
      pending.constraintTarget = undefined;
      pending.port = undefined;
      gestureFramework.dispatch("component.edit", { id: component.id });
    }, HOLD_MS);
    gesture = pending;
  }
  event.preventDefault();
}

function deselectCanvas() {
  selectionPopoverOpen = false;
  selected = "";
  selectedIds.clear();
  selectedFlowIds.clear();
  render();
}

function selectTappedComponent(component: PlantComponent, point: Point, ctrlKey: boolean, pointerType: string, wasSelected = false, wasPopoverOpen = false) {
  const touchEdit = pointerType !== "mouse" && wasSelected && !wasPopoverOpen;
  if (component.kind === "process" || component.kind === "pool") {
    lastTap = undefined;
    if (touchEdit) {
      gestureFramework.dispatch("component.edit", { id: component.id });
      return;
    }
    selectionPopoverOpen = false;
    selected = component.id;
    selectedIds.clear(); selectedIds.add(component.id);
    render();
    setStatus(component.kind === "process"
      ? (pointerType === "mouse" ? "Process selected" : "Process selected · Tap again to edit")
      : `Storage pool · ${component.resource.id}${pointerType === "mouse" ? "" : " · Tap again to edit"}`);
    return;
  }
  if (registerTap(`boundary:${component.id}`, point, ctrlKey)) {
    selectionPopoverOpen = false;
    selected = component.id;
    selectedIds.clear(); selectedIds.add(component.id);
    render();
    window.setTimeout(() => gestureFramework.dispatch(ctrlKey ? "boundary.expand-reverse" : "boundary.expand", { component }), 0);
    return;
  }
  if (wasPopoverOpen) {
    lastTap = undefined;
    selectionPopoverOpen = false;
    selected = component.id;
    selectedIds.clear(); selectedIds.add(component.id);
    render();
    return;
  }
  if (touchEdit) {
    gestureFramework.dispatch("component.edit", { id: component.id });
    return;
  }
  selectionPopoverOpen = false;
  selected = component.id;
  selectedIds.clear(); selectedIds.add(component.id);
  render();
  const normalAction = component.kind === "supply" ? "produce" : "use";
  const controlAction = component.kind === "supply" ? "use" : "produce";
  const doubleGesture = pointerType === "mouse" ? "Double-click" : "Double-tap";
  setStatus(pointerType === "mouse" && ctrlKey
    ? `Ctrl-double-click to ${controlAction} ${short(component.resource.id)}`
    : `${doubleGesture} to ${normalAction} ${short(component.resource.id)}${pointerType === "mouse" ? ` · Ctrl-double-click to ${controlAction}` : ""}`);
}
function pointerCancel(event: PointerEvent) {
  pointers.delete(event.pointerId); clearTimeout(gesture?.timer);
  lastTap = undefined;
  if (gesture?.kind === "pinch") {
    if (pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      gesture = { kind: "pinch", pointerType: event.pointerType, start: midpoint(a, b), origin: { ...view }, pinchDistance: distance(a, b), pinchScale: view.scale };
      return;
    }
    if (pointers.size === 1) {
      const [remaining] = [...pointers.values()];
      gesture = { kind: "pan", button: 0, pointerType: event.pointerType, start: remaining, origin: { x: view.x, y: view.y }, moved: true };
      return;
    }
  }
  if (gesture?.kind === "move" || gesture?.kind === "duplicate") cancelNodeDrag();
  marquee.setAttribute("hidden", ""); gesture = undefined; previewPoint = undefined; renderCanvasInteractionPreview(canvasState());
}

function cancelNodeDrag() {
  if (gesture) {
    const restored = cancelDrag(gesture, { plant, positions, portOrder, selected, selectedIds: [...selectedIds] });
    ({ plant, positions, portOrder, selected } = restored);
    selectedIds = new Set(restored.selectedIds);
  }
  gesture = undefined; previewPoint = undefined; lastTap = undefined; persist(); render(); setStatus("Drag cancelled");
}

function isOutsideViewport(event: PointerEvent): boolean {
  return event.clientX < 0 || event.clientY < 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight;
}

function portFromElement(target: SVGElement): PortRef {
  return resolveCanvasPort(plant, recipesById, target.dataset);
}

function samePort(a: PortRef, b: PortRef): boolean {
  return a.componentId === b.componentId && a.direction === b.direction && resourceKey(a.resource) === resourceKey(b.resource);
}

function handlePort(port: PortRef, touch = false) {
  selectionPopoverOpen = false;
  const component = plant.components.find(({ id }) => id === port.componentId);
  if (component?.kind === "pool") {
    if (pendingPort?.componentId === component.id) { gestureFramework.dispatch("canvas.cancel-link"); return; }
    port = { ...port, direction: pendingPort ? pendingPort.direction === "output" ? "input" : "output" : "output" };
  }
  if (pendingPort && samePort(pendingPort, port)) {
    gestureFramework.dispatch("canvas.cancel-link");
    return;
  }
  if (!pendingPort) {
    pendingPort = port;
    const component = plant.components.find(({ id }) => id === port.componentId);
    if (!component) return;
    previewPoint = portPoint(canvasState(), component, port.direction, port.resource);
    render();
    setStatus(`Selected ${port.direction} ${short(port.resource.id)}; ${touch ? "tap" : "Ctrl-click"} matching ${port.direction === "output" ? "input" : "output"}, or select this port again to cancel`);
    return;
  }
  const from = pendingPort.direction === "output" ? pendingPort : port;
  const to = pendingPort.direction === "input" ? pendingPort : port;
  try {
    if (!canAttachPlantResource(plant, from.resource, to, (id) => recipesById.get(id))) throw new Error("Choose ports for matching materials");
    const before = plant;
    const result = togglePlantConnection(plant, { id: nextId("flow"), from, to });
    plant = result.plant;
    pendingPort = undefined; previewPoint = undefined; if (!result.connected) pruneDisconnectedBoundaries(before); save(); render(); setStatus(result.connected ? "Flow connected" : "Flow removed");
  } catch (error) { pendingPort = undefined; previewPoint = undefined; render(); setStatus(error instanceof Error ? error.message : "Could not connect ports"); }
}

function cancelPortLink() {
  pendingPort = undefined;
  previewPoint = undefined;
  render();
  setStatus("Link cancelled");
}

function reorderPort(port: PortRef, point: Point) {
  const component = plant.components.find(({ id }) => id === port.componentId);
  if (component?.kind !== "process") return;
  const recipe = recipesById.get(component.recipeId);
  if (!recipe) return;
  const ports = port.direction === "input" ? recipe.inputs : recipeOutputPorts(recipe);
  const ordered = orderedPorts(portOrder, component.id, port.direction, ports);
  const keys = ordered.map((item) => resourceKey("resource" in item ? item.resource : item));
  const sourceIndex = keys.indexOf(resourceKey(port.resource));
  if (sourceIndex < 0 || keys.length < 2) return;
  const processPosition = positions[component.id] ?? { x: 0, y: 0 };
  const targetIndex = Math.max(0, Math.min(keys.length - 1, Math.round((point.y - processPosition.y - processGeometry(short(recipe.id), Math.max(recipe.inputs.length, recipeOutputPorts(recipe).length)).portTop) / 44)));
  if (targetIndex === sourceIndex) return;
  const [moved] = keys.splice(sourceIndex, 1);
  keys.splice(targetIndex, 0, moved);
  portOrder[component.id] = { ...portOrder[component.id], [port.direction]: keys };
  save(); render(); setStatus(`${port.direction === "input" ? "Inputs" : "Outputs"} reordered`);
}
function addItemBoundary(kind: "supply" | "demand" | "pool", item: Resource, position: Point) {
  const pending = pendingPort;
  let id: string;
  if (pending) {
    const result = addPlantBoundaryAtPort(plant, kind, item, pending, {
      createId: nextId,
      resourcesMatch: (a, b) => resourcesMatch(a, b, itemTags, fluidTags),
      findRecipe: (id) => recipesById.get(id),
    });
    plant = result.plant;
    id = result.componentId;
    pendingPort = undefined; previewPoint = undefined;
  } else {
    id = nextId(kind === "supply" ? "source" : kind === "demand" ? "sink" : "pool");
    plant = addPlantComponent(plant, { id, kind, resource: item });
  }
  const size = kind === "pool" ? 52 : 70;
  positions[id] = { x: position.x - size / 2, y: position.y - size / 2 };
  selectionPopoverOpen = false;
  selected = id; selectedIds.clear(); selectedIds.add(id);
  save(); render(); setStatus(pending ? `Connected ${item.id}` : `${kind === "supply" ? "Infinite input" : kind === "demand" ? "Infinite output" : "Storage pool"} added: ${item.id}`);
}

function setMenuOpen(open: boolean) {
  if (menuItems.hidden === !open) return;
  if (!open && document.activeElement?.closest(".canvas-menu-items")) menuToggle.focus();
  menuItems.hidden = !open;
  menuToggle.setAttribute("aria-expanded", String(open));
  updateGestureHelp();
}

function resetPlant() {
  if (!confirm("Reset the plant? This clears the canvas and the plant saved in this browser.")) return;
  setMenuOpen(false);
  selectionPopoverOpen = false;
  plant = createPlant("main"); positions = {}; portOrder = {}; blazeFuel = defaultBlazeFuelSettings(); selected = ""; selectedIds.clear(); pendingPort = undefined;
  save(); render(); setStatus("Plant reset");
}

function selectAllNodes() {
  selectionPopoverOpen = false;
  selectedIds = new Set(plant.components.map(({ id }) => id));
  selected = selectedIds.size === 1 ? selectedIds.values().next().value ?? "" : "";
  render();
  setStatus(`Selected ${selectedIds.size} node${selectedIds.size === 1 ? "" : "s"}`);
}

function toggleSelectedSecondary(connection = plant.connections.find(({ id }) => id === selected)) {
  if (!connection) return;
  plant = setPlantConnectionSecondary(plant, connection.id, !connection.secondary);
  save(); render(); setStatus(connection.secondary ? "Flow marked primary" : "Flow marked secondary");
}

function updateGestureHelp(target?: Element | null, modality?: GestureModality) {
  if (modality) helpModality = modality;
  if (!target && helpPointer) target = document.elementFromPoint(helpPointer.x, helpPointer.y);
  if (document.querySelector("dialog[open]")) helpPath = ["modal"];
  else if (target && !target.closest("#gesture-help")) helpPath = resolveGestureContext(target);
  const components = new Map(plant.components.map((component) => [component.id, component]));
  const flows = selectedConnections();
  const selectedComponent = selectedIds.has(selected) ? components.get(selected) : undefined;
  const hoveredComponentId = target?.closest<SVGElement>("[data-component]")?.dataset.component;
  const hoveredComponent = hoveredComponentId ? components.get(hoveredComponentId) : undefined;
  const hoveredPort = target?.closest<SVGElement>("[data-port]");
  const hoveredResource = hoveredPort?.dataset.resource?.split(":").slice(1).join(":") ||
    (hoveredComponent && hoveredComponent.kind !== "process" ? hoveredComponent.resource.id : undefined);
  const state: GestureState = {
    modality: helpModality,
    pendingConnection: pendingPort !== undefined,
    selectionCount: selectedIds.size || flows.length,
    selectedKind: flows.length === 1 ? "arrow" : selectedComponent?.kind,
    hoveredKind: hoveredComponent?.kind,
    hoveredResource: hoveredResource ? short(hoveredResource) : undefined,
    hoveredDirection: hoveredPort?.dataset.port as "input" | "output" | undefined,
    menuOpen: !menuItems.hidden,
    draggingComponent: isDraggingComponent(gesture),
  };
  const groups = gestureFramework.groups(helpPath, state);
  const markup = `<h2>Actions here</h2>${groups.map(({ label, actions }) => `<section><h3>${label}</h3><ul>${actions.map(({ description }) => {
    const [trigger, ...action] = description.split(" · ");
    return `<li><kbd>${escapeHtml(trigger)}</kbd><span>${escapeHtml(action.join(" · "))}</span></li>`;
  }).join("")}</ul></section>`).join("")}`;
  if (markup !== lastGestureHelpMarkup) {
    $("#gesture-help").innerHTML = markup;
    lastGestureHelpMarkup = markup;
  }
}

async function copyPlantYaml(mode: PlantTransferMode) {
  try {
    await navigator.clipboard.writeText(plantTransferYaml(plant, mode, {
      positions,
      portOrder,
      ...(Object.keys(rateDisplayOverrides).length ? { rateDisplayOverrides } : {}),
      ...(blazeFuel.enabled || blazeFuel.heatedFuel !== defaultBlazeFuelSettings().heatedFuel ? { blazeFuel } : {}),
    }));
    setStatus(`${mode === "full" ? "Full plant" : "Graph-only plant"} YAML copied to clipboard`);
  } catch {
    setStatus("Could not write to clipboard; allow clipboard access and try again");
  }
}

async function importPlantFromClipboard() {
  setMenuOpen(false);
  try {
    const transfer = parsePlantTransferYaml(await navigator.clipboard.readText());
    const missingRecipes = transfer.plant.components.flatMap((component) =>
      component.kind === "process" && !recipesById.has(component.recipeId) ? [component.recipeId] : []);
    if (missingRecipes.length) throw new Error(`Unknown recipe${missingRecipes.length === 1 ? "" : "s"}: ${missingRecipes.slice(0, 3).join(", ")}`);

    const defaults = positionsForImportedGraph(transfer.plant);
    const componentIds = new Set(transfer.plant.components.map(({ id }) => id));
    plant = canonicalizePlantResources(transfer.plant, itemTags, fluidTags);
    positions = transfer.mode === "full"
      ? { ...defaults, ...Object.fromEntries(Object.entries(transfer.layout!.positions).filter(([id]) => componentIds.has(id))) }
      : defaults;
    portOrder = transfer.mode === "full"
      ? canonicalizePortOrder(Object.fromEntries(Object.entries(transfer.layout!.portOrder).filter(([id]) => componentIds.has(id))), itemTags, fluidTags)
      : {};
    rateDisplayOverrides = transfer.layout?.rateDisplayOverrides ?? {};
    blazeFuel = normalizeBlazeFuelSettings(transfer.layout?.blazeFuel);
    selectionPopoverOpen = false;
    if (gesture?.kind === "box-select") marquee.setAttribute("hidden", "");
    selected = ""; selectedIds.clear(); pendingPort = undefined; previewPoint = undefined; gesture = undefined;
    repairInvalidSelfConnections();
    for (const component of plant.components) positions[component.id] ??= defaults[component.id] ?? { x: 80, y: 80 };
    setStatus(`${transfer.mode === "full" ? "Full plant" : "Graph-only plant"} imported from clipboard`);
    save(); render(); fitView();
  } catch (error) {
    setStatus(error instanceof Error ? `Import failed: ${error.message}` : "Import failed: clipboard access unavailable");
  }
}

function positionsForImportedGraph(graph: Plant): Record<string, Point> {
  const processes = graph.components.filter((component) => component.kind === "process");
  const processIds = new Set(processes.map(({ id }) => id));
  const outgoing = new Map(processes.map(({ id }) => [id, [] as string[]]));
  const incoming = new Map(processes.map(({ id }) => [id, 0]));
  for (const connection of graph.connections) {
    const from = connection.from.componentId, to = connection.to.componentId;
    if (!processIds.has(from) || !processIds.has(to)) continue;
    outgoing.get(from)!.push(to);
    incoming.set(to, incoming.get(to)! + 1);
  }

  const layers = new Map<string, number>();
  const assignFrom = (start: string, initial: number) => {
    const queue: Array<[string, number]> = [[start, initial]];
    while (queue.length) {
      const [id, layer] = queue.shift()!;
      if (layers.has(id)) continue;
      layers.set(id, layer);
      outgoing.get(id)?.forEach((next) => queue.push([next, layer + 1]));
    }
  };
  processes.filter(({ id }) => incoming.get(id) === 0).forEach(({ id }) => assignFrom(id, 0));
  let nextLayer = layers.size ? Math.max(...layers.values()) + 1 : 0;
  for (const { id } of processes) if (!layers.has(id)) assignFrom(id, nextLayer++);

  const grouped = new Map<number, string[]>();
  for (const { id } of processes) {
    const layer = layers.get(id) ?? 0;
    grouped.set(layer, [...(grouped.get(layer) ?? []), id]);
  }
  const positions: Record<string, Point> = {};
  for (const [layer, ids] of grouped) ids.forEach((id, row) => {
    positions[id] = { x: 80 + layer * 520, y: 80 + row * 420 };
  });

  const boundaryRows = new Map<string, number>();
  for (const component of graph.components) {
    if (component.kind === "process") continue;
    if (component.kind === "pool") {
      const neighbors = graph.connections.filter((edge) => edge.from.componentId === component.id || edge.to.componentId === component.id)
        .map((edge) => edge.from.componentId === component.id ? edge.to.componentId : edge.from.componentId)
        .map((id) => positions[id]).filter((point): point is Point => !!point);
      if (neighbors.length) positions[component.id] = {
        x: neighbors.reduce((sum, point) => sum + point.x, 0) / neighbors.length + 134,
        y: neighbors.reduce((sum, point) => sum + point.y, 0) / neighbors.length + 100,
      };
      continue;
    }
    const connection = graph.connections.find((edge) => component.kind === "supply"
      ? edge.from.componentId === component.id : edge.to.componentId === component.id);
    const processId = connection && (component.kind === "supply" ? connection.to.componentId : connection.from.componentId);
    const processPosition = processId ? positions[processId] : undefined;
    if (processPosition) {
      const row = boundaryRows.get(processId!) ?? 0;
      boundaryRows.set(processId!, row + 1);
      positions[component.id] = {
        x: processPosition.x + (component.kind === "supply" ? -210 : 360),
        y: processPosition.y + 60 + row * 92,
      };
    }
  }
  graph.components.forEach((component, index) => {
    positions[component.id] ??= { x: 80 + (index % 3) * 520, y: 80 + Math.floor(index / 3) * 420 };
  });
  return positions;
}

function isTextEntry(target: HTMLElement | null): boolean {
  return !!target && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName));
}

function fitView() {
  const fittedView = fitCanvasView(canvasState(), svg.getBoundingClientRect());
  if (!fittedView) return;
  view = fittedView;
  fittedScale = fittedView.scale;
  updateCanvasAndSelectionView();
}
function zoomAt(factor: number, point: Point) {
  const scale = clampCanvasZoom(view.scale * factor, fittedScale);
  const worldPoint = { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale };
  view = { scale, x: point.x - worldPoint.x * scale, y: point.y - worldPoint.y * scale }; updateCanvasAndSelectionView();
}
function screenPoint(event: MouseEvent | WheelEvent): Point { const rect = svg.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; }
function toWorld(p: Point): Point { return { x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale }; }
function center(): Point { return { x: svg.clientWidth / 2, y: svg.clientHeight / 2 }; }
function midpoint(a: Point, b: Point): Point { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
function distance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.y - b.y); }
function short(id: string): string { return potionMixName(id) ?? id.split(":").at(-1)!.replaceAll("_", " "); }
function nextId(prefix: string): string {
  const id = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${id}`;
}
function setStatus(message: string) { $("#status").textContent = message; }
function escapeHtml(value: string): string { return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]!); }
function tagFallback(id: string): string { return id.split(":").at(-1)?.slice(0, 3).toUpperCase() ?? "?"; }
function positionTagPreview(event: PointerEvent) {
  const margin = 10, gap = 14;
  const bounds = tagPreview.getBoundingClientRect();
  const left = event.clientX + gap + bounds.width <= window.innerWidth - margin ? event.clientX + gap : event.clientX - gap - bounds.width;
  const top = event.clientY + gap + bounds.height <= window.innerHeight - margin ? event.clientY + gap : event.clientY - gap - bounds.height;
  tagPreview.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - bounds.width - margin))}px`;
  tagPreview.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - bounds.height - margin))}px`;
}
function load<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(`createrate:${key}`) ?? "null") ?? fallback; } catch { return fallback; } }
function loadPlant(): Plant {
  const stored = load<Plant>("plant", createPlant("main"));
  return {
    ...stored,
    constraints: (stored.constraints ?? []).map((constraint) =>
      "kind" in constraint ? constraint : { ...constraint, kind: "bound" as const }) as PlantConstraint[],
  };
}
function save() {
  persist();
  history.commit(editState());
}

function editState() {
  return { plant, positions, portOrder, rateDisplayOverrides, blazeFuel, chainRules, rateDisplayUnits: getRateDisplayUnits() };
}

function restoreEdit(direction: "undo" | "redo") {
  if (gesture?.kind === "move" || gesture?.kind === "duplicate") cancelNodeDrag();
  const state = history[direction]();
  if (!state) return;
  dispatchGesture("dialog.close");
  clearTimeout(gesture?.timer);
  gesture = undefined;
  pointers.clear();
  marquee.setAttribute("hidden", "");
  selectionPopoverOpen = false;
  selected = "";
  selectedIds.clear();
  selectedFlowIds.clear();
  pendingPort = undefined;
  previewPoint = undefined;
  lastTap = undefined;
  ({ plant, positions, portOrder, rateDisplayOverrides, blazeFuel, chainRules } = state);
  if (chainTarget && $<HTMLDialogElement>("#chain-target").open && JSON.stringify(chainTarget.rules) !== JSON.stringify(chainRules)) {
    requestChainOptions(chainTarget.target, chainTarget.recipe);
  }
  if (JSON.stringify(getRateDisplayUnits()) !== JSON.stringify(state.rateDisplayUnits)) setRateDisplayUnits(state.rateDisplayUnits);
  persist();
  render();
  const { width, height } = svg.getBoundingClientRect();
  if (plant.components.length && width > 0 && height > 0 &&
      !marqueeSelection(canvasState(), toWorld({ x: 0, y: 0 }), toWorld({ x: width, y: height })).size) fitView();
  setStatus(direction === "undo" ? "Undid last edit" : "Redid last edit");
}

function persist() {
  localStorage.setItem("createrate:plant", JSON.stringify(plant));
  localStorage.setItem("createrate:positions", JSON.stringify(positions));
  localStorage.setItem("createrate:port-order", JSON.stringify(portOrder));
  const storedRules = localStorage.getItem("createrate:chain-rules");
  const nextRules = JSON.stringify(chainRules);
  if (nextRules !== (storedRules ?? "{}")) localStorage.setItem("createrate:chain-rules", nextRules);
  saveRateDisplayOverrides();
  saveBlazeFuel();
}

function saveBlazeFuel() {
  const key = "createrate:blaze-fuel";
  const stored = localStorage.getItem(key);
  const defaults = JSON.stringify(defaultBlazeFuelSettings());
  const next = JSON.stringify(blazeFuel);
  if (next !== (stored ?? defaults)) localStorage.setItem(key, next);
}

function saveRateDisplayOverrides() {
  if (recipeCatalogLoaded) rateDisplayOverrides = pruneRateDisplayOverrides(rateDisplayOverrides, plant, recipesById);
  const key = "createrate:rate-display-overrides";
  const stored = localStorage.getItem(key);
  const next = JSON.stringify(rateDisplayOverrides);
  if (next !== (stored ?? "{}")) localStorage.setItem(key, next);
}
