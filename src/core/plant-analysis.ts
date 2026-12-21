import { analyzePlantRates as analyze, strictlyLess } from "../plant-analysis.ts";
import { calculateStressImpact, calculateTiming, minimumOperatingRpm, requiredOperatingConditions, stressImpactPerMachine, supportsKineticConstraints, usesRotationalPower, validateOperatingConditions } from "../timing.ts";
import { resourceKey } from "../plant.ts";
import type { Plant } from "../plant.ts";
import type { PlantRateAnalysis } from "../plant-analysis.ts";
import type { Recipe } from "../recipes.ts";
import { recipeOutputPorts } from "../recipe-queries.ts";

export function analyzePlantRates(plant: Plant, recipes: Map<string, Recipe>): PlantRateAnalysis {
  return analyze(plant, {
    findRecipe: (id) => recipes.get(id),
    requiredOperatingConditions,
    calculateTiming,
    stressImpactPerMachine,
    usesRotationalPower,
    validateOperatingConditions,
    minimumOperatingRpm,
  });
}

export function machinesForOutputRate(targetRate: number, capacityPerMachine: number): number {
  const requiredMachines = targetRate / capacityPerMachine;
  const wholeMachines = Math.max(1, Math.round(requiredMachines));
  return strictlyLess(wholeMachines * capacityPerMachine, targetRate) ? Math.ceil(requiredMachines) : wholeMachines;
}

export function plantProcessMetrics(plant: Plant, componentId: string, recipe: Recipe | undefined, analysis?: PlantRateAnalysis) {
  const rpm = exactValue(plant, "rpm", componentId);
  const stackSize = exactValue(plant, "stack-size", componentId);
  let machineCount = exactValue(plant, "machine-count", componentId);
  let machineCountIsMinimum = false;
  let machineCountIsMaximum = false;
  const output = recipeOutputPorts(recipe)[0];
  if (machineCount === undefined && recipe && output) {
    const rate = analysis?.portRates.find(({ port }) => port.componentId === componentId && port.direction === "output" && resourceKey(port.resource) === resourceKey(output.resource))?.rate;
    const targetRate = rate && (rate.state === "constrained" || rate.state === "derived" ? rate.perMinute
      : rate.state === "underconstrained" ? rate.maximum ?? rate.minimum : undefined);
    if (targetRate !== undefined && targetRate > 0) {
      try {
        const timing = calculateTiming(recipe, rpm ?? 0, stackSize ?? 1);
        const capacity = timing.batchesPerMinute * timing.runsPerCycle * output.amount;
        if (capacity > 0) {
          machineCount = machinesForOutputRate(targetRate, capacity);
          machineCountIsMaximum = rate?.state === "underconstrained" && rate.maximum !== undefined;
          machineCountIsMinimum = !machineCountIsMaximum;
        }
      } catch { /* An unavailable operating condition leaves machine count unknown. */ }
    }
  }
  const stressPerMachine = !recipe ? undefined : !usesRotationalPower(recipe) ? 0
    : rpm !== undefined ? calculateStressImpact(recipe, rpm, 1) : undefined;
  const kinetic = recipe !== undefined && supportsKineticConstraints(recipe);
  return {
    rpm,
    machineCount,
    machineCountIsMinimum,
    machineCountIsMaximum,
    stackSize,
    stressPerMachine,
    requiresRpm: kinetic,
    tracksStress: kinetic,
  };
}

export function plantQuantityState(plant: Plant, componentId: string, kind: "rpm" | "machine-count" | "stress" | "stack-size", measured?: number) {
  const constraints = plant.constraints.filter((constraint) => "componentId" in constraint.target && constraint.target.kind === kind && constraint.target.componentId === componentId);
  return {
    constraints,
    measured,
    constrained: constraints.length > 0,
    exact: constraints.some((constraint) => constraint.kind === "bound" && constraint.relation === "equals"),
    integer: (kind === "machine-count" || kind === "stack-size") && !constraints.some((constraint) => constraint.kind === "integer"),
  };
}

export function machineCountQuantity(
  plant: Plant,
  componentId: string,
  { machineCount, machineCountIsMaximum }: Pick<ReturnType<typeof plantProcessMetrics>, "machineCount" | "machineCountIsMaximum">,
) {
  const state = plantQuantityState(plant, componentId, "machine-count", machineCount);
  const bounds = state.constraints.filter((constraint) => constraint.kind === "bound");
  const powerOfTwo = state.constraints.some(({ kind }) => kind === "power-of-two");
  const exact = bounds.find(({ relation }) => relation === "equals")?.value;
  const minimums = bounds.filter(({ relation }) => relation === "at-least").map(({ value }) => value);
  const maximums = bounds.filter(({ relation }) => relation === "at-most").map(({ value }) => value);
  if (machineCount !== undefined) {
    if (exact !== undefined) return { value: machineCount, relation: "exact" as const };
    if (machineCountIsMaximum) maximums.push(powerOfTwo ? 2 ** Math.ceil(Math.log2(machineCount)) : machineCount);
    else minimums.push(machineCount);
  }
  if (exact !== undefined) return undefined;
  if (minimums.length) {
    let value = Math.ceil(Math.max(...minimums));
    if (powerOfTwo) value = 2 ** Math.ceil(Math.log2(Math.max(value, 1)));
    return { value, relation: "minimum" as const };
  }
  if (maximums.length) return { value: Math.min(...maximums), relation: "maximum" as const };
  return undefined;
}

function exactValue(plant: Plant, kind: "rpm" | "stack-size" | "machine-count", componentId: string): number | undefined {
  const values = plant.constraints.filter((constraint) => constraint.kind === "bound" && constraint.relation === "equals" &&
    constraint.target.kind === kind && constraint.target.componentId === componentId).map(({ value }) => value);
  return values.length && values.every((value) => value === values[0]) ? values[0] : undefined;
}
