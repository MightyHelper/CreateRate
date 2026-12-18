import { createRecipeChainPlanner } from "../core/recipe-chain.ts";
import type { RecipeChainRoute } from "../core/recipe-chain.ts";
import type { Resource } from "../plant.ts";
import type { Recipe } from "../recipes.ts";

export type ChainTargetRequest = { id: number; target: Resource };
export type ChainTargetOptions = {
  route: RecipeChainRoute;
  options: Pick<Recipe, "id" | "method">[];
};
export type ChainTargetResponse = { id: number } & (ChainTargetOptions | { error: string });

async function loadPlanner() {
  const response = await fetch(new URL("browser-recipes.json", self.location.href));
  if (!response.ok) throw new Error("Could not load recipes for automatic planning");
  const catalog = await response.json() as Recipe[] | { recipes: Recipe[] };
  return createRecipeChainPlanner(Array.isArray(catalog) ? catalog : catalog.recipes);
}

let planner: ReturnType<typeof loadPlanner> | undefined;

self.onmessage = async ({ data: { id, target } }: MessageEvent<ChainTargetRequest>) => {
  let result: ChainTargetResponse;
  try {
    const search = await (planner ??= loadPlanner());
    result = {
      id,
      route: search.defaultRoute(target),
      options: search.alternatives(target).map(({ id, method }) => ({ id, method })),
    };
  } catch (error) {
    planner = undefined;
    result = { id, error: error instanceof Error ? error.message : "Could not find recipes for this target" };
  }
  self.postMessage(result);
};
