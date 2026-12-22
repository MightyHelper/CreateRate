import { canAttachPlantResource, recipeOutputPorts, resourceKey, togglePlantConnection } from "../core/index.ts";
import type { PlantComponent, PlantQuantityRef, PortRef } from "../core/index.ts";
import {
  clampCanvasZoom,
  marqueeSelection,
  orderedPorts,
  portPoint,
  processGeometry,
  renderCanvasInteractionPreview,
  resolveCanvasPort,
  updateEdgeTooltip,
} from "./canvas.ts";
import { cancelDrag, exceedsDragThreshold, HOLD_MS, isDoubleTap, isDraggingComponent, movedPositions, portGesture } from "./gestures.ts";
import { $, marquee, nextId, setStatus, short, svg } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { duplicateSelection, pruneDisconnectedBoundaries } from "./editor-plant-edits.ts";
import {
  canvasState,
  fittedScale,
  render,
  scheduledDragRender,
  scheduleDragRender,
  scheduleNodeMoveRender,
  screenPoint,
  toWorld,
  updateCanvasAndSelectionView,
} from "./editor-render.ts";
import { renderSelectionUi } from "./editor-selection.ts";
import { ui } from "./editor-services.ts";
import { catalog, editor, interaction } from "./editor-state.ts";
import { persist, save } from "./editor-storage.ts";

export function bindCanvasPointers() {
  $("#plant-canvas").addEventListener("pointerdown", pointerDown);
  $("#plant-canvas").addEventListener("pointermove", pointerMove);
  $("#plant-canvas").addEventListener("pointerup", pointerUp);
  $("#plant-canvas").addEventListener("pointercancel", pointerCancel);
  $("#plant-canvas").addEventListener("contextmenu", (event) => {
    const target = (event.target as Element).closest<SVGElement>("g[data-component], [data-edge]");
    if (!target) return;
    event.preventDefault();
    if ((event as PointerEvent).pointerType === "touch" || interaction.gesture?.pointerType && interaction.gesture.pointerType !== "mouse") return;
    if (target.dataset.edge !== undefined) {
      if (event.shiftKey || event.ctrlKey) ui.gestureFramework.dispatch("arrow.split", { id: target.dataset.edge, at: toWorld(screenPoint(event)) });
      else ui.gestureFramework.dispatch("arrow.edit", { id: target.dataset.edge });
      return;
    }
    if (target.dataset.component !== undefined) {
      interaction.lastTap = undefined;
      ui.gestureFramework.dispatch("component.edit", { id: target.dataset.component });
    }
  });
  $("#plant-canvas").addEventListener("wheel", (event) => {
    event.preventDefault(); ui.gestureFramework.dispatch("canvas.zoom", { factor: event.deltaY < 0 ? 1.1 : 1 / 1.1, point: screenPoint(event) });
  }, { passive: false });
}

