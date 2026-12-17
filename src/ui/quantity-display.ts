import { plantQuantityState } from "../core/index.ts";
import type { plantProcessMetrics } from "../core/index.ts";
import type { Plant } from "../plant.ts";
import { formatNumber } from "./rate-display.ts";

export type QuantityRelation = "exact" | "minimum" | "maximum" | "approximate";
export type DisplayQuantity = { value: number; relation: QuantityRelation };

export function quantityText({ value, relation }: DisplayQuantity) {
  const prefix = { exact: "", minimum: "≥ ", maximum: "≤ ", approximate: "≈ " }[relation];
  return `${prefix}${formatNumber(value)}`;
}

export function addQuantities(a: DisplayQuantity, b: DisplayQuantity): DisplayQuantity {
  const relation = a.relation === "exact" ? b.relation
    : b.relation === "exact" || a.relation === b.relation ? a.relation : "approximate";
  return { value: a.value + b.value, relation };
}

export function machineCountDisplay(plant: Plant, componentId: string, measured?: number, multiplier = 1) {
  const state = plantQuantityState(plant, componentId, "machine-count", measured);
  const bounds = state.constraints.filter((constraint) => constraint.kind === "bound");
  const powerOfTwo = state.constraints.some(({ kind }) => kind === "power-of-two");
  const exact = bounds.find(({ relation }) => relation === "equals")?.value;
  const minimums = bounds.filter(({ relation }) => relation === "at-least").map(({ value }) => value);
  const maximums = bounds.filter(({ relation }) => relation === "at-most").map(({ value }) => value);
  const maximum = maximums.length ? Math.min(...maximums) : undefined;
  const minimum = measured !== undefined || minimums.length ? Math.max(measured ?? 0, ...minimums) : undefined;
  let quantity: DisplayQuantity | undefined;
  if (exact !== undefined && measured !== undefined) quantity = { value: measured, relation: "exact" };
  else if (exact === undefined && minimum !== undefined) {
    let value = Math.ceil(minimum);
    if (powerOfTwo) value = 2 ** Math.ceil(Math.log2(Math.max(value, 1)));
    quantity = { value, relation: "minimum" };
  } else if (exact === undefined && maximum !== undefined) quantity = { value: maximum, relation: "maximum" };

  if (!quantity) {
    const display = processQuantityDisplay(plant, componentId, "machine-count", measured, multiplier);
    return { ...display, text: !state.constrained && multiplier > 1 ? `? × ${multiplier}` : display.text, quantity };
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

export function stressQuantity({ stress, machineCountIsMinimum, machineCountIsMaximum }: ReturnType<typeof plantProcessMetrics>): DisplayQuantity | undefined {
  return stress === undefined ? undefined : { value: stress, relation: machineCountIsMinimum || machineCountIsMaximum ? "approximate" : "exact" };
}
