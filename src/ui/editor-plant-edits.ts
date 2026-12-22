import {
  addPlantBoundaryAtPort,
  addPlantComponent,
  addPlantRecipe,
  addPlantRecipeAtBoundary,
  addPlantRecipeAtPort,
  canAttachPlantResource,
  deletePlantFlow,
  deletePlantSelection,
  duplicatePlantSelection,
  expandPlantBoundary,
  insertPoolInPlantConnection,
  mergePlantResourceComponents,
  recipeOutputPorts,
  recipesForPlantBoundary,
  removeDisconnectedPlantBoundaries,
  repairInvalidPlantSelfConnections,
  resourceKey,
  resourcesMatch,
  splitPlantConnection,
} from "../core/index.ts";
import type { Plant, PlantComponent, Resource } from "../core/index.ts";
import { nbtContains } from "../resource-nbt.ts";
import type { Recipe } from "../recipes.ts";
import { nextId, setStatus, short } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { render } from "./editor-render.ts";
import { selectedConnections } from "./editor-selection.ts";
import { ui } from "./editor-services.ts";
import { catalog, editor, interaction } from "./editor-state.ts";
import { save } from "./editor-storage.ts";

function addRecipe(recipe: Recipe, position: Point) {
  const pending = interaction.pendingPort;
  const result = pending
    ? addPlantRecipeAtPort(editor.plant, recipe, pending, {
      createId: nextId,
      resourcesMatch: (a, b) => resourcesMatch(a, b, catalog.itemTags, catalog.fluidTags),
      findRecipe: (id) => catalog.recipesById.get(id),
    })
    : addPlantRecipe(editor.plant, recipe, nextId);
  editor.plant = result.plant;
  if (pending) { interaction.pendingPort = undefined; interaction.previewPoint = undefined; }
  editor.positions[result.processId] = position;
  placeRecipeBoundaries(result.createdComponents, result.processId, position);
  interaction.selectionPopoverOpen = false;
  interaction.selected = result.processId; interaction.selectedIds.clear(); interaction.selectedIds.add(result.processId); save(); render(); setStatus(pending ? "Process added and connected" : "Process added");
}

export function expandBoundary(component: Extract<PlantComponent, { kind: "supply" | "demand" }>, ctrlKey = false) {
  if (!catalog.recipeCatalogLoaded) return;
  const matchResource = (a: Resource, b: Resource) => resourcesMatch(a, b, catalog.itemTags, catalog.fluidTags);
  const action = component.kind === "supply"
    ? (ctrlKey ? "use" : "produce")
    : (ctrlKey ? "produce" : "use");
  const outputMatches = (resource: Resource) => component.kind === "demand"
    ? resourceKey(resource) === resourceKey(component.resource)
    : matchResource(resource, component.resource) && nbtContains(resource.nbt, component.resource.nbt) && editor.plant.connections.filter((edge) => edge.from.componentId === component.id)
      .every((edge) => canAttachPlantResource(editor.plant, resource, edge.to, (id) => catalog.recipesById.get(id)));
  const matchingRecipes = recipesForPlantBoundary(catalog.recipes, component, matchResource, action, outputMatches);
  const title = `${action[0].toUpperCase()}${action.slice(1)} ${short(component.resource.id)}`;
  ui.pickers.openRecipePicker(title, matchingRecipes, (recipe) => {
    const oldPosition = editor.positions[component.id] ?? { x: 0, y: 0 };
    const result = ctrlKey
      ? addPlantRecipeAtBoundary(editor.plant, component.id, recipe, { createId: nextId, resourcesMatch: matchResource })
      : expandPlantBoundary(editor.plant, component.id, recipe, { createId: nextId, resourcesMatch: matchResource, findRecipe: (id) => catalog.recipesById.get(id) });
    editor.plant = result.plant;
    for (const id of "removedComponentIds" in result ? result.removedComponentIds : []) delete editor.positions[id];
    const position = { x: oldPosition.x + (component.kind === "supply" ? (ctrlKey ? 260 : -260) : (ctrlKey ? -260 : 260)), y: oldPosition.y };
    editor.positions[result.processId] = position;
    placeRecipeBoundaries(result.createdComponents, result.processId, position);
    interaction.selectionPopoverOpen = false;
    interaction.selected = result.processId; interaction.selectedIds.clear(); interaction.selectedIds.add(result.processId);
    save(); render();
  });
}