function pointerDown(event: PointerEvent) {
  if (event.button === 2) return;
  const point = screenPoint(event); interaction.pointers.set(event.pointerId, point);
  svg.setPointerCapture(event.pointerId);
  if (interaction.pointers.size >= 2) {
    if (interaction.gesture?.kind !== "pinch") {
      ui.gestureFramework.dispatch("canvas.zoom", { event, points: [...interaction.pointers.values()].slice(0, 2) as [Point, Point] });
    }
    return;
  }
  if (event.button === 1) {
    ui.gestureFramework.dispatch("canvas.pan-middle", { event, point });
    return;
  }
  const target = (event.target as Element).closest<SVGElement>("g[data-component], [data-edge]");
  if (event.shiftKey && (event.pointerType === "mouse" || !target?.dataset.edge)) {
    ui.gestureFramework.dispatch("component.box-select", { event, point, background: !target });
    return;
  }
  const constraintTarget = (event.target as Element).closest<SVGElement>("[data-constraint-target]");
  if (constraintTarget) {
    const target = (event.target as Element).closest<SVGGElement>("g[data-component]");
    const component = target && editor.plant.components.find(({ id }) => id === target.dataset.component);
    if (component) {
      try {
        const quantity = JSON.parse(constraintTarget.dataset.constraintTarget!) as PlantQuantityRef;
        ui.gestureFramework.dispatch("constraint.move-node", { event, point, component, constraintTarget: quantity });
      } catch { return; }
      return;
    }
  }
  const portElement = (event.target as Element).closest<SVGElement>("[data-port]");
  const portComponent = portElement && editor.plant.components.find(({ id }) => id === portElement.dataset.component);
  if (portElement && portComponent) {
    const action = portGesture(event.pointerType, event.ctrlKey, portComponent.kind === "process");
    if (action === "hold-or-link") {
      startComponentGesture(event, point, portComponent, false, portFromElement(portElement));
      return;
    }
    if (action === "reorder-or-link") {
      ui.gestureFramework.dispatch("process.reorder-input-output", { event, point, port: portFromElement(portElement) });
      return;
    }
    if (action === "link") {
      interaction.gesture = { kind: "link", start: point, origin: point, port: portFromElement(portElement) };
      return;
    }
  }
  if (target?.dataset.component) {
    const component = editor.plant.components.find(({ id }) => id === target!.dataset.component)!;
    ui.gestureFramework.dispatch(event.pointerType === "mouse" && event.altKey ? "component.duplicate" : "component.move", { event, point, component });
    return;
  }
  if (target?.dataset.edge) {
    const id = target.dataset.edge;
    const flow: NonNullable<typeof interaction.gesture> = {
      kind: "flow", id, start: point, origin: point, pointerType: event.pointerType,
      constraintTarget: constraintTarget ? { kind: "connection-rate", connectionId: id } : undefined,
    };
    interaction.gesture = flow;
    if (event.pointerType !== "mouse") event.preventDefault();
    if (event.pointerType !== "mouse") flow.timer = window.setTimeout(() => {
      if (interaction.gesture !== flow) return;
      interaction.lastTap = undefined;
      interaction.gesture = undefined;
      if (event.shiftKey) ui.gestureFramework.dispatch("arrow.split", { id, at: toWorld(point) });
      else ui.gestureFramework.dispatch("arrow.edit", { id });
    }, HOLD_MS);
    return;
  }
  ui.gestureFramework.dispatch("background.pan", { event, point });
}

