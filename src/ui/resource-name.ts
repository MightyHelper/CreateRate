import potionColors from "../../data/potion-colors-1.20.1.json";
import type { Resource } from "../plant.ts";

export function potionDisplayName({ type, id, nbt }: Resource): string | undefined {
  const fluid = type === "fluid" && id === "create:potion";
  if (!fluid && (type !== "item" || !["minecraft:potion", "minecraft:splash_potion", "minecraft:lingering_potion"].includes(id))) return;
  if (typeof nbt?.Potion !== "string") return;
  const potion = nbt.Potion.includes(":") ? nbt.Potion : `minecraft:${nbt.Potion}`;
  if (!Object.hasOwn(potionColors.potions, potion)) return;
  const bottle = fluid ? nbt.Bottle : id;
  const form = bottle === "SPLASH" || bottle === "minecraft:splash_potion" ? "Splash "
    : bottle === "LINGERING" || bottle === "minecraft:lingering_potion" ? "Lingering " : "";
  const [variant, effect] = /^(?:(long|strong)_)?(.+)$/.exec(potion.slice("minecraft:".length))!.slice(1);
  switch (effect) {
    case "empty": return `${form}Uncraftable Potion`;
    case "water": return `${form}Water Bottle`;
    case "awkward": return `Awkward ${form}Potion`;
    case "mundane": return `Mundane ${form}Potion`;
    case "thick": return `Thick ${form}Potion`;
  }
  const name = effect === "turtle_master" ? "the Turtle Master" : effect.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  return `${form}Potion of ${name}${variant === "strong" ? " II" : variant === "long" ? " (long)" : ""}`;
}

export function resourceDisplayName(resource: Resource, name = resource.id): string {
  return potionDisplayName(resource) ?? (resource.nbt ? `${name} ${JSON.stringify(resource.nbt)}` : name);
}
