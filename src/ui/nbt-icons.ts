import type { Ingredient, TextureAnimation } from "../recipes.ts";
import type { NbtCompound } from "../resource-nbt.ts";

export type NbtIconState = {
  itemIcons: Record<string, string>;
  itemAnimations: Record<string, TextureAnimation>;
};

const POTION_COLORS: Record<string, string> = {
  water: "#385dc6",
  mundane: "#385dc6",
  thick: "#385dc6",
  awkward: "#385dc6",
  night_vision: "#1f1fa1",
  invisibility: "#7f8392",
  leaping: "#22ff4c",
  fire_resistance: "#e49a3a",
  swiftness: "#7cafc6",
  slowness: "#5a6c81",
  turtle_master: "#99453a",
  water_breathing: "#2e5299",
  healing: "#f82423",
  harming: "#430a09",
  poison: "#4e9331",
  regeneration: "#cd5cab",
  strength: "#932423",
  weakness: "#484d48",
  luck: "#339900",
  slow_falling: "#f7f8e0",
};

const FLUID_COLORS: Record<string, string> = {
  white: "#f9fffe",
  light_gray: "#9d9d97",
  gray: "#474f52",
  black: "#2a2b30",
  brown: "#835432",
  red: "#b02e26",
  orange: "#f9801d",
  yellow: "#fed83d",
  lime: "#80c71f",
  green: "#5e7c16",
  cyan: "#169c9c",
  light_blue: "#3ab3da",
  blue: "#3c44aa",
  purple: "#8932b8",
  magenta: "#c74ebd",
  pink: "#f38baa",
  chartreuse: "#a7d129",
  diorite: "#d0d0d0",
  dripstone: "#8c6d5c",
  granite: "#9a6b59",
  limestone: "#c9c2a8",
  maroon: "#6b1d2f",
  ochrum: "#b89c4f",
  olive_green: "#6b7a2c",
  pine_green: "#235c47",
  royal_blue: "#2f49c7",
  scorchia: "#3c3a3e",
  sea_green: "#2e8b76",
  tuff: "#6b6e68",
  turquoise: "#36b8b0",
  vermilion: "#d94426",
};

let nextFilterId = 0;

function hexFromNumber(value: number): string {
  return `#${(Math.trunc(value) & 0xffffff).toString(16).padStart(6, "0")}`;
}

function hashColor(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hue = (hash >>> 0) % 360;
  return hslToHex(hue, 0.62, 0.54);
}

function hslToHex(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const channel = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

export function resolvePotionColor(nbt: NbtCompound | undefined): string {
  if (typeof nbt?.CustomPotionColor === "number" && Number.isFinite(nbt.CustomPotionColor)) {
    return hexFromNumber(nbt.CustomPotionColor);
  }
  if (typeof nbt?.Potion === "string") {
    const bare = nbt.Potion.includes(":") ? nbt.Potion.split(":").slice(1).join(":") : nbt.Potion;
    const normalized = bare.toLowerCase().replace(/^(?:long|strong)_/, "");
    return POTION_COLORS[normalized] ?? hashColor(nbt.Potion);
  }
  return POTION_COLORS.water;
}

export function resolveFluidColor(nbt: NbtCompound | undefined): string | undefined {
  const color = nbt?.Color ?? nbt?.color;
  if (typeof color === "number" && Number.isFinite(color)) return hexFromNumber(color);
  if (typeof color === "string") {
    const trimmed = color.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(trimmed)) return trimmed;
    const bare = trimmed.includes(":") ? trimmed.split(":").slice(1).join(":") : trimmed;
    return FLUID_COLORS[bare] ?? hashColor(trimmed);
  }
  if (typeof nbt?.Potion === "string" || typeof nbt?.CustomPotionColor === "number") {
    return resolvePotionColor(nbt);
  }
  return undefined;
}

function tintFilterDef(filterId: string, hex: string): string {
  const r = (parseInt(hex.slice(1, 3), 16) / 255).toFixed(4);
  const g = (parseInt(hex.slice(3, 5), 16) / 255).toFixed(4);
  const b = (parseInt(hex.slice(5, 7), 16) / 255).toFixed(4);
  return `<filter id="${filterId}" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${r} 0 0 0 0 0 ${g} 0 0 0 0 0 ${b} 0 0 0 0 0 1 0"/></filter>`;
}