function pointerMove(event: PointerEvent) {
  if (event.pointerType === "mouse") updateEdgeTooltip(event, svg, interaction.view);
  const point = screenPoint(event);
  if (!interaction.pointers.has(event.pointerId)) {
    if (interaction.pendingPort) { interaction.previewPoint = toWorld(point); renderCanvasInteractionPreview(canvasState()); }
    return;
  }
  interaction.pointers.set(event.pointerId, point);
  if (interaction.pendingPort && interaction.gesture?.kind !== "port-reorder") interaction.previewPoint = toWorld(point);
  if (interaction.pointers.size >= 2 && interaction.gesture?.kind === "pinch") {
    const [a, b] = [...interaction.pointers.values()]; const mid = midpoint(a, b);
    const currentDistance = distance(a, b);
    if (!interaction.gesture.pinchDistance || interaction.gesture.pinchDistance < 1) {
      if (currentDistance >= 1) {
        interaction.gesture.start = mid;
        interaction.gesture.origin = { ...interaction.view };
        interaction.gesture.pinchDistance = currentDistance;
        interaction.gesture.pinchScale = interaction.view.scale;
      }
      return;
    }
    const scale = clampCanvasZoom(interaction.gesture.pinchScale! * currentDistance / interaction.gesture.pinchDistance, fittedScale);
    const worldAtMid = { x: (interaction.gesture.start.x - interaction.gesture.origin.x) / interaction.gesture.pinchScale!, y: (interaction.gesture.start.y - interaction.gesture.origin.y) / interaction.gesture.pinchScale! };
    interaction.view = { scale, x: mid.x - worldAtMid.x * scale, y: mid.y - worldAtMid.y * scale };
    updateCanvasAndSelectionView();
    if (interaction.pendingPort) renderCanvasInteractionPreview(canvasState());
    return;
  }
  if (!interaction.gesture) {
    if (interaction.pendingPort) { interaction.previewPoint = toWorld(point); renderCanvasInteractionPreview(canvasState()); }
    return;
  }
  classifyPointerMove(point);
  if (interaction.gesture.kind === "port-reorder") { interaction.previewPoint = toWorld(point); renderCanvasInteractionPreview(canvasState()); return; }
  if (interaction.gesture.kind === "box-select") {
    if (!interaction.gesture.moved) return;
    marquee.setAttribute("x", String(Math.min(interaction.gesture.start.x, point.x)));
    marquee.setAttribute("y", String(Math.min(interaction.gesture.start.y, point.y)));
    marquee.setAttribute("width", String(Math.abs(point.x - interaction.gesture.start.x)));
    marquee.setAttribute("height", String(Math.abs(point.y - interaction.gesture.start.y)));
    interaction.selectedIds = marqueeSelection(canvasState(), toWorld(interaction.gesture.start), toWorld(point));
    interaction.selected = interaction.selectedIds.values().next().value ?? "";
    scheduleDragRender(false); return;
  }
  if (interaction.gesture.kind === "duplicate") {
    let topologyChanged = false;
    if (interaction.gesture.moved && !interaction.gesture.duplicated) {
      interaction.gesture.ids = duplicateSelection(interaction.gesture.ids ?? []);
      topologyChanged = true;
      interaction.gesture.origins = Object.fromEntries(interaction.gesture.ids.map((id) => [id, { ...(editor.positions[id] ?? { x: 0, y: 0 }) }]));
      interaction.gesture.duplicated = true;
      interaction.selectedIds = new Set(interaction.gesture.ids);
      interaction.selected = interaction.gesture.ids[0] ?? "";
      setStatus(`Duplicating ${interaction.gesture.ids.length} nodes`);
    }
    if (interaction.gesture.moved && interaction.gesture.ids && interaction.gesture.origins) {
      Object.assign(editor.positions, movedPositions(interaction.gesture.origins, interaction.gesture.ids, interaction.gesture.start, point, interaction.view.scale));
      if (topologyChanged || scheduledDragRender !== undefined) scheduleDragRender(topologyChanged);
      else scheduleNodeMoveRender(interaction.gesture.ids);
    }
    return;
  }
  if (!interaction.gesture.moved) return;
  if (interaction.gesture.kind === "move" && interaction.gesture.id) {
    if (interaction.gesture.port && interaction.selected !== interaction.gesture.id) {
      interaction.selected = interaction.gesture.id;
      interaction.selectedIds = new Set(interaction.gesture.ids ?? [interaction.gesture.id]);
    }
    const origins = { ...interaction.gesture.origins, [interaction.gesture.id]: interaction.gesture.origins?.[interaction.gesture.id] ?? interaction.gesture.origin };
    Object.assign(editor.positions, movedPositions(origins, interaction.gesture.ids ?? [interaction.gesture.id], interaction.gesture.start, point, interaction.view.scale));
    scheduleNodeMoveRender(interaction.gesture.ids ?? [interaction.gesture.id]);
  } else if (interaction.gesture.kind === "pan") {
    interaction.view.x = interaction.gesture.origin.x + point.x - interaction.gesture.start.x; interaction.view.y = interaction.gesture.origin.y + point.y - interaction.gesture.start.y; updateCanvasAndSelectionView();
  }
}

function classifyPointerMove(point: Point) {
  if (!interaction.gesture || interaction.gesture.moved || interaction.gesture.kind === "pinch") return;
  const touch = interaction.gesture.pointerType !== undefined && interaction.gesture.pointerType !== "mouse";
  const threshold = interaction.gesture.kind === "reorder-or-link" ? 7
    : touch && (interaction.gesture.kind === "pending" || interaction.gesture.kind === "flow" || interaction.gesture.kind === "move") ? 10
      : interaction.gesture.kind === "pan" ? 6 : 4;
  if (!exceedsDragThreshold(interaction.gesture.start, point, threshold)) return;
  interaction.gesture.moved = true;
  interaction.lastTap = undefined;
  if (interaction.gesture.kind === "pending" || interaction.gesture.kind === "flow") clearTimeout(interaction.gesture.timer);
  if (interaction.gesture.kind === "pending" || interaction.gesture.kind === "flow" && touch) {
    interaction.gesture = { kind: "pan", button: 0, pointerType: interaction.gesture.pointerType, start: interaction.gesture.start, origin: { x: interaction.view.x, y: interaction.view.y }, moved: true };
    return;
  }
  if (interaction.gesture.kind === "move" && interaction.selectionPopoverOpen) {
    interaction.selectionPopoverOpen = false;
    renderSelectionUi();
    const component = editor.plant.components.find(({ id }) => id === interaction.gesture?.id);
    if (component) setStatus(`Moving ${component.kind === "process" ? "process" : component.kind === "pool" ? "pool" : "resource"}`);
  }
  if (interaction.gesture.kind === "reorder-or-link") {
    interaction.gesture.kind = "port-reorder";
    setStatus(`Reordering ${interaction.gesture.port?.direction}`);
  }
}

