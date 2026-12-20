import { constraintTargetsFor, defaultRateDisplayUnits, normalizeRateDisplayUnits, perMinuteToDisplayRate, rateDisplayUnit, resourceKey } from "../core/index.ts";
import type { Plant, PlantQuantityRef, RateDisplayUnits, Resource } from "../core/index.ts";
import type { RateDisplayOverrides } from "../core/rate-units.ts";
import { isPotionFluid, millibucketsPerPotionBottle } from "../core/rate-units.ts";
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

const standardNumberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const smallNumberFormat = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 2 });
const tinyNumberFormat = new Intl.NumberFormat(undefined, { notation: "scientific", maximumSignificantDigits: 2 });

export function formatNumber(value: number): string {
  if (value === 0) return "0";
  const magnitude = Math.abs(value);
  if (!Number.isFinite(value) || magnitude >= 0.01) return standardNumberFormat.format(value);
  return (magnitude >= 1e-4 ? smallNumberFormat : tinyNumberFormat).format(value);
}

export function flowWarningText(warning: ThroughputWarning, resource: Resource, units: RateDisplayUnits): string {
  return throughputWarningText(warning, (capacity) => rateText({ state: "derived", perMinute: capacity }, resource, units));
}

export function rateText(rate: RateValue | undefined, resource: Resource, units: RateDisplayUnits): string {
  if (rate?.state === "conflict") return "!";
  const unit = rateDisplayUnit(resource, units);
  const value = rateValueText(rate, (amount) => perMinuteToDisplayRate(amount, resource, units));
  let equivalent = "";
  if (value !== "?" && isPotionFluid(resource)) {
    const volumeUnits = { ...units, fluidAmount: undefined };
    const volumeUnit = rateDisplayUnit(resource, volumeUnits);
    const scale = units.fluidAmount === "buckets" ? 1 : millibucketsPerPotionBottle;
    const equivalentUnit = units.fluidAmount === "buckets" ? volumeUnit : volumeUnit.replace(/^mB/, "bottles");
    equivalent = ` (${rateValueText(rate, (amount) => perMinuteToDisplayRate(amount, resource, volumeUnits) / scale)} ${equivalentUnit})`;
  }
  const domain = rate?.state === "underconstrained" ? rate.powerOfTwo ? " · 2ⁿ" : rate.integer ? " · int" : "" : "";
  return `${value} ${unit}${equivalent}${domain}`;
}

function rateValueText(rate: Exclude<RateValue, { state: "conflict" }> | undefined, display: (amount: number) => number): string {
  if (!rate) return "?";
  if (rate.state !== "underconstrained") return formatNumber(display(rate.perMinute));
  const minimum = display(rate.minimum);
  const maximum = rate.maximum === undefined ? undefined : display(rate.maximum);
  return maximum === undefined ? minimum > 0 ? `≥ ${formatNumber(minimum)}` : "?"
    : minimum === maximum ? formatNumber(minimum) : minimum === 0 ? `≤ ${formatNumber(maximum)}` : `${formatNumber(minimum)}–${formatNumber(maximum)}`;
}

export function setRateDisplayUnits(units: RateDisplayUnits): void {
  current = normalizeRateDisplayUnits(units);
  try { localStorage.setItem(storageKey, JSON.stringify(current)); } catch { /* Display preference is optional. */ }
}

function load(): RateDisplayUnits {
  try { return normalizeRateDisplayUnits(JSON.parse(localStorage.getItem(storageKey) ?? "null")); }
  catch { return defaultRateDisplayUnits(); }
}
