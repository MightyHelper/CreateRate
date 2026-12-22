import { canonicalizePlantResources, collectRecipeItems, createRecipeChainPlanner, loadBrowserRecipeCatalog } from "../core/index.ts";
import { loadBrowserItemModels } from "../recipe-queries.ts";
import { canonicalizePortOrder, renderCanvas } from "./canvas.ts";
import { $, setStatus } from "./editor-dom.ts";
import { repairInvalidSelfConnections } from "./editor-plant-edits.ts";
import { canvasState, fitView, render, updateAnimationPlayback } from "./editor-render.ts";
import { catalog as editorCatalog, editor } from "./editor-state.ts";
import { editState, history, persist } from "./editor-storage.ts";

export function loadRecipeCatalog() {
  const loadingRecipes = "Loading recipes…";
  setStatus(loadingRecipes);
  loadBrowserRecipeCatalog().then((catalog) => {
    editorCatalog.recipes.push(...catalog.recipes);
    editorCatalog.itemTags = catalog.itemTags;
    editorCatalog.fluidTags = catalog.fluidTags;
    editorCatalog.itemIcons = catalog.itemIcons;
    editorCatalog.itemAnimations = catalog.itemAnimations;
    editorCatalog.itemModelIds = catalog.itemModelIds;
    editorCatalog.machineModelIds = catalog.machineModelIds;
    editorCatalog.machineModels = catalog.machineModels;
    editorCatalog.machineLayoutRules = catalog.machineLayoutRules;
    editorCatalog.knownItems = collectRecipeItems(editorCatalog.recipes, editorCatalog.itemTags, editorCatalog.fluidTags);
    editorCatalog.recipesById = new Map(editorCatalog.recipes.map((recipe) => [recipe.id, recipe]));
    editor.chainPlanner = createRecipeChainPlanner(editorCatalog.recipes);
    $("#plan-chain").disabled = false;
    editor.plant = canonicalizePlantResources(editor.plant, editorCatalog.itemTags, editorCatalog.fluidTags);
    editor.portOrder = canonicalizePortOrder(editor.portOrder, editorCatalog.itemTags, editorCatalog.fluidTags);
    editorCatalog.recipeCatalogLoaded = true;
    repairInvalidSelfConnections();
    persist();
    history.rebase(editState());
    fitView();
    if ($("#status").textContent === loadingRecipes) setStatus("Ready");
    render();
    void loadBrowserItemModels().then((models) => {
      if (!models) return;
      editorCatalog.itemModels = models;
      renderCanvas(canvasState());
      updateAnimationPlayback();
    });
  }).catch(() => setStatus("Could not load the generated recipe catalog; run make build"));
}
