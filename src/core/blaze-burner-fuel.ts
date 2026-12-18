import type { Plant } from "../plant.ts";
import type { PlantRateAnalysis } from "../plant-analysis.ts";
import type { Recipe } from "../recipes.ts";
import { plantProcessMetrics, plantQuantityState } from "./plant-analysis.ts";

export type BlazeHeatLevel = "heated" | "superheated";
export type HeatedBlazeFuelId =
  | "coal"
  | "charcoal"
  | "blaze_rod"
  | "dried_kelp_block"
  | "coal_block"
  | "lava_bucket"
  | "planks"
  | "blaze_cake_arm"
  | "blaze_cake_full";

export type BlazeFuelOption = {
  id: HeatedBlazeFuelId;
  itemId: string;
  label: string;
  shortLabel: string;
  burnTicks: number;
  superheats: boolean;
  note?: string;
};

export type BlazeFuelSettings = {
  enabled: boolean;
  heatedFuel: HeatedBlazeFuelId;
};

export type FuelQuantityRelation = "exact" | "minimum" | "maximum" | "approximate";
export type FuelQuantity = { value: number; relation: FuelQuantityRelation };

export type BlazeBurnerProcessInput = {
  componentId: string;
  recipeId: string;
  heatLevel: BlazeHeatLevel;
  burners?: FuelQuantity;
};

export type BlazeFuelProcessSummary = {
  componentId: string;
  recipeId: string;
  heatLevel: BlazeHeatLevel;
  fuel: BlazeFuelOption;
  burners?: FuelQuantity;
  perMinute?: FuelQuantity;
};

export type BlazeFuelTotal = {
  itemId: string;
  label: string;
  burners?: FuelQuantity;
  perMinute?: FuelQuantity;
  unresolved: boolean;
  notes: string[];
};

export type BlazeFuelSummary = {
  enabled: boolean;
  heatedFuel: HeatedBlazeFuelId;
  hasBurners: boolean;
  heatedProcesses: number;
  superheatedProcesses: number;
  missingBurners: number;
  byProcess: BlazeFuelProcessSummary[];
  totals: BlazeFuelTotal[];
};

// Create mc1.20.1-6.0.8.1 BlazeBurnerBlockEntity constants (20 ticks/second).
export const TICKS_PER_MINUTE = 20 * 60;
export const MAX_BLAZE_BURNER_HEAT_TICKS = 10_000;
export const BLAZE_CAKE_SUPERHEATED_TICKS = 3_200;
export const BLAZE_CAKE_HEATED_TAIL_TICKS = 1_000;

export const HEATED_BLAZE_FUELS: readonly BlazeFuelOption[] = [
  {
    id: "coal",
    itemId: "minecraft:coal",
    label: "Coal",
    shortLabel: "Coal",
    burnTicks: 1_600,
    superheats: false,
  },
  {
    id: "charcoal",
    itemId: "minecraft:charcoal",
    label: "Charcoal",
    shortLabel: "Charcoal",
    burnTicks: 1_600,
    superheats: false,
  },
  {
    id: "blaze_rod",
    itemId: "minecraft:blaze_rod",
    label: "Blaze rod",
    shortLabel: "Blaze rod",
    burnTicks: 2_400,
    superheats: false,
  },
  {
    id: "dried_kelp_block",
    itemId: "minecraft:dried_kelp_block",
    label: "Dried kelp block",
    shortLabel: "Dried kelp block",
    burnTicks: 4_000,
    superheats: false,
  },
  {
    id: "coal_block",
    itemId: "minecraft:coal_block",
    label: "Coal block",
    shortLabel: "Coal block",
    burnTicks: Math.min(16_000, MAX_BLAZE_BURNER_HEAT_TICKS),
    superheats: false,
    note: "Capped at 10,000 ticks (500 s) by Blaze Burner heat capacity.",
  },
  {
    id: "lava_bucket",
    itemId: "minecraft:lava_bucket",
    label: "Lava bucket",
    shortLabel: "Lava bucket",
    burnTicks: Math.min(20_000, MAX_BLAZE_BURNER_HEAT_TICKS),
    superheats: false,
    note: "Capped at 10,000 ticks (500 s) by Blaze Burner heat capacity; returns empty bucket.",
  },
  {
    id: "planks",
    itemId: "minecraft:oak_planks",
    label: "Planks / logs",
    shortLabel: "Planks / logs",
    burnTicks: 300,
    superheats: false,
  },
  {
    id: "blaze_cake_arm",
    itemId: "create:blaze_cake",
    label: "Blaze cake (mechanical arm)",
    shortLabel: "Blaze cake",
    burnTicks: BLAZE_CAKE_SUPERHEATED_TICKS,
    superheats: true,
    note: "Mechanical arm refeeds as soon as superheated decays to heated (3,200 ticks / 160 s).",
  },
  {
    id: "blaze_cake_full",
    itemId: "create:blaze_cake",
    label: "Blaze cake (full burn)",
    shortLabel: "Blaze cake",
    burnTicks: BLAZE_CAKE_SUPERHEATED_TICKS + BLAZE_CAKE_HEATED_TAIL_TICKS,
    superheats: false,
    note: "Uses 3,200 superheated + 1,000 heated tail ticks (4,200 ticks / 210 s); requires not refeeding while heated.",
  },
];

