import {
  findRecipe,
  findRecipesProducing,
  listUnresolvedRecipes,
  listResourceTags,
  recipeSetVersion,
} from "./recipes.ts";
import type { Ingredient, Recipe } from "./recipes.ts";
import { canonicalizePlantResources, primaryOutputAmount } from "./recipe-queries.ts";
import {
  addPlantComponent,
  addPlantConstraint,
  connectPlantPorts,
  createPlant,
  deletePlantConnection,
  disconnectPlantPorts,
  removePlantComponent,
  removePlantConstraint,
  togglePlantConnection,
  redirectPlantConnectionTarget,
  resourceKey,
  setPlantConnectionSecondary,
  updatePlantConstraint,
} from "./plant.ts";
import type {
  Plant,
  PlantComponent,
  PlantConnection,
  PlantConstraint,
  PlantQuantityRef,
  PortRef,
  Resource,
} from "./plant.ts";
import { calculateTiming, minimumOperatingRpm, requiredOperatingConditions, stressImpactPerMachine, validateOperatingConditions } from "./timing.ts";
import { findFeasibleTimings } from "./timing.ts";
import type { FeasibleTimingRequest, FeasibleTimingResult, OperationTiming } from "./timing.ts";
import { analyzePlantRates as analyzePlantRatesWith, inspectPlant as inspectPlantWith } from "./plant-analysis.ts";
import type { PlantInspection, PlantRateAnalysis } from "./plant-analysis.ts";
import { machinesForOutputRate } from "./core/plant-analysis.ts";
export { parsePlantTransferYaml, plantTransferYaml } from "./core/plant-transfer.ts";
export type { PlantTransferDocument, PlantTransferLayout, PlantTransferMode } from "./core/plant-transfer.ts";
export {
  HEATED_BLAZE_FUELS,
  blazeHeatLevel,
  defaultBlazeFuelSettings,
  fuelForHeatLevel,
  fuelPerMinutePerBurner,
  normalizeBlazeFuelSettings,
  parseHeatedBlazeFuelId,
  plantBlazeFuelSummary,
  processBurnerQuantity,
  summarizePlantBlazeFuel,
} from "./core/blaze-burner-fuel.ts";
export type {
  BlazeBurnerProcessInput,
  BlazeFuelOption,
  BlazeFuelProcessSummary,
  BlazeFuelSettings,
  BlazeFuelSummary,
  BlazeFuelTotal,
  BlazeHeatLevel,
  HeatedBlazeFuelId,
} from "./core/blaze-burner-fuel.ts";
import {
  duplicatePlantSelection,
  bypassPlantPool,
  addPlantRecipe,
  addPlantRecipeAtPort,
  addPlantBoundaryAtPort,
  deletePlantProcess,
  expandPlantBoundary,
  machineLayoutForRecipe,
  ensurePlantOutputDestinations,
  isLastPlantProcessOutputDestination,
  mergePlantResourceComponents,
  removeDisconnectedPlantBoundaries,
  splitPlantConnection,
  insertPoolInPlantConnection,
} from "./core/index.ts";

export type { Recipe } from "./recipes.ts";
export {
  addPlantComponent,
  addPlantConstraint,
  connectPlantPorts,
  createPlant,
  deletePlantConnection,
  disconnectPlantPorts,
  removePlantComponent,
  removePlantConstraint,
  redirectPlantConnectionTarget,
  setPlantConnectionSecondary,
  togglePlantConnection,
  updatePlantConstraint,
  duplicatePlantSelection,
  bypassPlantPool,
  addPlantRecipe,
  addPlantRecipeAtPort,
  addPlantBoundaryAtPort,
  deletePlantProcess,
  expandPlantBoundary,
  machineLayoutForRecipe,
  ensurePlantOutputDestinations,
  isLastPlantProcessOutputDestination,
  mergePlantResourceComponents,
  removeDisconnectedPlantBoundaries,
  splitPlantConnection,
  insertPoolInPlantConnection,
};
export type { PlantEditDependencies } from "./core/index.ts";
export type { Plant, PlantComponent, PlantConnection, PlantConstraint, PlantQuantityRef, PortRef, Resource };
export type ResourceRate = { resource: Resource; perMinute: number };