function pointerUp(event: PointerEvent) {
  if (!interaction.pointers.has(event.pointerId)) return;
  const point = screenPoint(event);
  const previous = interaction.pointers.get(event.pointerId)!;
  if (point.x !== previous.x || point.y !== previous.y) pointerMove(event);
  interaction.pointers.delete(event.pointerId); clearTimeout(interaction.gesture?.timer);
  if (interaction.gesture?.kind === "pinch") {
    if (interaction.pointers.size >= 2) {
      const [a, b] = [...interaction.pointers.values()];
      interaction.gesture = { kind: "pinch", pointerType: event.pointerType, start: midpoint(a, b), origin: { ...interaction.view }, pinchDistance: distance(a, b), pinchScale: interaction.view.scale };
    } else if (interaction.pointers.size === 1) {
      const [remaining] = [...interaction.pointers.values()];
      interaction.gesture = { kind: "pan", button: 0, pointerType: event.pointerType, start: remaining, origin: { x: interaction.view.x, y: interaction.view.y }, moved: true };
    } else {
      interaction.gesture = undefined;
      persist();
    }
    return;
  }
  if (isOutsideViewport(event) && (interaction.gesture?.kind === "move" || interaction.gesture?.kind === "duplicate")) {
    ui.gestureFramework.dispatch("component.cancel-drag");
    return;
  }
  if (interaction.gesture?.kind === "link" || interaction.gesture?.kind === "reorder-or-link" || interaction.gesture?.kind === "pending" && interaction.gesture.port) {
    if (interaction.gesture.port && !interaction.gesture.moved) {
      interaction.lastTap = undefined;
      ui.gestureFramework.dispatch("port.connect", { port: interaction.gesture.port, touch: interaction.gesture.kind === "pending" });
    }
    interaction.gesture = undefined; persist(); return;
  }
  if (interaction.gesture?.kind === "flow") {
    if (!interaction.gesture.moved) {
      interaction.lastTap = undefined;
      const additive = event.ctrlKey || event.metaKey;
      if (interaction.gesture.constraintTarget && !additive) ui.gestureFramework.dispatch("constraint.edit", interaction.gesture.constraintTarget);
      else ui.gestureFramework.dispatch("arrow.select", { id: interaction.gesture.id, additive });
    }
    interaction.gesture = undefined; return;
  }
  if (interaction.gesture?.kind === "port-reorder") {
    if (interaction.gesture.port) reorderPort(interaction.gesture.port, toWorld(screenPoint(event)));
    interaction.gesture = undefined; interaction.previewPoint = undefined; renderCanvasInteractionPreview(canvasState()); persist(); return;
  }
  if (interaction.gesture?.kind === "box-select") {
    marquee.setAttribute("hidden", "");
    if (!interaction.gesture.moved && interaction.gesture.background) handleBackgroundTap(point, true);
    else if (interaction.gesture.moved) render();
    interaction.gesture = undefined; persist(); return;
  }
  if (interaction.gesture?.kind === "move" && interaction.gesture.port && !interaction.gesture.moved) {
    interaction.lastTap = undefined;
  } else if (interaction.gesture?.constraintTarget && !interaction.gesture.moved) {
    interaction.lastTap = undefined;
    ui.gestureFramework.dispatch("constraint.edit", interaction.gesture.constraintTarget);
  } else {
    if (interaction.gesture?.kind === "pending" && !interaction.gesture.moved) {
      const component = editor.plant.components.find(({ id }) => id === interaction.gesture!.id);
      if (component) ui.gestureFramework.dispatch("component.select", { component, point: screenPoint(event), ctrlKey: event.ctrlKey, pointerType: event.pointerType, wasSelected: interaction.gesture.wasSelected, wasPopoverOpen: interaction.gesture.wasPopoverOpen });
    }
    if (interaction.gesture?.kind === "move" && interaction.gesture.pointerType === "mouse" && !interaction.gesture.moved) {
      const component = editor.plant.components.find(({ id }) => id === interaction.gesture!.id);
      if (component) ui.gestureFramework.dispatch("component.select", { component, point: screenPoint(event), ctrlKey: event.ctrlKey, pointerType: event.pointerType });
    }
  }
  if (interaction.gesture?.kind === "pan" && !interaction.gesture.moved && interaction.gesture.button !== 1) {
    handleBackgroundTap(point, false);
  }
  if (interaction.gesture?.kind === "move" && interaction.gesture.moved && interaction.gesture.id) {
    const element = document.elementFromPoint(event.clientX, event.clientY)?.closest<SVGElement>("[data-component]");
    const targetId = element?.dataset.component;
    if (targetId && targetId !== interaction.gesture.id) ui.gestureFramework.dispatch("boundary.merge", { sourceId: interaction.gesture.id, targetId });
  }
  if (interaction.gesture?.kind === "duplicate" && interaction.gesture.duplicated) setStatus(`Duplicated ${interaction.gesture.ids?.length ?? 0} nodes`);
  const movedComponent = (interaction.gesture?.kind === "move" || interaction.gesture?.kind === "duplicate") && interaction.gesture.moved;
  interaction.gesture = undefined;
  if (movedComponent) save();
  else persist();
  if (movedComponent) renderSelectionUi();
}

