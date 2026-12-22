import { marqueeSelection } from "./canvas.ts";
import { getRateDisplayUnits, setRateDisplayUnits } from "./rate-display.ts";
import { chainTarget, requestChainOptions } from "./editor-chain.ts";
import { $, marquee, setStatus, svg } from "./editor-dom.ts";
import { cancelNodeDrag } from "./editor-pointer.ts";
import { canvasState, fitView, render, toWorld } from "./editor-render.ts";
import { ui } from "./editor-services.ts";
import { editor, interaction } from "./editor-state.ts";
import { history, persist } from "./editor-storage.ts";

export function restoreEdit(direction: "undo" | "redo") {
  if (interaction.gesture?.kind === "move" || interaction.gesture?.kind === "duplicate") cancelNodeDrag();
  const state = history[direction]();
  if (!state) return;
  ui.gestureFramework.dispatch("dialog.close");
  clearTimeout(interaction.gesture?.timer);
  interaction.gesture = undefined;
  interaction.pointers.clear();
  marquee.setAttribute("hidden", "");
  interaction.selectionPopoverOpen = false;
  interaction.selected = "";
  interaction.selectedIds.clear();
  interaction.selectedFlowIds.clear();
  interaction.pendingPort = undefined;
  interaction.previewPoint = undefined;
  interaction.lastTap = undefined;
  ({ plant: editor.plant, positions: editor.positions, portOrder: editor.portOrder, rateDisplayOverrides: editor.rateDisplayOverrides, blazeFuel: editor.blazeFuel, chainRules: editor.chainRules } = state);
  if (chainTarget && $<HTMLDialogElement>("#chain-target").open && JSON.stringify(chainTarget.rules) !== JSON.stringify(editor.chainRules)) {
    requestChainOptions(chainTarget.target, chainTarget.recipe);
  }
  if (JSON.stringify(getRateDisplayUnits()) !== JSON.stringify(state.rateDisplayUnits)) setRateDisplayUnits(state.rateDisplayUnits);
  persist();
  render();
  const { width, height } = svg.getBoundingClientRect();
  if (editor.plant.components.length && width > 0 && height > 0 &&
      !marqueeSelection(canvasState(), toWorld({ x: 0, y: 0 }), toWorld({ x: width, y: height })).size) fitView();
  setStatus(direction === "undo" ? "Undid last edit" : "Redid last edit");
}
