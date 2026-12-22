import { isDraggingComponent, gestureContextPath as resolveGestureContext } from "./gestures.ts";
import type { GestureContext, GestureModality, GestureState } from "./gestures.ts";
import { $, escapeHtml, menuItems, short } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { selectedConnections } from "./editor-selection.ts";
import { ui } from "./editor-services.ts";
import { editor, interaction } from "./editor-state.ts";

export function observeGestureHelp() {
  new MutationObserver(() => updateGestureHelp()).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
}

let helpPath: GestureContext[] = ["background", "canvas"];

let helpModality: GestureModality = matchMedia("(pointer: coarse)").matches ? "touch" : "mouse";

let helpPointer: Point | undefined;

let lastGestureHelpMarkup = "";

function updatePointerGestureHelp(event: PointerEvent) {
  helpPointer = { x: event.clientX, y: event.clientY };
  updateGestureHelp(document.elementFromPoint(event.clientX, event.clientY), event.pointerType === "touch" ? "touch" : "mouse");
}

export function bindPointerGestureHelp() {
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"] as const) {
    document.addEventListener(type, updatePointerGestureHelp, { passive: true });
  }
}

export function updateGestureHelp(target?: Element | null, modality?: GestureModality) {
  if (modality) helpModality = modality;
  if (!target && helpPointer) target = document.elementFromPoint(helpPointer.x, helpPointer.y);
  if (document.querySelector("dialog[open]")) helpPath = ["modal"];
  else if (target && !target.closest("#gesture-help")) helpPath = resolveGestureContext(target);
  const components = new Map(editor.plant.components.map((component) => [component.id, component]));
  const flows = selectedConnections();
  const selectedComponent = interaction.selectedIds.has(interaction.selected) ? components.get(interaction.selected) : undefined;
  const hoveredComponentId = target?.closest<SVGElement>("[data-component]")?.dataset.component;
  const hoveredComponent = hoveredComponentId ? components.get(hoveredComponentId) : undefined;
  const hoveredPort = target?.closest<SVGElement>("[data-port]");
  const hoveredResource = hoveredPort?.dataset.resource?.split(":").slice(1).join(":") ||
    (hoveredComponent && hoveredComponent.kind !== "process" ? hoveredComponent.resource.id : undefined);
  const state: GestureState = {
    modality: helpModality,
    pendingConnection: interaction.pendingPort !== undefined,
    selectionCount: interaction.selectedIds.size || flows.length,
    selectedKind: flows.length === 1 ? "arrow" : selectedComponent?.kind,
    hoveredKind: hoveredComponent?.kind,
    hoveredResource: hoveredResource ? short(hoveredResource) : undefined,
    hoveredDirection: hoveredPort?.dataset.port as "input" | "output" | undefined,
    menuOpen: !menuItems.hidden,
    draggingComponent: isDraggingComponent(interaction.gesture),
  };
  const groups = ui.gestureFramework.groups(helpPath, state);
  const markup = `<h2>Actions here</h2>${groups.map(({ label, actions }) => `<section><h3>${label}</h3><ul>${actions.map(({ description }) => {
    const [trigger, ...action] = description.split(" · ");
    return `<li><kbd>${escapeHtml(trigger)}</kbd><span>${escapeHtml(action.join(" · "))}</span></li>`;
  }).join("")}</ul></section>`).join("")}`;
  if (markup !== lastGestureHelpMarkup) {
    $("#gesture-help").innerHTML = markup;
    lastGestureHelpMarkup = markup;
  }
}
