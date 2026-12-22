import { defaultBlazeFuelSettings } from "../core/index.ts";
import { getRateDisplayUnits, pruneRateDisplayOverrides } from "./rate-display.ts";
import { createHistory } from "./history.ts";
import { catalog, editor } from "./editor-state.ts";

export const history = createHistory(editState());

export function save() {
  persist();
  history.commit(editState());
}

export function editState() {
  return {
    plant: editor.plant,
    positions: editor.positions,
    portOrder: editor.portOrder,
    rateDisplayOverrides: editor.rateDisplayOverrides,
    blazeFuel: editor.blazeFuel,
    chainRules: editor.chainRules,
    rateDisplayUnits: getRateDisplayUnits(),
  };
}

export function persist() {
  localStorage.setItem("createrate:plant", JSON.stringify(editor.plant));
  localStorage.setItem("createrate:positions", JSON.stringify(editor.positions));
  localStorage.setItem("createrate:port-order", JSON.stringify(editor.portOrder));
  const storedRules = localStorage.getItem("createrate:chain-rules");
  const nextRules = JSON.stringify(editor.chainRules);
  if (nextRules !== (storedRules ?? "{}")) localStorage.setItem("createrate:chain-rules", nextRules);
  saveRateDisplayOverrides();
  saveBlazeFuel();
}

function saveBlazeFuel() {
  const key = "createrate:blaze-fuel";
  const stored = localStorage.getItem(key);
  const defaults = JSON.stringify(defaultBlazeFuelSettings());
  const next = JSON.stringify(editor.blazeFuel);
  if (next !== (stored ?? defaults)) localStorage.setItem(key, next);
}

function saveRateDisplayOverrides() {
  if (catalog.recipeCatalogLoaded) editor.rateDisplayOverrides = pruneRateDisplayOverrides(editor.rateDisplayOverrides, editor.plant, catalog.recipesById);
  const key = "createrate:rate-display-overrides";
  const stored = localStorage.getItem(key);
  const next = JSON.stringify(editor.rateDisplayOverrides);
  if (next !== (stored ?? "{}")) localStorage.setItem(key, next);
}
