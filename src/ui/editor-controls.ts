import { createPlant, defaultBlazeFuelSettings } from "../core/index.ts";
import { $, menuItems, menuToggle, setStatus, world } from "./editor-dom.ts";
import { updateGestureHelp } from "./editor-gesture-help.ts";
import { render } from "./editor-render.ts";
import { activeFlowIds, closeSelectionPopover, dismissSelection } from "./editor-selection.ts";
import { ui } from "./editor-services.ts";
import { editor, interaction } from "./editor-state.ts";
import { save } from "./editor-storage.ts";

export function bindMenuToggle() {
  menuToggle.addEventListener("click", () => ui.gestureFramework.dispatch("controls.menu", { open: menuItems.hidden }));
}

export function bindMenuDismissal() {
  document.addEventListener("pointerdown", (event) => {
    if (!(event.target as Element).closest(".canvas-menu") && !menuItems.hidden) ui.gestureFramework.dispatch("controls.dismiss-menu");
  });
}

export function bindCanvasToolbar() {
  $("#fit-view").addEventListener("click", () => ui.gestureFramework.dispatch("controls.fit-view"));
  $("#add-process").addEventListener("click", () => ui.gestureFramework.dispatch("controls.add-process"));
  $("#add-item").addEventListener("click", () => ui.gestureFramework.dispatch("controls.add-item"));
}

export function bindPlantMenu() {
  $("#reset-plant").addEventListener("click", () => ui.gestureFramework.dispatch("controls.reset"));
  $("#export-full").addEventListener("click", () => ui.gestureFramework.dispatch("controls.export-full"));
  $("#export-graph").addEventListener("click", () => ui.gestureFramework.dispatch("controls.export-graph"));
  $("#import-plant").addEventListener("click", () => ui.gestureFramework.dispatch("controls.import"));
}

export function bindEditorShortcuts() {
  window.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement | null;
    const key = event.key.toLowerCase();
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.isComposing && !isTextEntry(target) && (key === "z" || key === "y")) {
      event.preventDefault();
      ui.gestureFramework.dispatch(key === "y" || event.shiftKey ? "canvas.redo" : "canvas.undo");
      return;
    }
    if (document.querySelector("dialog[open]")) {
      if (event.key === "Escape") { event.preventDefault(); ui.gestureFramework.dispatch("dialog.close"); }
      return;
    }
    if (event.key === "Escape") {
      if (!menuItems.hidden) { event.preventDefault(); ui.gestureFramework.dispatch("controls.dismiss-menu"); menuToggle.focus(); return; }
      if (interaction.gesture?.kind === "move" || interaction.gesture?.kind === "duplicate") {
        event.preventDefault(); ui.gestureFramework.dispatch("component.cancel-drag"); return;
      }
      if (interaction.pendingPort) { event.preventDefault(); ui.gestureFramework.dispatch("canvas.cancel-link"); return; }
      if (interaction.selectionPopoverOpen) { event.preventDefault(); closeSelectionPopover(); return; }
      if (interaction.selected || interaction.selectedIds.size) { event.preventDefault(); dismissSelection(); return; }
      if (ui.summaries.close()) { event.preventDefault(); return; }
    }
    if (target?.closest(".plant-summaries")) return;
    if ((event.key === "Enter" || event.key === " ") && target?.matches("[data-edge], g[data-component]")) {
      event.preventDefault();
      if (target.dataset.edge !== undefined) ui.gestureFramework.dispatch("arrow.select", { id: target.dataset.edge, focus: true, additive: event.ctrlKey || event.metaKey });
      else if (target.dataset.component !== undefined) {
        interaction.selectionPopoverOpen = false;
        interaction.selected = target.dataset.component; interaction.selectedIds = new Set([interaction.selected]); interaction.lastTap = undefined;
        render();
        world.querySelector<SVGGElement>(`g[data-component="${CSS.escape(interaction.selected)}"]`)?.focus();
      }
      return;
    }
    const formEntry = isTextEntry(target) || target?.tagName === "SELECT";
    if ((event.ctrlKey || event.metaKey) && key === "a" && !event.altKey && !formEntry) {
      event.preventDefault();
      ui.gestureFramework.dispatch("canvas.select-all");
      return;
    }
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    if (formEntry) return;
    if (interaction.selectedIds.size === 0 && activeFlowIds().size === 0) return;
    event.preventDefault(); ui.gestureFramework.dispatch("selection.delete");
  });
}

export function setMenuOpen(open: boolean) {
  if (menuItems.hidden === !open) return;
  if (!open && document.activeElement?.closest(".canvas-menu-items")) menuToggle.focus();
  menuItems.hidden = !open;
  menuToggle.setAttribute("aria-expanded", String(open));
  updateGestureHelp();
}

export function resetPlant() {
  if (!confirm("Reset the plant? This clears the canvas and the plant saved in this browser.")) return;
  setMenuOpen(false);
  interaction.selectionPopoverOpen = false;
  editor.plant = createPlant("main"); editor.positions = {}; editor.portOrder = {}; editor.blazeFuel = defaultBlazeFuelSettings(); interaction.selected = ""; interaction.selectedIds.clear(); interaction.pendingPort = undefined;
  save(); render(); setStatus("Plant reset");
}

function isTextEntry(target: HTMLElement | null): boolean {
  return !!target && (target.isContentEditable || /^(INPUT|TEXTAREA)$/.test(target.tagName));
}