function handleBackgroundTap(point: Point, shiftKey: boolean) {
  ui.gestureFramework.dispatch("background.deselect");
  if (registerTap("background", point, shiftKey)) {
    const location = toWorld(point);
    window.setTimeout(() => ui.gestureFramework.dispatch(shiftKey ? "background.add-item" : "background.add-process", { location }), 0);
  }
}

export function registerTap(target: string, point: Point, modified: boolean) {
  const current = { target, point, modified, time: performance.now() };
  const double = isDoubleTap(interaction.lastTap, current);
  interaction.lastTap = double ? undefined : current;
  return double;
}

export function startCanvasPan({ event, point }: { event: PointerEvent; point: Point }) {
  svg.setPointerCapture(event.pointerId);
  interaction.gesture = { kind: "pan", button: event.button, pointerType: event.pointerType, start: point, origin: { x: interaction.view.x, y: interaction.view.y } };
  if (event.button === 1 || event.pointerType !== "mouse") event.preventDefault();
}

export function startCanvasPinch(event: PointerEvent, [a, b]: [Point, Point]) {
  svg.setPointerCapture(event.pointerId);
  clearTimeout(interaction.gesture?.timer);
  if (isDraggingComponent(interaction.gesture)) save();
  interaction.lastTap = undefined;
  if (interaction.gesture?.kind === "box-select") marquee.setAttribute("hidden", "");
  interaction.gesture = { kind: "pinch", pointerType: event.pointerType, start: midpoint(a, b), origin: { ...interaction.view }, pinchDistance: distance(a, b), pinchScale: interaction.view.scale };
}

export function startBoxSelect({ event, point, background = true }: { event: PointerEvent; point: Point; background?: boolean }) {
  interaction.selectionPopoverOpen = false;
  svg.setPointerCapture(event.pointerId);
  interaction.gesture = { kind: "box-select", start: point, origin: point, background };
  marquee.setAttribute("x", String(point.x)); marquee.setAttribute("y", String(point.y));
  marquee.setAttribute("width", "0"); marquee.setAttribute("height", "0");
  marquee.removeAttribute("hidden");
  event.preventDefault();
}

export function startPortAction({ event, point, port }: { event: PointerEvent; point: Point; port: PortRef }) {
  svg.setPointerCapture(event.pointerId);
  interaction.gesture = { kind: "reorder-or-link", port, start: point, origin: point };
  event.preventDefault();
}