function placeRecipeBoundaries(components: PlantComponent[], processId: string, position: Point) {
  let inputIndex = 0, outputIndex = 0;
  for (const component of components) {
    if (component.kind === "supply") editor.positions[component.id] = { x: position.x - 210, y: position.y + inputIndex++ * 92 };
    else if (component.kind === "demand") editor.positions[component.id] = { x: position.x + 360, y: position.y + outputIndex++ * 92 };
  }
}

export function deleteSelection() {
  const flows = selectedConnections();
  if (flows.length) {
    try {
      const removed: string[] = [];
      editor.plant = flows.reduce((next, { id }) => {
        const result = deletePlantFlow(next, id);
        removed.push(...result.removedComponentIds);
        return result.plant;
      }, editor.plant);
      for (const id of removed) delete editor.positions[id];
      interaction.selectionPopoverOpen = false;
      interaction.selected = ""; interaction.selectedFlowIds.clear(); save(); render();
      setStatus(flows.length === 1 ? "Flow deleted" : `${flows.length} flows deleted`);
    } catch (error) { setStatus(error instanceof Error ? error.message : "Could not delete flow"); }
    return;
  }
  const ids = [...interaction.selectedIds];
  const previousPositions = { ...editor.positions };
  let result: ReturnType<typeof deletePlantSelection>;
  try { result = deletePlantSelection(editor.plant, ids, nextId); }
  catch (error) { setStatus(error instanceof Error ? error.message : "Could not delete selection"); return; }
  editor.plant = result.plant;
  for (const id of result.removedComponentIds) { delete editor.positions[id]; delete editor.portOrder[id]; interaction.selectedIds.delete(id); }
  for (const { id, result: process } of result.processes) {
    const position = editor.positions[id] ?? previousPositions[id] ?? { x: 0, y: 0 };
    process.createdInputs.forEach((input, index) => { editor.positions[input.id] = { x: position.x, y: position.y + index * 92 }; });
    process.createdOutputs.forEach((output, index) => { editor.positions[output.id] = { x: position.x + 360, y: position.y + index * 92 }; });
  }
  interaction.selectionPopoverOpen = false;
  interaction.selected = interaction.selectedIds.values().next().value ?? "";
  if (result.deleted > 0) setStatus(result.mergedPools ? `Deleted ${result.deleted} node${result.deleted === 1 ? "" : "s"}; storage flows merged` : `Deleted ${result.deleted} selected node${result.deleted === 1 ? "" : "s"}`);
  save(); render();
}

export function pruneDisconnectedBoundaries(before: Plant) {
  const result = removeDisconnectedPlantBoundaries(editor.plant, before);
  editor.plant = result.plant;
  for (const id of result.removedComponentIds) { delete editor.positions[id]; interaction.selectedIds.delete(id); }
}

