import {
  canonicalizePlantResources,
  defaultBlazeFuelSettings,
  normalizeBlazeFuelSettings,
  parsePlantTransferYaml,
  plantTransferYaml,
} from "../core/index.ts";
import type { Plant, PlantTransferMode } from "../core/index.ts";
import { canonicalizePortOrder } from "./canvas.ts";
import { setMenuOpen } from "./editor-controls.ts";
import { marquee, setStatus } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { repairInvalidSelfConnections } from "./editor-plant-edits.ts";
import { fitView, render } from "./editor-render.ts";
import { catalog, editor, interaction } from "./editor-state.ts";
import { save } from "./editor-storage.ts";

export async function copyPlantYaml(mode: PlantTransferMode) {
  try {
    await navigator.clipboard.writeText(plantTransferYaml(editor.plant, mode, {
      positions: editor.positions,
      portOrder: editor.portOrder,
      ...(Object.keys(editor.rateDisplayOverrides).length ? { rateDisplayOverrides: editor.rateDisplayOverrides } : {}),
      ...(editor.blazeFuel.enabled || editor.blazeFuel.heatedFuel !== defaultBlazeFuelSettings().heatedFuel ? { blazeFuel: editor.blazeFuel } : {}),
    }));
    setStatus(`${mode === "full" ? "Full plant" : "Graph-only plant"} YAML copied to clipboard`);
  } catch {
    setStatus("Could not write to clipboard; allow clipboard access and try again");
  }
}

export async function importPlantFromClipboard() {
  setMenuOpen(false);
  try {
    const transfer = parsePlantTransferYaml(await navigator.clipboard.readText());
    const missingRecipes = transfer.plant.components.flatMap((component) =>
      component.kind === "process" && !catalog.recipesById.has(component.recipeId) ? [component.recipeId] : []);
    if (missingRecipes.length) throw new Error(`Unknown recipe${missingRecipes.length === 1 ? "" : "s"}: ${missingRecipes.slice(0, 3).join(", ")}`);

    const defaults = positionsForImportedGraph(transfer.plant);
    const componentIds = new Set(transfer.plant.components.map(({ id }) => id));
    editor.plant = canonicalizePlantResources(transfer.plant, catalog.itemTags, catalog.fluidTags);
    editor.positions = transfer.mode === "full"
      ? { ...defaults, ...Object.fromEntries(Object.entries(transfer.layout!.positions).filter(([id]) => componentIds.has(id))) }
      : defaults;
    editor.portOrder = transfer.mode === "full"
      ? canonicalizePortOrder(Object.fromEntries(Object.entries(transfer.layout!.portOrder).filter(([id]) => componentIds.has(id))), catalog.itemTags, catalog.fluidTags)
      : {};
    editor.rateDisplayOverrides = transfer.layout?.rateDisplayOverrides ?? {};
    editor.blazeFuel = normalizeBlazeFuelSettings(transfer.layout?.blazeFuel);
    interaction.selectionPopoverOpen = false;
    if (interaction.gesture?.kind === "box-select") marquee.setAttribute("hidden", "");
    interaction.selected = ""; interaction.selectedIds.clear(); interaction.pendingPort = undefined; interaction.previewPoint = undefined; interaction.gesture = undefined;
    repairInvalidSelfConnections();
    for (const component of editor.plant.components) editor.positions[component.id] ??= defaults[component.id] ?? { x: 80, y: 80 };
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