export function startComponentMove({ event, point, component, constraintTarget }: { event: PointerEvent; point: Point; component: PlantComponent; constraintTarget?: PlantQuantityRef }) {
  startComponentGesture(event, point, component, false);
  if (interaction.gesture) interaction.gesture.constraintTarget = constraintTarget;
}

export function startComponentDuplicate({ event, point, component }: { event: PointerEvent; point: Point; component: PlantComponent }) {
  startComponentGesture(event, point, component, true);
}

function startComponentGesture(event: PointerEvent, point: Point, component: PlantComponent, duplicate: boolean, port?: PortRef) {
  const worldPoint = toWorld(point);
  const initialSelected = interaction.selected, initialSelectedIds = [...interaction.selectedIds];
  const wasSelected = interaction.selectedIds.has(component.id);
  const wasPopoverOpen = interaction.selectionPopoverOpen;
  svg.setPointerCapture(event.pointerId);
  const ids = wasSelected ? [...interaction.selectedIds] : [component.id];
  const origins = Object.fromEntries(ids.map((id) => [id, editor.positions[id] ?? (id === component.id ? worldPoint : { x: 0, y: 0 })]));
  if (event.pointerType === "mouse") {
    if (!port) {
      interaction.selectionPopoverOpen = false;
      interaction.selectedIds = new Set(ids);
      interaction.selected = component.id;
      renderSelectionUi();
    }
    interaction.gesture = { kind: duplicate ? "duplicate" : "move", id: component.id, ids, origins, pointerType: event.pointerType, start: point, origin: origins[component.id], ...(duplicate ? { initialPlant: editor.plant, initialPositions: { ...editor.positions }, initialPortOrder: { ...editor.portOrder }, initialSelected, initialSelectedIds } : {}) };
  } else {
    const pending: NonNullable<typeof interaction.gesture> = { kind: "pending", id: component.id, ids, origins, port, pointerType: event.pointerType, wasSelected, wasPopoverOpen, start: point, origin: origins[component.id] };
    pending.timer = window.setTimeout(() => {
      if (interaction.gesture !== pending) return;
      interaction.lastTap = undefined;
      pending.kind = "move";
      pending.start = interaction.pointers.get(event.pointerId) ?? pending.start;
      pending.constraintTarget = undefined;
      pending.port = undefined;
      ui.gestureFramework.dispatch("component.edit", { id: component.id });
    }, HOLD_MS);
    interaction.gesture = pending;
  }
  event.preventDefault();
}

function pointerCancel(event: PointerEvent) {
  interaction.pointers.delete(event.pointerId); clearTimeout(interaction.gesture?.timer);
  interaction.lastTap = undefined;
  if (interaction.gesture?.kind === "pinch") {
    if (interaction.pointers.size >= 2) {
      const [a, b] = [...interaction.pointers.values()];
      interaction.gesture = { kind: "pinch", pointerType: event.pointerType, start: midpoint(a, b), origin: { ...interaction.view }, pinchDistance: distance(a, b), pinchScale: interaction.view.scale };
      return;
    }
    if (interaction.pointers.size === 1) {
      const [remaining] = [...interaction.pointers.values()];
      interaction.gesture = { kind: "pan", button: 0, pointerType: event.pointerType, start: remaining, origin: { x: interaction.view.x, y: interaction.view.y }, moved: true };
      return;
    }
  }
  if (interaction.gesture?.kind === "move" || interaction.gesture?.kind === "duplicate") cancelNodeDrag();
  marquee.setAttribute("hidden", ""); interaction.gesture = undefined; interaction.previewPoint = undefined; renderCanvasInteractionPreview(canvasState());
}

export function cancelNodeDrag() {
  if (interaction.gesture) {
    const restored = cancelDrag(interaction.gesture, { plant: editor.plant, positions: editor.positions, portOrder: editor.portOrder, selected: interaction.selected, selectedIds: [...interaction.selectedIds] });
    ({ plant: editor.plant, positions: editor.positions, portOrder: editor.portOrder, selected: interaction.selected } = restored);
    interaction.selectedIds = new Set(restored.selectedIds);
  }
  interaction.gesture = undefined; interaction.previewPoint = undefined; interaction.lastTap = undefined; persist(); render(); setStatus("Drag cancelled");
}