export function repairInvalidSelfConnections() {
  const result = repairInvalidPlantSelfConnections(editor.plant, { createId: nextId, findRecipe: (id) => catalog.recipesById.get(id) });
  editor.plant = result.plant;
  for (const sink of result.createdComponents) {
    if (sink.kind !== "demand") continue;
    const edge = editor.plant.connections.find((candidate) => candidate.to.componentId === sink.id);
    const process = edge && editor.plant.components.find((candidate) => candidate.id === edge.from.componentId);
    if (process?.kind !== "process") continue;
    const recipe = catalog.recipesById.get(process.recipeId);
    const index = recipeOutputPorts(recipe).findIndex((output) => resourceKey(output.resource) === resourceKey(sink.resource));
    const position = editor.positions[process.id] ?? { x: 0, y: 0 };
    editor.positions[sink.id] = { x: position.x + 360, y: position.y + Math.max(index, 0) * 92 };
  }
  if (result.removedConnectionIds.length) setStatus(`Removed ${result.removedConnectionIds.length} invalid self-connection${result.removedConnectionIds.length === 1 ? "" : "s"}`);
}

export function duplicateSelection(componentIds: string[]): string[] {
  const result = duplicatePlantSelection(editor.plant, componentIds, { createId: nextId, findRecipe: (id) => catalog.recipesById.get(id) });
  editor.plant = result.plant;
  const reverseIdMap = new Map([...result.componentIdMap].map(([originalId, copyId]) => [copyId, originalId]));
  for (const [originalId, copyId] of result.componentIdMap) {
    const order = editor.portOrder[originalId];
    if (order) editor.portOrder[copyId] = {
      ...(order.input ? { input: [...order.input] } : {}),
      ...(order.output ? { output: [...order.output] } : {}),
    };
    if (editor.positions[originalId]) editor.positions[copyId] = { ...editor.positions[originalId] };
  }
  for (const id of result.createdComponentIds) {
    if (reverseIdMap.has(id)) continue;
    const component = editor.plant.components.find(({ id: candidate }) => candidate === id);
    const edge = component?.kind === "supply"
      ? editor.plant.connections.find((candidate) => candidate.from.componentId === id)
      : editor.plant.connections.find((candidate) => candidate.to.componentId === id);
    const processId = component?.kind === "supply" ? edge?.to.componentId : edge?.from.componentId;
    const process = processId && editor.plant.components.find(({ id: candidate }) => candidate === processId);
    if (!component || process?.kind !== "process") continue;
    const originalProcessId = reverseIdMap.get(process.id);
    const origin = editor.positions[originalProcessId ?? ""] ?? { x: 0, y: 0 };
    const recipe = catalog.recipesById.get(process.recipeId);
    const list = component.kind === "supply" ? recipe?.inputs ?? [] : recipeOutputPorts(recipe);
    const index = list.findIndex((item) => resourceKey("resource" in item ? item.resource : item) === resourceKey(component.resource));
    editor.positions[id] = { x: origin.x + (component.kind === "supply" ? -210 : 360), y: origin.y + Math.max(index, 0) * 92 };
  }
  return result.createdComponentIds;
}

export function mergeBoundaries(sourceId: string, targetId: string) {
  const source = editor.plant.components.find(({ id }) => id === sourceId);
  const target = editor.plant.components.find(({ id }) => id === targetId);
  if (!source || !target || source.kind === "process" || target.kind === "process" || source.kind === "pool" || target.kind === "pool") return;
  try { editor.plant = mergePlantResourceComponents(editor.plant, sourceId, targetId, nextId); }
  catch (error) { setStatus(error instanceof Error ? error.message : "Could not merge resources"); return; }
  if (source.kind === target.kind) {
    delete editor.positions[sourceId];
    interaction.selectedIds.delete(sourceId); interaction.selected = targetId; interaction.selectedIds.add(targetId);
    save(); render(); setStatus("Resource squares merged");
    return;
  }
  save(); render(); setStatus("Source connected to sink");
}

export function splitConnection(connectionId: string, at: Point) {
  let result: ReturnType<typeof splitPlantConnection>;
  try { result = splitPlantConnection(editor.plant, connectionId, nextId); }
  catch { return; }
  editor.plant = result.plant;
  const { demandId, supplyId } = result;
  editor.positions[demandId] = { x: at.x - 40, y: at.y + 24 };
  editor.positions[supplyId] = { x: at.x + 40, y: at.y - 94 };
  interaction.selectionPopoverOpen = false;
  interaction.selected = ""; interaction.selectedIds.clear(); save(); render(); setStatus("Flow split into an output sink and input source");
}

