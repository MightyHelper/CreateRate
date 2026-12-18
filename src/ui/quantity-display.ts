import { machineCountQuantity, plantQuantityState } from "../core/index.ts";
import type { plantProcessMetrics } from "../core/index.ts";
import type { Plant } from "../plant.ts";
import { exactConstraintValue, installedMachineLimit } from "../plant-analysis.ts";
import { formatNumber } from "./rate-display.ts";

export type QuantityRelation = "exact" | "minimum" | "maximum" | "approximate";
export type DisplayQuantity = { value: number; relation: QuantityRelation };
export const unknownMachineCount = "Machine count unavailable without a rate and supported timing, or a machine-count constraint.";

export function quantityText({ value, relation }: DisplayQuantity) {
  const prefix = { exact: "", minimum: "≥ ", maximum: "≤ ", approximate: "≈ " }[relation];
  return `${prefix}${formatNumber(value)}`;
}

export function addQuantities(a: DisplayQuantity, b: DisplayQuantity): DisplayQuantity {
  const relation = a.relation === "exact" ? b.relation
    : b.relation === "exact" || a.relation === b.relation ? a.relation : "approximate";
  return { value: a.value + b.value, relation };
}

export function machineCountDisplay(plant: Plant, componentId: string, metrics: ReturnType<typeof plantProcessMetrics>, multiplier = 1) {
  const measured = metrics.machineCount;
  const state = plantQuantityState(plant, componentId, "machine-count", measured);
  const bounds = state.constraints.filter((constraint) => constraint.kind === "bound");
  const powerOfTwo = state.constraints.some(({ kind }) => kind === "power-of-two");
  const maximums = bounds.filter(({ relation }) => relation === "at-most").map(({ value }) => value);
  const maximum = maximums.length ? Math.min(...maximums) : undefined;
  // Without a machine cap, size the setup to handle peak throughput.
  const quantity = machineCountQuantity(plant, componentId, {
    machineCount: measured,
    machineCountIsMaximum: maximum !== undefined && metrics.machineCountIsMaximum,
  });

  if (!quantity) {
    const display = processQuantityDisplay(plant, componentId, "machine-count", measured, multiplier);
    const unknown = multiplier > 1 ? `? × ${multiplier}` : "?";
    return { ...display, text: state.constrained ? `${unknown} · ${display.text}` : unknown, quantity };
  }
  if (quantity.relation === "exact") {
    return { ...processQuantityDisplay(plant, componentId, "machine-count", measured, multiplier), quantity };
  }
  const restrictions = [
    ...(quantity.relation === "minimum" && maximum !== undefined ? [quantityText({ relation: "maximum", value: maximum * multiplier })] : []),
    ...(powerOfTwo ? ["2ⁿ"] : []),
  ];
  const text = [quantityText({ ...quantity, value: quantity.value * multiplier }), ...restrictions].join(" · ");
  return { text, state: state.constrained ? "constrained" : "derived", quantity };
}

export function processQuantityDisplay(plant: Plant, componentId: string, kind: "rpm" | "machine-count" | "stress" | "stack-size", measurement: number | DisplayQuantity | undefined, multiplier = 1) {
  const measured = typeof measurement === "number" ? { value: measurement, relation: "exact" as const } : measurement;
  const state = plantQuantityState(plant, componentId, kind, measured?.value);
  const imposed = state.constraints.flatMap((constraint) => {
    if (constraint.kind === "integer") return ["int"];
    if (constraint.kind === "power-of-two") return ["2ⁿ"];
    const value = constraint.value * multiplier;
    return [constraint.relation === "equals" ? `= ${formatNumber(value)}` : quantityText({
      value, relation: constraint.relation === "at-least" ? "minimum" : "maximum",
    })];
  });
  if (state.integer && !imposed.includes("int")) imposed.push("int");
  const displayed = measured && quantityText(measured);
  const text = state.constrained ? state.exact || displayed === undefined ? imposed.join(" ") : `${displayed} (${imposed.join(" ")})`
    : displayed === undefined ? imposed.join(" ") || "?" : `${displayed}${imposed.length ? ` ${imposed.join(" ")}` : ""}`;
  return { text, state: state.constrained ? "constrained" : measured === undefined ? "underconstrained" : "derived" };
}

export function stressQuantity(plant: Plant, componentId: string, { stressPerMachine }: ReturnType<typeof plantProcessMetrics>, machines: DisplayQuantity | undefined): DisplayQuantity | undefined {
  if (stressPerMachine === 0) return { value: 0, relation: "exact" };
  if (stressPerMachine === undefined) return undefined;
  const exact = exactConstraintValue(plant, { kind: "stress", componentId });
  if (exact !== undefined) return { value: exact, relation: "exact" };
  if (machines?.relation === "exact" || machines?.relation === "minimum") {
    return { value: stressPerMachine * machines.value, relation: machines.relation };
  }
  // A throughput ceiling bounds the required setup, not the installed machine count.
  const count = installedMachineLimit(plant, componentId, stressPerMachine);
  return count === undefined ? undefined : { value: stressPerMachine * count, relation: "maximum" };
}
