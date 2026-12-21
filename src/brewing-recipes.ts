import vanillaBrewing from "../data/vanilla-brewing-1.20.1.json";
import type { Ingredient, Recipe, RecipeOutput } from "./recipes.ts";

const source = "vanilla-brewing-1.20.1.json";
const bottles = { regular: "potion", splash: "splash_potion", lingering: "lingering_potion" } as const;
type Bottle = keyof typeof bottles;

const batchSize = 3;
const durationTicks = 400;
const powderPerBatch = 1 / 20;

function item(id: string): Omit<Ingredient, "amount"> {
  return { type: "item", id: `minecraft:${id}` };
}

function potion(form: Bottle, effect: string) {
  return { ...item(bottles[form]), nbt: { Potion: `minecraft:${effect}` } };
}

function brew(form: Bottle, name: string, before: ReturnType<typeof potion>, after: string, reagent: string): Recipe {
  const output = potion(form, after);
  const inputs: Ingredient[] = [
    { ...before, amount: batchSize },
    { ...item(reagent), amount: reagent === "blaze_powder" ? 1 + powderPerBatch : 1 },
  ];
  if (reagent !== "blaze_powder") inputs.push({ ...item("blaze_powder"), amount: powderPerBatch });
  const outputs: RecipeOutput[] = [{ resource: output, amount: batchSize }];
  if (reagent === "dragon_breath") outputs.push({ resource: item("glass_bottle"), amount: 1 });
  return {
    id: `minecraft:brewing/${form}/${name}`,
    source,
    method: "brewing",
    machine: "brewing_stand",
    durationTicks,
    inputs,
    outputs,
    output,
    outputAmount: batchSize,
  };
}

export function* brewingRecipes(): Generator<Recipe> {
  const { mixes } = vanillaBrewing;
  const effects = new Set<string>();
  const routeCounts = new Map<string, number>();
  for (const [before, , after] of mixes) {
    effects.add(before).add(after);
    const route = `${after}_from_${before}`;
    routeCounts.set(route, (routeCounts.get(route) ?? 0) + 1);
  }
  for (const [before, reagent, after] of mixes) {
    const route = `${after}_from_${before}`;
    const name = routeCounts.get(route)! > 1 ? `${route}_with_${reagent}` : route;
    for (const form of Object.keys(bottles) as Bottle[]) {
      yield brew(form, name, potion(form, before), after, reagent);
    }
  }
  for (const effect of effects) {
    yield brew("splash", effect, potion("regular", effect), effect, "gunpowder");
    yield brew("lingering", effect, potion("splash", effect), effect, "dragon_breath");
  }
}