export type { PlantIssue, PlantInspection, RateValue, PlantRateAnalysis } from "./plant-analysis.ts";

export type RecipeCapacity = OperationTiming & {
  inputLimitedOutputPerMinute: number;
  achievableOutputPerMinute: number;
  machinesForTarget: number;
  targetInputRates: Record<string, number>;
  inputsCanMeetTarget: boolean;
};

export function getRecipe(id: string): Recipe | undefined {
  return findRecipe(id);
}

export function recipesProducing(resource: string): Recipe[] {
  return findRecipesProducing(resource);
}

export function unresolvedRecipes() {
  return listUnresolvedRecipes();
}

export function version(): string {
  return recipeSetVersion();
}

export function timingForRecipe(recipeId: string, rpm: number, stackSize = 1): OperationTiming {
  return calculateTiming(requireRecipe(recipeId), rpm, stackSize);
}

export function feasibleTimingsForRecipe(recipeId: string, request: FeasibleTimingRequest): FeasibleTimingResult {
  return findFeasibleTimings(requireRecipe(recipeId), request);
}

export function capacityForRecipe(
  recipeId: string,
  rpm: number,
  inputRates: Record<string, number>,
  targetOutputPerMinute: number,
  stackSize = 1,
): RecipeCapacity {
  const recipe = requireRecipe(recipeId);
  const timing = calculateTiming(recipe, rpm, stackSize);
  const runsPerCycle = timing.runsPerCycle;
  if (!Number.isFinite(targetOutputPerMinute) || targetOutputPerMinute <= 0) {
    throw new Error("Target output rate must be greater than zero");
  }

  const missingInputs = recipe.inputs.filter((input) => inputRate(input, inputRates) === undefined);
  if (missingInputs.length > 0) {
    throw new Error(`Missing input rate for: ${missingInputs.map(resourceKey).join(", ")}`);
  }

  const inputLimitedBatchesPerMinute = Math.min(
    ...recipe.inputs.map((input) => inputRate(input, inputRates)! / (input.amount * runsPerCycle)),
  );
  const outputPerCycle = primaryOutputAmount(recipe) * runsPerCycle;
  const inputLimitedOutputPerMinute = inputLimitedBatchesPerMinute * outputPerCycle;
  const machinesForTarget = machinesForOutputRate(targetOutputPerMinute, timing.outputPerMinute);
  const targetBatchesPerMinute = targetOutputPerMinute / outputPerCycle;
  const targetInputRates = Object.fromEntries(
    recipe.inputs.map((input) => [resourceKey(input), input.amount * runsPerCycle * targetBatchesPerMinute]),
  );

  return {
    ...timing,
    inputLimitedOutputPerMinute,
    achievableOutputPerMinute: Math.min(inputLimitedOutputPerMinute, timing.outputPerMinute * machinesForTarget),
    machinesForTarget,
    targetInputRates,
    inputsCanMeetTarget: inputLimitedOutputPerMinute >= targetOutputPerMinute,
  };
}

export function inspectPlant(plant: Plant): PlantInspection {
  const { itemTags, fluidTags } = listResourceTags();
  return inspectPlantWith(canonicalizePlantResources(plant, itemTags, fluidTags), findRecipe);
}

export function analyzePlantRates(plant: Plant): PlantRateAnalysis {
  const { itemTags, fluidTags } = listResourceTags();
  return analyzePlantRatesWith(canonicalizePlantResources(plant, itemTags, fluidTags), { findRecipe, requiredOperatingConditions, calculateTiming, stressImpactPerMachine, validateOperatingConditions, minimumOperatingRpm });
}

function requireRecipe(id: string): Recipe {
  const recipe = findRecipe(id);
  if (!recipe) throw new Error(`Unknown recipe: ${id}`);
  return recipe;
}

function inputRate(input: Ingredient, rates: Record<string, number>): number | undefined {
  const exact = resourceKey(input);
  if (exact in rates) return rates[exact];
  if (!input.alternatives) return undefined;
  const available = input.alternatives.filter((id) => `${input.type}:${id}` in rates);
  if (available.length === 0) return undefined;
  return available.reduce((total, id) => total + rates[`${input.type}:${id}`], 0);
}