function isOutsideViewport(event: PointerEvent): boolean {
  return event.clientX < 0 || event.clientY < 0 || event.clientX >= window.innerWidth || event.clientY >= window.innerHeight;
}

function portFromElement(target: SVGElement): PortRef {
  return resolveCanvasPort(editor.plant, catalog.recipesById, target.dataset);
}

function samePort(a: PortRef, b: PortRef): boolean {
  return a.componentId === b.componentId && a.direction === b.direction && resourceKey(a.resource) === resourceKey(b.resource);
}

export function handlePort(port: PortRef, touch = false) {
  interaction.selectionPopoverOpen = false;
  const component = editor.plant.components.find(({ id }) => id === port.componentId);
  if (component?.kind === "pool") {
    if (interaction.pendingPort?.componentId === component.id) { ui.gestureFramework.dispatch("canvas.cancel-link"); return; }
    port = { ...port, direction: interaction.pendingPort ? interaction.pendingPort.direction === "output" ? "input" : "output" : "output" };
  }
  if (interaction.pendingPort && samePort(interaction.pendingPort, port)) {
    ui.gestureFramework.dispatch("canvas.cancel-link");
    return;
  }
  if (!interaction.pendingPort) {
    interaction.pendingPort = port;
    const component = editor.plant.components.find(({ id }) => id === port.componentId);
    if (!component) return;
    interaction.previewPoint = portPoint(canvasState(), component, port.direction, port.resource);
    render();
    setStatus(`Selected ${port.direction} ${short(port.resource.id)}; ${touch ? "tap" : "Ctrl-click"} matching ${port.direction === "output" ? "input" : "output"}, or select this port again to cancel`);
    return;
  }
  const from = interaction.pendingPort.direction === "output" ? interaction.pendingPort : port;
  const to = interaction.pendingPort.direction === "input" ? interaction.pendingPort : port;
  try {
    if (!canAttachPlantResource(editor.plant, from.resource, to, (id) => catalog.recipesById.get(id))) throw new Error("Choose ports for matching materials");
    const before = editor.plant;
    const result = togglePlantConnection(editor.plant, { id: nextId("flow"), from, to });
    editor.plant = result.plant;
    interaction.pendingPort = undefined; interaction.previewPoint = undefined; if (!result.connected) pruneDisconnectedBoundaries(before); save(); render(); setStatus(result.connected ? "Flow connected" : "Flow removed");
  } catch (error) { interaction.pendingPort = undefined; interaction.previewPoint = undefined; render(); setStatus(error instanceof Error ? error.message : "Could not connect ports"); }
}

export function cancelPortLink() {
  interaction.pendingPort = undefined;
  interaction.previewPoint = undefined;
  render();
  setStatus("Link cancelled");
}

function reorderPort(port: PortRef, point: Point) {
  const component = editor.plant.components.find(({ id }) => id === port.componentId);
  if (component?.kind !== "process") return;
  const recipe = catalog.recipesById.get(component.recipeId);
  if (!recipe) return;
  const ports = port.direction === "input" ? recipe.inputs : recipeOutputPorts(recipe);
  const ordered = orderedPorts(editor.portOrder, component.id, port.direction, ports);
  const keys = ordered.map((item) => resourceKey("resource" in item ? item.resource : item));
  const sourceIndex = keys.indexOf(resourceKey(port.resource));
  if (sourceIndex < 0 || keys.length < 2) return;
  const processPosition = editor.positions[component.id] ?? { x: 0, y: 0 };
  const targetIndex = Math.max(0, Math.min(keys.length - 1, Math.round((point.y - processPosition.y - processGeometry(short(recipe.id), Math.max(recipe.inputs.length, recipeOutputPorts(recipe).length)).portTop) / 44)));
  if (targetIndex === sourceIndex) return;
  const [moved] = keys.splice(sourceIndex, 1);
  keys.splice(targetIndex, 0, moved);
  editor.portOrder[component.id] = { ...editor.portOrder[component.id], [port.direction]: keys };
  save(); render(); setStatus(`${port.direction === "input" ? "Inputs" : "Outputs"} reordered`);
}

function midpoint(a: Point, b: Point): Point { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

function distance(a: Point, b: Point): number { return Math.hypot(a.x - b.x, a.y - b.y); }
