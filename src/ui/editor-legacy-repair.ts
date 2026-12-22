import {
  legacyFluidConstraints,
  legacyFluidPorts,
  repairLegacyFluidConstraint,
  repairLegacyFluidPort,
  splitAndRepairLegacyFluidPort,
} from "../core/index.ts";
import type { PortRef, Resource } from "../core/index.ts";
import { $, escapeHtml, nextId } from "./editor-dom.ts";
import { render } from "./editor-render.ts";
import { catalog, editor } from "./editor-state.ts";
import { save } from "./editor-storage.ts";

export function bindLegacyRepair() {
  $("#legacy-repair-open").addEventListener("click", () => { renderLegacyRepair(); $("#legacy-repair").showModal(); });
  $("#legacy-repair-close").addEventListener("click", () => $("#legacy-repair").close());
  $("#legacy-repair-options").addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-legacy-port]");
    if (!button) return;
    const findRecipe = (id: string) => catalog.recipesById.get(id);
    const isConstraint = button.dataset.legacyKind === "constraint";
    const entries = isConstraint ? legacyFluidConstraints(editor.plant, findRecipe) : legacyFluidPorts(editor.plant, findRecipe);
    const entry = entries[Number(button.dataset.legacyPort)];
    const candidate = entry?.candidates[Number(button.dataset.legacyCandidate)];
    if (!entry || !candidate) return;
    try {
      if (button.dataset.legacySplit && "connectionId" in entry) {
        const edge = editor.plant.connections.find(({ id }) => id === entry.connectionId)!;
        const otherId = entry.port.direction === "input" ? edge.from.componentId : edge.to.componentId;
        const id = nextId("fluid-repair");
        editor.plant = splitAndRepairLegacyFluidPort(editor.plant, entry.connectionId, entry.port.direction, candidate, id, findRecipe);
        const original = editor.positions[otherId] ?? { x: 0, y: 0 };
        editor.positions[id] = { x: original.x + 90, y: original.y + 90 };
      } else {
        editor.plant = isConstraint && "constraintId" in entry
          ? repairLegacyFluidConstraint(editor.plant, entry.constraintId, candidate, findRecipe)
          : "connectionId" in entry ? repairLegacyFluidPort(editor.plant, entry.connectionId, entry.port.direction, candidate, findRecipe) : editor.plant;
      }
      save(); render(); renderLegacyRepair();
    } catch (error) {
      $("#legacy-repair-error").textContent = error instanceof Error ? error.message : "Could not repair this connection";
      $("#legacy-repair-error").hidden = false;
    }
  });
}

function renderLegacyRepair() {
  const ports = legacyFluidPorts(editor.plant, (id) => catalog.recipesById.get(id));
  const constraints = legacyFluidConstraints(editor.plant, (id) => catalog.recipesById.get(id));
  $("#legacy-repair-error").hidden = true;
  const renderEntry = (entry: { port: PortRef; candidates: Resource[] }, index: number, kind: string, id: string) => {
    const edge = kind === "connection" ? editor.plant.connections.find((item) => item.id === id) : undefined;
    const otherId = edge && (entry.port.direction === "input" ? edge.from.componentId : edge.to.componentId);
    const other = editor.plant.components.find((component) => component.id === otherId);
    const shared = other && other.kind !== "process" && editor.plant.connections.filter((item) => item.from.componentId === otherId || item.to.componentId === otherId).length > 1;
    return `<section><p>${escapeHtml(kind)} ${escapeHtml(id)} · ${escapeHtml(entry.port.componentId)} ${entry.port.direction} · ${escapeHtml(entry.port.resource.id)}</p>${shared ? "<p>Shared resource: splitting creates a separate source, sink, or pool for this flow. Existing resource constraints stay with the original.</p>" : ""}${entry.candidates.map((candidate, candidateIndex) => `<button type="button" data-legacy-kind="${kind}" data-legacy-port="${index}" data-legacy-candidate="${candidateIndex}" ${shared ? 'data-legacy-split="true"' : ""}>${shared ? "Split and use " : ""}${escapeHtml(candidate.nbt ? JSON.stringify(candidate.nbt) : candidate.id)}</button>`).join(" ")}</section>`;
  };
  $("#legacy-repair-options").innerHTML = ports.map((entry, index) => renderEntry(entry, index, "connection", entry.connectionId)).join("") + constraints.map((entry, index) => renderEntry(entry, index, "constraint", entry.constraintId)).join("") || "<p>No unresolved fluid ports remain.</p>";
}
