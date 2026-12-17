import { defaultRateDisplayUnits, normalizeRateDisplayUnits, perMinuteToDisplayRate, rateDisplayUnit } from "../core/index.ts";
import type { RateDisplayUnits, Resource } from "../core/index.ts";
import type { RateValue } from "../plant-analysis.ts";

const storageKey = "rate-display-units";
let current = load();

export function getRateDisplayUnits(): RateDisplayUnits { return current; }

export function formatNumber(value: number): string { return new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(value); }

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
