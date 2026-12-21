import assert from 'node:assert/strict';
import { canonicalNbt, nbtContains, nbtSearchTerms, normalizeNbt, parseResourceKeySpecifier } from '../src/resource-nbt.ts';
import { findRecipesProducing } from '../src/recipes.ts';
import type { Recipe } from '../src/recipes.ts';
import { createPlant, addPlantComponent } from '../src/plant.ts';
import { expandPlantBoundary, recipesForPlantBoundary } from '../src/core/plant-editing.ts';
import { resourcesMatch } from '../src/recipe-queries.ts';
import { renderNbtVariantIcon, resolveFluidColor, resolvePotionColor } from '../src/ui/nbt-icons.ts';

assert.equal(normalizeNbt(undefined), undefined);
assert.equal(normalizeNbt({}), undefined);
assert.equal(normalizeNbt('{}'), undefined);
assert.deepEqual(normalizeNbt('{Color:"chartreuse"}'), { Color: 'chartreuse' });
assert.deepEqual(normalizeNbt('{Color:chartreuse}'), { Color: 'chartreuse' });
assert.deepEqual(normalizeNbt({ Bottle: 'REGULAR', Potion: 'minecraft:water' }), { Bottle: 'REGULAR', Potion: 'minecraft:water' });
assert.throws(() => normalizeNbt('{Color:"chartreuse",Other:1b}'));
assert.throws(() => normalizeNbt('{Color:1b}'));
assert.throws(() => normalizeNbt({ value: NaN }));
const cyclic: Record<string, unknown> = {};
cyclic.self = cyclic;
assert.throws(() => normalizeNbt(cyclic), /Cyclic NBT/);
const actual = normalizeNbt({ Color: 'yellow', nested: { a: 1, b: 2 }, extra: true });
assert.equal(nbtContains(actual, undefined), true);
assert.equal(nbtContains(undefined, normalizeNbt({ Color: 'yellow' })), false);
assert.equal(nbtContains(actual, normalizeNbt({ Color: 'yellow', nested: { a: 1 } })), true);
assert.equal(nbtContains(actual, normalizeNbt({ Color: 'green' })), false);
assert.equal(nbtContains(normalizeNbt({ list: [{ a: 1, b: 2 }] }), normalizeNbt({ list: [{ a: 1 }] })), false);
assert.equal(canonicalNbt({ b: 1, a: { y: 2, x: 1 } }), canonicalNbt({ a: { x: 1, y: 2 }, b: 1 }));

// Search term extraction for NBT variants
assert.match(nbtSearchTerms({ Potion: 'minecraft:night_vision', Bottle: 'REGULAR' }), /night vision/i);
assert.match(nbtSearchTerms({ StoredEnchantments: [{ id: 'minecraft:sharpness', lvl: 5 }] }), /\bsharpness\b.*\bv\b|\bv\b.*\bsharpness\b/i);
assert.match(nbtSearchTerms({ Color: 'olive_green' }), /olive green/i);

// Resource specifier parsing (including non-canonical key order and item NBT)
assert.deepEqual(
  parseResourceKeySpecifier('fluid:create:potion:{"Potion":"minecraft:strength","Bottle":"REGULAR"}'),
  { type: 'fluid', id: 'create:potion', nbt: { Potion: 'minecraft:strength', Bottle: 'REGULAR' } },
);
assert.deepEqual(
  parseResourceKeySpecifier('item:minecraft:tipped_arrow:{"Potion":"minecraft:poison"}'),
  { type: 'item', id: 'minecraft:tipped_arrow', nbt: { Potion: 'minecraft:poison' } },
);
assert.ok(findRecipesProducing('fluid:railways:paint:{"Color":"blue"}').length >= 1);

// Recipe/boundary matching enforces NBT requirements for both items and fluids
const poisonArrow = { type: 'item' as const, id: 'minecraft:tipped_arrow', nbt: { Potion: 'minecraft:poison' } };
const healingArrow = { type: 'item' as const, id: 'minecraft:tipped_arrow', nbt: { Potion: 'minecraft:healing' } };
const untaggedArrow = { type: 'item' as const, id: 'minecraft:tipped_arrow' };
const makeArrowRecipe = (id: string, output: typeof poisonArrow | typeof untaggedArrow): Recipe => ({
  id,
  method: 'crafting',
  inputs: [{ type: 'item', id: 'minecraft:arrow', amount: 8 }],
  output,
  outputAmount: 8,
  outputs: [{ resource: output, amount: 8 }],
});
const arrowRecipes = [
  makeArrowRecipe('test:poison_arrow', poisonArrow),
  makeArrowRecipe('test:healing_arrow', healingArrow),
  makeArrowRecipe('test:untagged_arrow', untaggedArrow),
];
const match = (a: typeof poisonArrow | typeof untaggedArrow, b: typeof poisonArrow | typeof untaggedArrow) => resourcesMatch(a, b, {}, {});
const matched = recipesForPlantBoundary(arrowRecipes, { id: 's1', kind: 'supply', resource: poisonArrow }, match, 'produce');
assert.deepEqual(matched.map((r) => r.id), ['test:poison_arrow']);
const plant = addPlantComponent(createPlant('test'), { id: 's1', kind: 'supply', resource: poisonArrow });
assert.throws(() => expandPlantBoundary(plant, 's1', arrowRecipes[2], {
  createId: (p) => `${p}-1`,
  resourcesMatch: match,
  findRecipe: (id) => arrowRecipes.find((r) => r.id === id),
}));

