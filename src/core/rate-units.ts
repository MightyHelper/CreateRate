import unitsData from "../../data/rate-units.json";
import type { Resource } from "../plant.ts";

export type RatePeriodId = typeof unitsData.periods[number]["id"];
export type RateDisplayUnits = { amount: "items" | "stacks"; period: RatePeriodId; fluidAmount?: "buckets" };
export type RateDisplayOverrides = Record<string, RateDisplayUnits>;
export type RatePeriod = typeof unitsData.periods[number];

const periods = new Map(unitsData.periods.map((period) => [period.id, period]));

// Create's PotionFluidHandler fills a bottle with 250 mB.
export const millibucketsPerPotionBottle = 250;

export function isPotionFluid(resource: Resource): boolean {
  return resource.type === "fluid" && resource.id === "create:potion";
}

export function ratePeriods(): RatePeriod[] { return unitsData.periods; }
export function defaultRateDisplayUnits(): RateDisplayUnits { return { amount: "items", period: "minute" }; }

export function normalizeRateDisplayUnits(value: unknown): RateDisplayUnits {
  if (!value || typeof value !== "object") return defaultRateDisplayUnits();
  const units = value as Partial<RateDisplayUnits>;
  return {
    amount: units.amount === "stacks" ? "stacks" : "items",
    period: periods.has(units.period as RatePeriodId) ? units.period as RatePeriodId : "minute",
    ...(units.fluidAmount === "buckets" ? { fluidAmount: "buckets" } : {}),
  };
}

export function normalizeRateDisplayOverrides(value: unknown): RateDisplayOverrides {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([, units]) => units && typeof units === "object" && !Array.isArray(units))
    .map(([key, units]) => [key, normalizeRateDisplayUnits(units)]));
}

function amountScale(resource: Resource, display: RateDisplayUnits): number {
  if (resource.type === "fluid") return display.fluidAmount === "buckets" ? unitsData.millibucketsPerBucket : 1;
  return display.amount === "stacks" ? unitsData.itemsPerStack : 1;
}

export function perMinuteToDisplayRate(value: number, resource: Resource, display: RateDisplayUnits): number {
  return value * periods.get(display.period)!.minutes / amountScale(resource, display);
}

export function displayToPerMinuteRate(value: number, resource: Resource, display: RateDisplayUnits): number {
  const amount = amountScale(resource, display);
  const minutes = periods.get(display.period)!.minutes;
  if (amount === minutes) return value;
  const perMinute = value * amount / minutes;
  const nearestInteger = Math.round(perMinute);
  return Math.abs(perMinute - nearestInteger) <= Number.EPSILON * Math.abs(nearestInteger) ? nearestInteger : perMinute;
}

export function rateDisplayUnit(resource: Resource, display: RateDisplayUnits): string {
  const amount = resource.type === "fluid" ? display.fluidAmount === "buckets" ? "B" : "mB" : display.amount;
  return `${amount}/${periods.get(display.period)!.symbol}`;
}

export function itemsPerStack(): number { return unitsData.itemsPerStack; }
