import potionColors from "../../data/potion-colors-1.20.1.json";
import type { NbtCompound } from "../resource-nbt.ts";

const potions: Readonly<Record<string, number[][]>> = potionColors.potions;
const effects: Readonly<Record<string, string>> = potionColors.effects;

export function potionColor(nbt: NbtCompound | undefined, bottle: boolean): string {
  const customColor = nbt?.CustomPotionColor;
  if (bottle && typeof customColor === "number") {
    return `#${(customColor & 0xffffff).toString(16).padStart(6, "0")}`;
  }
  const potion = nbt?.Potion;
  const key = typeof potion === "string" && !potion.includes(":") ? `minecraft:${potion}` : potion;
  const known = typeof key === "string" && Object.hasOwn(potions, key);
  if (bottle && key === "minecraft:empty") return potionColors.emptyBottle;

  const mix = known ? [...potions[key]] : [];
  let hiddenEffects = false;
  if (Array.isArray(nbt?.CustomPotionEffects)) {
    for (const effect of nbt.CustomPotionEffects) {
      if (!effect || typeof effect !== "object" || Array.isArray(effect) || typeof effect.Id !== "number" || !Object.hasOwn(effects, effect.Id)) continue;
      if (effect.ShowParticles === false || effect.ShowParticles === 0) {
        hiddenEffects = true;
      } else {
        const amplifier = typeof effect.Amplifier === "number" ? Math.max(0, effect.Amplifier << 24 >> 24) : 0;
        mix.push([effect.Id, amplifier]);
      }
    }
  }
  if (!mix.length) return hiddenEffects ? "#000000" : known ? potionColors.noEffects : potionColors.neutral;

  const sum = [0, 0, 0];
  let total = 0;
  for (const [id, amplifier] of mix) {
    const weight = amplifier + 1;
    total += weight;
    for (let channel = 0; channel < sum.length; channel++) {
      const value = parseInt(effects[id].slice(1 + channel * 2, 3 + channel * 2), 16);
      sum[channel] = Math.fround(sum[channel] + Math.fround(weight * value / 255));
    }
  }
  return `#${sum.map((value) => Math.trunc(Math.fround(Math.fround(value / total) * 255)).toString(16).padStart(2, "0")).join("")}`;
}