export function insertPoolInConnection(connectionId: string, at: Point) {
  let result: ReturnType<typeof insertPoolInPlantConnection>;
  try { result = insertPoolInPlantConnection(editor.plant, connectionId, nextId); }
  catch { return; }
  editor.plant = result.plant;
  editor.positions[result.poolId] = { x: at.x - 26, y: at.y - 26 };
  interaction.selectionPopoverOpen = false;
  interaction.selected = result.poolId; interaction.selectedIds.clear(); interaction.selectedIds.add(result.poolId);
  save(); render(); setStatus("Storage pool inserted into flow");
}

export function openBackgroundPicker(itemPicker: boolean, location: Point) {
  if (!catalog.recipeCatalogLoaded) return;
  const pending = interaction.pendingPort;
  const cancelLink = pending ? () => {
    if (interaction.pendingPort === pending) ui.gestureFramework.dispatch("canvas.cancel-link");
  } : undefined;
  if (itemPicker) {
    const options = pending
      ? catalog.knownItems.filter((item) => canAttachPlantResource(editor.plant, item, pending, (id) => catalog.recipesById.get(id)))
      : catalog.knownItems;
    const kinds = pending
      ? pending.direction === "output" ? ["demand", "pool"] as const : ["supply", "pool"] as const
      : undefined;
    ui.pickers.openItemPicker(location, options, kinds, cancelLink);
    return;
  }
  const addAtLocation = (recipe: Recipe) => addRecipe(recipe, location);
  if (!pending) {
    ui.pickers.openRecipePicker("Add a process", catalog.recipes, addAtLocation);
    return;
  }
  const action = pending.direction === "output" ? "use" : "produce";
  const boundary = pending.direction === "output"
    ? { id: "pending-link", kind: "demand" as const, resource: pending.resource }
    : { id: "pending-link", kind: "supply" as const, resource: pending.resource };
  const matchResource = (a: Resource, b: Resource) => resourcesMatch(a, b, catalog.itemTags, catalog.fluidTags);
  const options = recipesForPlantBoundary(catalog.recipes, boundary, matchResource, action,
    (resource) => canAttachPlantResource(editor.plant, resource, pending, (id) => catalog.recipesById.get(id)));
  ui.pickers.openRecipePicker(`Connect ${short(pending.resource.id)} · choose a process`, options, addAtLocation, cancelLink);
}

export function addItemBoundary(kind: "supply" | "demand" | "pool", item: Resource, position: Point) {
  const pending = interaction.pendingPort;
  let id: string;
  if (pending) {
    const result = addPlantBoundaryAtPort(editor.plant, kind, item, pending, {
      createId: nextId,
      resourcesMatch: (a, b) => resourcesMatch(a, b, catalog.itemTags, catalog.fluidTags),
      findRecipe: (id) => catalog.recipesById.get(id),
    });
    editor.plant = result.plant;
    id = result.componentId;
    interaction.pendingPort = undefined; interaction.previewPoint = undefined;
  } else {
    id = nextId(kind === "supply" ? "source" : kind === "demand" ? "sink" : "pool");
    editor.plant = addPlantComponent(editor.plant, { id, kind, resource: item });
  }
  const size = kind === "pool" ? 52 : 70;
  editor.positions[id] = { x: position.x - size / 2, y: position.y - size / 2 };
  interaction.selectionPopoverOpen = false;
  interaction.selected = id; interaction.selectedIds.clear(); interaction.selectedIds.add(id);
  save(); render(); setStatus(pending ? `Connected ${item.id}` : `${kind === "supply" ? "Infinite input" : kind === "demand" ? "Infinite output" : "Storage pool"} added: ${item.id}`);
}
