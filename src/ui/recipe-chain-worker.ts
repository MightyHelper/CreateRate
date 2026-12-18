import { createRecipeChainPlanner } from "../core/recipe-chain.ts";
import type { RecipeChainRoute } from "../core/recipe-chain.ts";
import type { Resource } from "../plant.ts";
import type { Recipe } from "../recipes.ts";

export type ChainTargetRequest = { id: number; target: Resource };
export type ChainWorkerRequest = ChainTargetRequest | { recipes: Recipe[] };
export type ChainTargetOptions = {
  route: RecipeChainRoute;
  options: Pick<Recipe, "id" | "method">[];
};
export type ChainTargetResponse = { id: number } & (ChainTargetOptions | { error: string });

let planner: ReturnType<typeof createRecipeChainPlanner> | undefined;

self.onmessage = ({ data }: MessageEvent<ChainWorkerRequest>) => {
  if ("recipes" in data) {
    planner = createRecipeChainPlanner(data.recipes);
    return;
  }
  const { id, target } = data;
  let result: ChainTargetResponse;
  try {
    if (!planner) throw new Error("Automatic planning needs the loaded recipe catalog");
    result = {
      id,
      route: planner.defaultRoute(target),
      options: planner.alternatives(target).map(({ id, method }) => ({ id, method })),
    };
  } catch (error) {
    result = { id, error: error instanceof Error ? error.message : "Could not find recipes for this target" };
  }
  self.postMessage(result);
};