function hasEnchantmentNbt(nbt: NbtCompound | undefined): boolean {
  if (!nbt) return false;
  return Array.isArray(nbt.StoredEnchantments) || Array.isArray(nbt.Enchantments);
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

function animatedImageMarkup(href: string, animation: TextureAnimation | undefined, filterAttr: string): string {
  if (!animation) {
    return `<image href="${esc(href)}" x="0" y="0" width="16" height="16" preserveAspectRatio="xMidYMid meet" image-rendering="pixelated"${filterAttr}/>`;
  }
  const totalTicks = animation.frames.reduce((total, frame) => total + frame.time, 0);
  const columns = animation.textureWidth / animation.frameWidth;
  const scaleX = 16 / animation.frameWidth;
  const scaleY = 16 / animation.frameHeight;
  const transformFor = (index: number) => {
    const column = index % columns, row = Math.floor(index / columns);
    return `${-column * 16} ${-row * 16}`;
  };
  let elapsed = 0;
  const keyTimes = animation.frames.map((frame) => {
    const time = elapsed / totalTicks;
    elapsed += frame.time;
    return time;
  });
  keyTimes.push(1);
  const transforms = [...animation.frames.map(({ index }) => transformFor(index)), transformFor(animation.frames[0].index)];
  return `<image href="${esc(href)}" x="0" y="0" width="${animation.textureWidth * scaleX}" height="${animation.textureHeight * scaleY}" preserveAspectRatio="none" image-rendering="pixelated"${filterAttr}><animateTransform attributeName="transform" type="translate" values="${transforms.join(";")}" keyTimes="${keyTimes.join(";")}" dur="${totalTicks / 20}s" calcMode="discrete" repeatCount="indefinite"/></image>`;
}

/** Render composite/tinted SVG icons for NBT variants such as tipped arrows, potions, enchanted books, and colored modded fluids. */
export function renderNbtVariantIcon(
  resource: Pick<Ingredient, "type" | "id" | "nbt">,
  state: NbtIconState,
  className: string,
  x: number,
  y: number,
  size: number,
): string | undefined {
  if (resource.id === "minecraft:tipped_arrow") {
    const base = state.itemIcons["minecraft:tipped_arrow_base"];
    const head = state.itemIcons["minecraft:tipped_arrow_head"];
    if (!base || !head) return undefined;
    const color = resolvePotionColor(resource.nbt);
    const filterId = `nbt-tint-${nextFilterId++}`;
    return `<svg class="${className}" data-nbt-color="${color}" data-base-x="${x}" data-base-y="${y}" x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 16 16" preserveAspectRatio="xMidYMid meet"><defs>${tintFilterDef(filterId, color)}</defs><image href="${esc(base)}" x="0" y="0" width="16" height="16" image-rendering="pixelated"/><image href="${esc(head)}" x="0" y="0" width="16" height="16" image-rendering="pixelated" filter="url(#${filterId})"/></svg>`;
  }

  if (resource.id === "minecraft:potion" || resource.id === "minecraft:splash_potion" || resource.id === "minecraft:lingering_potion" || resource.id === "create:potion") {
    const bottleKey = resource.id === "create:potion"
      ? String(resource.nbt?.Bottle ?? "").toUpperCase() === "SPLASH" ? "minecraft:splash_potion"
        : String(resource.nbt?.Bottle ?? "").toUpperCase() === "LINGERING" ? "minecraft:lingering_potion"
          : "minecraft:potion"
      : resource.id;
    const overlay = state.itemIcons["minecraft:potion_overlay"];
    const bottle = state.itemIcons[bottleKey];
    if (!overlay || !bottle) return undefined;
    const color = resolvePotionColor(resource.nbt);
    const filterId = `nbt-tint-${nextFilterId++}`;
    return `<svg class="${className}" data-nbt-color="${color}" data-base-x="${x}" data-base-y="${y}" x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 16 16" preserveAspectRatio="xMidYMid meet"><defs>${tintFilterDef(filterId, color)}</defs><image href="${esc(overlay)}" x="0" y="0" width="16" height="16" image-rendering="pixelated" filter="url(#${filterId})"/><image href="${esc(bottle)}" x="0" y="0" width="16" height="16" image-rendering="pixelated"/></svg>`;
  }

  if ((resource.id === "minecraft:enchanted_book" && resource.nbt) || hasEnchantmentNbt(resource.nbt)) {
    const base = state.itemIcons[resource.id];
    if (!base) return undefined;
    const gradId = `nbt-glint-${nextFilterId++}`;
    return `<svg class="${className}" data-nbt-glint="true" data-base-x="${x}" data-base-y="${y}" x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 16 16" preserveAspectRatio="xMidYMid meet"><defs><linearGradient id="${gradId}" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#c084fc" stop-opacity="0"/><stop offset="45%" stop-color="#c084fc" stop-opacity="0.42"/><stop offset="65%" stop-color="#e9d5ff" stop-opacity="0.28"/><stop offset="100%" stop-color="#a855f7" stop-opacity="0"/></linearGradient></defs><image href="${esc(base)}" x="0" y="0" width="16" height="16" image-rendering="pixelated"/><rect x="1" y="1" width="14" height="14" rx="2" fill="url(#${gradId})" pointer-events="none"/></svg>`;
  }

  if (resource.type === "fluid" && resource.nbt) {
    const color = resolveFluidColor(resource.nbt);
    if (!color) return undefined;
    const waterHref = state.itemIcons["minecraft:water_still"];
    if (waterHref) {
      const filterId = `nbt-tint-${nextFilterId++}`;
      const fluidImg = animatedImageMarkup(waterHref, state.itemAnimations["minecraft:water_still"], ` filter="url(#${filterId})"`);
      return `<svg class="${className}" data-nbt-color="${color}" data-base-x="${x}" data-base-y="${y}" x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 16 16" preserveAspectRatio="xMidYMid meet" overflow="hidden"><defs>${tintFilterDef(filterId, color)}</defs>${fluidImg}</svg>`;
    }
    return `<svg class="${className}" data-nbt-color="${color}" data-base-x="${x}" data-base-y="${y}" x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 16 16" preserveAspectRatio="xMidYMid meet"><path d="M8 1.5C6.2 4.6 3.5 7.4 3.5 10.2a4.5 4.5 0 0 0 9 0C12.5 7.4 9.8 4.6 8 1.5Z" fill="${color}" stroke="#0f1511" stroke-opacity="0.45" stroke-width="0.9"/></svg>`;
  }

  return undefined;
}
