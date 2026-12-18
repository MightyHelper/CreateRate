import type { PlantConnection, PlantConstraint } from "../plant.ts";

export const operatingPrefix = "chain-operating";
export const byproductPrefix = "chain-byproduct";
export const defaultRecipeRpm = 256;
export const defaultRecipeStackSize = 1;

export function isGeneratedOperatingConstraint({ id, target, ...constraint }: PlantConstraint): boolean {
  return id.startsWith(`${operatingPrefix}-`) && constraint.kind === "bound" && constraint.relation === "equals" &&
    (target.kind === "rpm" && constraint.value === defaultRecipeRpm ||
      target.kind === "stack-size" && constraint.value === defaultRecipeStackSize);
}

export function generatedByproductSinkId(connectionId: string): string {
  return `${connectionId}-sink`;
}

export function isGeneratedByproductOutlet(edge: PlantConnection): boolean {
  return edge.secondary === true && edge.id.startsWith(`${byproductPrefix}-`) &&
    edge.to.componentId === generatedByproductSinkId(edge.id);
}
