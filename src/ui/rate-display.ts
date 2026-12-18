import { constraintTargetsFor, defaultRateDisplayUnits, normalizeRateDisplayUnits, perMinuteToDisplayRate, rateDisplayUnit, resourceKey } from "../core/index.ts";
import type { Plant, PlantQuantityRef, RateDisplayUnits, Resource } from "../core/index.ts";
import type { RateDisplayOverrides } from "../core/rate-units.ts";
import type { RateValue } from "../plant-analysis.ts";
import { throughputWarningText } from "../core/transport-throughput.ts";
import type { ThroughputWarning } from "../core/transport-throughput.ts";
import type { Recipe } from "../recipes.ts";

const storageKey = "rate-display-units";
let current = load();

export function getRateDisplayUnits(): RateDisplayUnits { return current; }

export function rateDisplayKey(target: PlantQuantityRef): string | undefined {
  if (target.kind === "connection-rate") return JSON.stringify([target.kind, target.connectionId]);
  if (target.kind === "port-rate") {
    const { componentId, direction, resource } = target.port;
    return JSON.stringify([target.kind, componentId, direction, resourceKey(resource)]);
  }
}

export function rateUnitsFor(target: PlantQuantityRef, overrides: RateDisplayOverrides | undefined, fallback = current): RateDisplayUnits {
  const key = rateDisplayKey(target);
  return (key && overrides?.[key]) || fallback;
}

export function pruneRateDisplayOverrides(overrides: RateDisplayOverrides, plant: Plant, recipes: Map<string, Recipe>): RateDisplayOverrides {
  if (!Object.keys(overrides).length) return overrides;
  const keys = new Set(plant.connections.map(({ id }) => rateDisplayKey({ kind: "connection-rate", connectionId: id })));
  for (const component of plant.components) {
    const recipe = component.kind === "process" ? recipes.get(component.recipeId) : undefined;
    for (const target of constraintTargetsFor(component, recipe)) keys.add(rateDisplayKey(target));
  }
  return Object.fromEntries(Object.entries(overrides).filter(([key]) => keys.has(key)));
}

export function formatNumber(value: number): string { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value); }

export function flowWarningText(warning: ThroughputWarning, resource: Resource, units: RateDisplayUnits): string {
  return throughputWarningText(warning, (capacity) =>
    `${formatNumber(perMinuteToDisplayRate(capacity, resource, units))} ${rateDisplayUnit(resource, units)}`);
}

export function rateText(rate: RateValue | undefined, resource: Resource, units: RateDisplayUnits): string {
  const unit = rateDisplayUnit(resource, units);
  if (!rate || rate.state === "underconstrained") {
    if (!rate) return `? ${unit}`;
    const minimum = perMinuteToDisplayRate(rate.minimum, resource, units);
    const maximum = rate.maximum === undefined ? undefined : perMinuteToDisplayRate(rate.maximum, resource, units);
    const range = maximum === undefined ? minimum > 0 ? `≥ ${formatNumber(minimum)}` : "?"
      : minimum === maximum ? formatNumber(minimum) : minimum === 0 ? `≤ ${formatNumber(maximum)}` : `${formatNumber(minimum)}–${formatNumber(maximum)}`;
    return `${range} ${unit}${rate.powerOfTwo ? " · 2ⁿ" : rate.integer ? " · int" : ""}`;
  }
  return rate.state === "conflict" ? "!" : `${formatNumber(perMinuteToDisplayRate(rate.perMinute, resource, units))} ${unit}`;
}

export function setRateDisplayUnits(units: RateDisplayUnits): void {
  current = normalizeRateDisplayUnits(units);
  try { localStorage.setItem(storageKey, JSON.stringify(current)); } catch { /* Display preference is optional. */ }
}

function load(): RateDisplayUnits {
  try { return normalizeRateDisplayUnits(JSON.parse(localStorage.getItem(storageKey) ?? "null")); }
  catch { return defaultRateDisplayUnits(); }
}