export const SUPERHEATED_BLAZE_FUEL: BlazeFuelOption = {
  id: "blaze_cake_arm",
  itemId: "create:blaze_cake",
  label: "Blaze cake",
  shortLabel: "Blaze cake",
  burnTicks: BLAZE_CAKE_SUPERHEATED_TICKS,
  superheats: true,
  note: "Superheated burners require blaze cakes (3,200 ticks / 160 s).",
};

const heatedFuelsById = new Map<HeatedBlazeFuelId, BlazeFuelOption>(
  HEATED_BLAZE_FUELS.map((fuel) => [fuel.id, fuel]),
);

export function defaultBlazeFuelSettings(): BlazeFuelSettings {
  return { enabled: false, heatedFuel: "coal" };
}

export function parseHeatedBlazeFuelId(value: unknown): HeatedBlazeFuelId | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase().replaceAll("-", "_");
  if (normalized === "blaze_cake") return "blaze_cake_arm";
  return heatedFuelsById.has(normalized as HeatedBlazeFuelId)
    ? normalized as HeatedBlazeFuelId
    : undefined;
}

export function normalizeBlazeFuelSettings(value: unknown): BlazeFuelSettings {
  const defaults = defaultBlazeFuelSettings();
  if (!value || typeof value !== "object") return defaults;
  const record = value as Record<string, unknown>;
  const enabled = typeof record.enabled === "boolean" ? record.enabled : defaults.enabled;
  const heatedFuel = parseHeatedBlazeFuelId(record.heatedFuel) ?? defaults.heatedFuel;
  return { enabled, heatedFuel };
}

export function blazeHeatLevel(recipe: Pick<Recipe, "heatRequirement"> | undefined): BlazeHeatLevel | undefined {
  if (recipe?.heatRequirement === "heated" || recipe?.heatRequirement === "superheated") {
    return recipe.heatRequirement;
  }
  return undefined;
}

export function heatedBlazeFuelOption(id: HeatedBlazeFuelId): BlazeFuelOption {
  return heatedFuelsById.get(id) ?? HEATED_BLAZE_FUELS[0];
}

export function fuelForHeatLevel(heatLevel: BlazeHeatLevel, settings: BlazeFuelSettings): BlazeFuelOption {
  return heatLevel === "superheated" ? SUPERHEATED_BLAZE_FUEL : heatedBlazeFuelOption(settings.heatedFuel);
}

export function fuelPerMinutePerBurner(fuel: Pick<BlazeFuelOption, "burnTicks">): number {
  return TICKS_PER_MINUTE / fuel.burnTicks;
}