// NBT variant icon rendering (tipped arrows, potions, enchanted books, modded fluids)
const iconState = {
  itemIcons: {
    'minecraft:tipped_arrow_base': 'data/tipped_arrow_base.png',
    'minecraft:tipped_arrow_head': 'data/tipped_arrow_head.png',
    'minecraft:potion_overlay': 'data/potion_overlay.png',
    'minecraft:potion': 'data/potion.png',
    'minecraft:splash_potion': 'data/splash_potion.png',
    'minecraft:lingering_potion': 'data/lingering_potion.png',
    'minecraft:enchanted_book': 'data/enchanted_book.png',
    'minecraft:water_still': 'data/water_still.png',
  },
  itemAnimations: {},
};
const poisonArrowIcon = renderNbtVariantIcon(poisonArrow, iconState, 'icon', 0, 0, 28);
const healingArrowIcon = renderNbtVariantIcon(healingArrow, iconState, 'icon', 0, 0, 28);
assert.ok(poisonArrowIcon && healingArrowIcon);
assert.match(poisonArrowIcon, /tipped_arrow_base\.png/);
assert.match(poisonArrowIcon, /tipped_arrow_head\.png/);
assert.notEqual(resolvePotionColor(poisonArrow.nbt), resolvePotionColor(healingArrow.nbt));
assert.ok(poisonArrowIcon.includes(`data-nbt-color="${resolvePotionColor(poisonArrow.nbt)}"`));

const createPotionIcon = renderNbtVariantIcon(
  { type: 'fluid', id: 'create:potion', nbt: { Bottle: 'SPLASH', Potion: 'minecraft:night_vision' } },
  iconState, 'icon', 0, 0, 28,
);
assert.ok(createPotionIcon);
assert.match(createPotionIcon, /potion_overlay\.png/);
assert.match(createPotionIcon, /splash_potion\.png/);

const bookIcon = renderNbtVariantIcon(
  { type: 'item', id: 'minecraft:enchanted_book', nbt: { StoredEnchantments: [{ id: 'minecraft:mending', lvl: 1 }] } },
  iconState, 'icon', 0, 0, 28,
);
assert.ok(bookIcon);
assert.match(bookIcon, /enchanted_book\.png/);
assert.match(bookIcon, /data-nbt-glint="true"/);

const yellowPaintIcon = renderNbtVariantIcon(
  { type: 'fluid', id: 'railways:paint', nbt: { Color: 'yellow' } },
  iconState, 'icon', 0, 0, 28,
);
const chartreusePaintIcon = renderNbtVariantIcon(
  { type: 'fluid', id: 'railways:paint', nbt: { Color: 'chartreuse' } },
  iconState, 'icon', 0, 0, 28,
);
assert.ok(yellowPaintIcon && chartreusePaintIcon);
assert.match(yellowPaintIcon, /water_still\.png/);
assert.notEqual(resolveFluidColor({ Color: 'yellow' }), resolveFluidColor({ Color: 'chartreuse' }));
assert.ok(yellowPaintIcon.includes(`data-nbt-color="${resolveFluidColor({ Color: 'yellow' })}"`));
assert.ok(chartreusePaintIcon.includes(`data-nbt-color="${resolveFluidColor({ Color: 'chartreuse' })}"`));

// Fallback droplet SVG when water_still icon is absent
const dropletIcon = renderNbtVariantIcon(
  { type: 'fluid', id: 'railways:paint', nbt: { Color: 'vermilion' } },
  { itemIcons: {}, itemAnimations: {} }, 'icon', 0, 0, 28,
);
assert.ok(dropletIcon && dropletIcon.includes(`fill="${resolveFluidColor({ Color: 'vermilion' })}"`));

console.log('NBT tests passed');