export function summarizePlantBlazeFuel(
  processes: readonly BlazeBurnerProcessInput[],
  settings: BlazeFuelSettings,
): BlazeFuelSummary {
  const heatedProcesses = processes.filter(({ heatLevel }) => heatLevel === "heated").length;
  const superheatedProcesses = processes.filter(({ heatLevel }) => heatLevel === "superheated").length;
  const hasBurners = processes.length > 0;
  if (!settings.enabled || !hasBurners) {
    return {
      enabled: settings.enabled,
      heatedFuel: settings.heatedFuel,
      hasBurners,
      heatedProcesses,
      superheatedProcesses,
      missingBurners: 0,
      byProcess: [],
      totals: [],
    };
  }

  let missingBurners = 0;
  const byProcess: BlazeFuelProcessSummary[] = [];
  const totalsByItem = new Map<string, BlazeFuelTotal>();

  for (const entry of processes) {
    const fuel = fuelForHeatLevel(entry.heatLevel, settings);
    const perMinute: FuelQuantity | undefined = entry.burners
      ? { value: entry.burners.value * fuelPerMinutePerBurner(fuel), relation: entry.burners.relation }
      : undefined;
    byProcess.push({ ...entry, fuel, perMinute });

    const existing = totalsByItem.get(fuel.itemId) ?? {
      itemId: fuel.itemId,
      label: fuel.shortLabel,
      unresolved: false,
      notes: [],
    };
    if (fuel.note && !existing.notes.includes(fuel.note)) existing.notes.push(fuel.note);
    if (!entry.burners || !perMinute) {
      missingBurners++;
      existing.unresolved = true;
    } else {
      existing.burners = existing.burners ? combineQuantities(existing.burners, entry.burners) : entry.burners;
      existing.perMinute = existing.perMinute ? combineQuantities(existing.perMinute, perMinute) : perMinute;
    }
    totalsByItem.set(fuel.itemId, existing);
  }

  return {
    enabled: true,
    heatedFuel: settings.heatedFuel,
    hasBurners,
    heatedProcesses,
    superheatedProcesses,
    missingBurners,
    byProcess,
    totals: [...totalsByItem.values()],
  };
}

export function processBurnerQuantity(
  plant: Plant,
  componentId: string,
  recipe: Recipe | undefined,
  analysis?: PlantRateAnalysis,
): FuelQuantity | undefined {
  const { machineCount } = plantProcessMetrics(plant, componentId, recipe, analysis);
  const state = plantQuantityState(plant, componentId, "machine-count", machineCount);
  const bounds = state.constraints.filter((constraint) => constraint.kind === "bound");
  const powerOfTwo = state.constraints.some(({ kind }) => kind === "power-of-two");
  const exact = bounds.find(({ relation }) => relation === "equals")?.value;
  const minimums = bounds.filter(({ relation }) => relation === "at-least").map(({ value }) => value);
  const maximums = bounds.filter(({ relation }) => relation === "at-most").map(({ value }) => value);
  const maximum = maximums.length ? Math.min(...maximums) : undefined;
  const minimum = machineCount !== undefined || minimums.length ? Math.max(machineCount ?? 0, ...minimums) : undefined;
  if (exact !== undefined && machineCount !== undefined) return { value: machineCount, relation: "exact" };
  if (exact === undefined && minimum !== undefined) {
    let value = Math.ceil(minimum);
    if (powerOfTwo) value = 2 ** Math.ceil(Math.log2(Math.max(value, 1)));
    return { value, relation: "minimum" };
  }
  if (exact === undefined && maximum !== undefined) return { value: maximum, relation: "maximum" };
  return undefined;
}

export function plantBlazeFuelSummary(
  plant: Plant,
  findRecipe: (id: string) => Recipe | undefined,
  analysis: PlantRateAnalysis | undefined,
  settings: BlazeFuelSettings,
): BlazeFuelSummary {
  const processes: BlazeBurnerProcessInput[] = [];
  for (const component of plant.components) {
    if (component.kind !== "process") continue;
    const recipe = findRecipe(component.recipeId);
    const heatLevel = blazeHeatLevel(recipe);
    if (!heatLevel) continue;
    processes.push({
      componentId: component.id,
      recipeId: component.recipeId,
      heatLevel,
      burners: processBurnerQuantity(plant, component.id, recipe, analysis),
    });
  }
  return summarizePlantBlazeFuel(processes, settings);
}

function combineQuantities(a: FuelQuantity, b: FuelQuantity): FuelQuantity {
  const relation: FuelQuantityRelation = a.relation === "exact" ? b.relation
    : b.relation === "exact" || a.relation === b.relation ? a.relation : "approximate";
  return { value: a.value + b.value, relation };
}
