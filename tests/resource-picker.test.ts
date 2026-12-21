import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { collectRecipeItems } from "../src/recipe-queries.ts";
import { findRecipe } from "../src/recipes.ts";
import type { Recipe } from "../src/recipes.ts";

const recipe = { inputs: [{ type: "fluid", id: "#liquids", alternatives: ["shared", "fluid:oil"], amount: 1 }, { type: "item", id: "shared", amount: 1 }], output: { type: "fluid", id: "fluid:output" }, outputAmount: 1, outputs: [] } as Recipe;
const resources = collectRecipeItems([recipe], { items: ["item:tagged"] }, { liquids: ["fluid:tagged"] });
assert.deepEqual(new Set(resources.map(({ type, id }) => `${type}:${id}`)), new Set(["fluid:shared", "fluid:fluid:oil", "item:shared", "fluid:fluid:output", "item:item:tagged", "fluid:fluid:tagged"]));

const elements = new Map<string, any>();
const element = (selector: string) => {
  if (!elements.has(selector)) elements.set(selector, { handlers: {} as Record<string, (event: any) => void>, addEventListener(name: string, handler: (event: any) => void) { this.handlers[name] = handler; }, querySelectorAll() { return []; }, showModal() {}, close() {}, focus() {}, innerHTML: "", textContent: "", value: "" });
  return elements.get(selector);
};
(globalThis as any).document = { querySelector: element };
const { createPickers } = await import("../src/ui/pickers.ts");
let picked: { type: string; id: string } | undefined;
const pickers = createPickers({ getRecipes: () => [], getItems: () => resources, renderResourceIcon: () => undefined, renderRecipePreview: (current) => `<svg aria-label="${current.id} preview"></svg>`, addItem: (_kind, item) => { picked = item; }, setStatus: () => {} });
pickers.openItemPicker({ x: 0, y: 0 }, resources);
assert.match(element("#item-options").innerHTML, /data-item-type="fluid" data-item-id="shared"/);
element("#item-options").handlers.click({ target: { closest: () => ({ dataset: { itemKind: "supply", itemType: "fluid", itemId: "shared" } }) } });
assert.deepEqual(picked, { type: "fluid", id: "shared" });

const displayChoice = { type: "item" as const, id: "item:iron or item:gold", alternatives: ["item:iron", "item:gold"], amount: 1 };
const choiceRecipe = { ...recipe, inputs: [displayChoice, { type: "item" as const, id: "item:single", alternatives: ["item:single"], amount: 1 }] };
const choices = collectRecipeItems([choiceRecipe], {}, {});
assert.ok(!choices.some(({ id }) => id === displayChoice.id));
assert.ok(choices.some(({ id }) => id === "item:iron"));
assert.ok(choices.some(({ id }) => id === "item:gold"));
assert.ok(choices.some(({ id }) => id === "item:single"));

const paintVariants = ["yellow", "green"].map((Color) => ({ type: "fluid" as const, id: "railways:paint", nbt: { Color } }));
pickers.openItemPicker({ x: 0, y: 0 }, paintVariants);
assert.match(element("#item-options").innerHTML, /yellow/);
assert.match(element("#item-options").innerHTML, /green/);
const { resourceKey } = await import("../src/plant.ts");
element("#item-options").handlers.click({ target: { closest: () => ({ dataset: { itemKind: "supply", itemType: "fluid", itemId: "railways:paint", itemKey: resourceKey(paintVariants[1]) } }) } });
assert.deepEqual(picked, paintVariants[1]);
const potions: Parameters<typeof pickers.openItemPicker>[1] = [
  { type: "fluid", id: "create:potion", nbt: { Bottle: "REGULAR", Potion: "minecraft:strength" } },
  { type: "item", id: "minecraft:splash_potion", nbt: { Potion: "minecraft:harming" } },
  { type: "item", id: "minecraft:potion", nbt: { Potion: "minecraft:strong_strength" } },
  { type: "item", id: "minecraft:lingering_potion", nbt: { Potion: "minecraft:long_night_vision" } },
];
pickers.openItemPicker({ x: 0, y: 0 }, potions);
for (const name of ["Potion of Strength (fluid)", "Splash Potion of Harming", "Potion of Strength II", "Lingering Potion of Night Vision (long)"]) {
  assert.ok(element("#item-options").innerHTML.includes(`<span>${name}</span>`), name);
}
element("#item-search").value = "potion of strength ii";
element("#item-search").handlers.input();
assert.match(element("#item-options").innerHTML, /<span>Potion of Strength II<\/span>/);
assert.doesNotMatch(element("#item-options").innerHTML, /Splash Potion of Harming/);
let cancelled = 0;
pickers.openItemPicker({ x: 0, y: 0 }, paintVariants, ["pool"], () => { cancelled++; });
element("#item-picker").handlers.close();
element("#item-picker").handlers.close();
assert.equal(cancelled, 1);

let pickedTarget: typeof picked;
pickers.openTargetPicker((item) => { pickedTarget = item; });
assert.equal(element("#item-picker-title").textContent, "Choose a target item or fluid");
assert.match(element("#item-options").innerHTML, /data-item-kind="target"/);
assert.doesNotMatch(element("#item-options").innerHTML, /data-item-kind="supply"/);
element("#item-options").handlers.click({ target: { closest: () => ({ dataset: { itemKind: "target", itemType: "item", itemId: "shared" } }) } });
assert.deepEqual(pickedTarget, { type: "item", id: "shared" });
assert.deepEqual(picked, paintVariants[1]);
pickers.openItemPicker({ x: 0, y: 0 });
assert.match(element("#item-options").innerHTML, /data-item-kind="supply"/);
assert.doesNotMatch(element("#item-options").innerHTML, /data-item-kind="target"/);

let firstResultClicks = 0, prevented = 0;
const pressEnter = (search: string) => element(search).handlers.keydown({ key: "Enter", preventDefault: () => { prevented++; } });
for (const [search, options, choice] of [
  ["#recipe-search", "#recipe-options", "[data-recipe]"],
  ["#item-search", "#item-options", "[data-item-kind]"],
]) {
  element(options).querySelector = () => undefined;
  pressEnter(search);
  element(options).querySelector = (selector: string) => {
    assert.equal(selector, choice);
    return { click: () => { firstResultClicks++; } };
  };
  pressEnter(search);
}
assert.equal(prevented, 4);
assert.equal(firstResultClicks, 2);

const andesiteRecipe = { id: "create:mixing/andesite_alloy", method: "mixing", machine: "mechanical_mixer", inputs: [{ type: "item", id: "minecraft:andesite", amount: 1 }], output: { type: "item", id: "create:andesite_alloy" }, outputAmount: 1, outputs: [{ resource: { type: "item", id: "create:andesite_alloy" }, amount: 1 }] } as Recipe;
const ironRecipe = { id: "minecraft:iron_ingot", method: "smelting", machine: "furnace", inputs: [{ type: "item", id: "minecraft:raw_iron", amount: 1 }], output: { type: "item", id: "minecraft:iron_ingot" }, outputAmount: 1, outputs: [{ resource: { type: "item", id: "minecraft:iron_ingot" }, amount: 1 }] } as Recipe;
const emptyPreview = "<p>Hover or focus a recipe to preview it.</p>";
pickers.openRecipePicker("Add a process", [andesiteRecipe, ironRecipe], () => {});
assert.equal(element("#recipe-preview").innerHTML, emptyPreview);

element("#recipe-options").handlers.pointerover({ target: { closest: () => ({ dataset: { recipe: andesiteRecipe.id } }) } });
assert.match(element("#recipe-preview").innerHTML, /andesite_alloy preview/);

element("#recipe-search").value = "andesite";
element("#recipe-search").handlers.input({});
assert.match(element("#recipe-preview").innerHTML, /andesite_alloy preview/);

element("#recipe-search").value = "iron";
element("#recipe-search").handlers.input({});
assert.equal(element("#recipe-preview").innerHTML, emptyPreview);

element("#recipe-options").handlers.focusin({ target: { closest: () => ({ dataset: { recipe: ironRecipe.id } }) } });
assert.match(element("#recipe-preview").innerHTML, /iron_ingot preview/);

element("#recipe-search").value = "zzzzzz";
element("#recipe-search").handlers.input({});
assert.equal(element("#recipe-options").innerHTML, "<p>No matching recipes</p>");
assert.equal(element("#recipe-preview").innerHTML, emptyPreview);

const redstoneFilling = findRecipe("create:filling/redstone")!;
pickers.openRecipePicker("Add a process", [redstoneFilling], () => {});
element("#recipe-search").value = "strength";
element("#recipe-search").handlers.input({});
assert.match(element("#recipe-options").innerHTML, /data-recipe="create:filling\/redstone"/, "Recipe search must match the input potion variant");
const strengthMix = findRecipe("create:potion_mixing/strength_from_awkward")!;
pickers.openRecipePicker("Produce potion", [strengthMix], () => {});
assert.match(element("#recipe-options").innerHTML, /<span>Strength from Awkward<\/span>/);

const pickerStyles = readFileSync(new URL("../src/ui.css", import.meta.url), "utf8");
const stackedRecipePicker = /@media\s*\(max-width:\s*(\d+)px\)\s*\{\s*\.recipe-picker-body\s*\{\s*grid-template-columns:\s*1fr\s*;/;
const stackedMaxWidth = Number(stackedRecipePicker.exec(pickerStyles)?.[1]);
assert.ok(stackedMaxWidth >= 620, "The recipe picker must stack its list and preview at 620px");
assert.match(pickerStyles, /\.recipe-options\s*\{[^}]*\bdisplay:\s*flex\s*;[^}]*\bflex-direction:\s*column\s*;/, "picker lists must use flex column so wrapped rows do not clip or overlap");
assert.doesNotMatch(pickerStyles, /\.recipe-option\s*\{[^}]*\boverflow:\s*hidden\s*;/, "recipe picker rows must not clip wrapped recipe titles");
assert.match(pickerStyles, /#recipe-picker\[open\],\s*#item-picker\[open\]\s*\{[^}]*\boverflow:\s*hidden\s*;/, "open recipe and item picker dialogs must not show a redundant outer scrollbar");
assert.doesNotMatch(pickerStyles, /\.recipe-picker\[open\]\s*\{[^}]*\boverflow:\s*hidden\s*;/, "legacy repair dialog must keep scrolling when repair choices exceed dialog height");
assert.match(pickerStyles, /\.recipe-picker-body\s*\{\s*grid-template-columns:\s*1fr;\s*grid-template-rows:\s*minmax\(0,\s*[^)]+\)\s+minmax\(0,\s*[^)]+\);/, "stacked recipe picker rows must shrink below fixed minimums in short landscape viewports");
assert.match(pickerStyles, /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.recipe-option\s*\{[^}]*\bgrid-template-columns:\s*auto\s+minmax\(0,\s*1fr\)\s+auto\s*;/, "recipe picker rows must use compact icon tracks on phone portrait");
assert.match(pickerStyles, /@media\s*\(max-width:\s*520px\)\s*\{[\s\S]*?\.item-option\s*\{[^}]*\bflex-wrap:\s*wrap\s*;/, "item picker rows must wrap action buttons below the item name on phone portrait");

// Multi-term NBT variant search and real icon rendering in item & recipe pickers
const { renderResourceIcon } = await import("../src/ui/canvas.ts");
const nbtIconState = {
  itemIcons: {
    "minecraft:tipped_arrow_base": "data/tipped_arrow_base.png",
    "minecraft:tipped_arrow_head": "data/tipped_arrow_head.png",
    "minecraft:potion_overlay": "data/potion_overlay.png",
    "minecraft:potion": "data/potion.png",
    "minecraft:enchanted_book": "data/enchanted_book.png",
    "minecraft:water_still": "data/water_still.png",
  },
  itemAnimations: {},
  itemModelIds: {},
  itemModels: {},
  machineModelIds: {},
  machineModels: {},
  machineLayoutRules: { blockStep: 16, basinMethods: [], basinModel: "", heaterModels: {} },
};
const nbtVariants = [
  { type: "fluid" as const, id: "railways:paint", nbt: { Color: "yellow" } },
  { type: "fluid" as const, id: "railways:paint", nbt: { Color: "chartreuse" } },
  { type: "item" as const, id: "minecraft:tipped_arrow", nbt: { Potion: "minecraft:poison" } },
  { type: "item" as const, id: "minecraft:enchanted_book", nbt: { StoredEnchantments: [{ id: "minecraft:sharpness", lvl: 5 }] } },
];
const nbtPickers = createPickers({
  getRecipes: () => [],
  getItems: () => nbtVariants,
  renderResourceIcon: (resource) => renderResourceIcon(resource, nbtIconState, 28),
  renderRecipePreview: (current) => `<svg aria-label="${current.id} preview"></svg>`,
  addItem: () => {},
  setStatus: () => {},
});
nbtPickers.openItemPicker({ x: 0, y: 0 }, nbtVariants);
element("#item-search").value = "paint yellow";
element("#item-search").handlers.input({});
assert.match(element("#item-options").innerHTML, /yellow/);
assert.doesNotMatch(element("#item-options").innerHTML, /chartreuse/);
assert.match(element("#item-options").innerHTML, /data-nbt-color=/);

element("#item-search").value = "tipped arrow poison";
element("#item-search").handlers.input({});
assert.match(element("#item-options").innerHTML, /tipped_arrow_head\.png/);
assert.doesNotMatch(element("#item-options").innerHTML, /enchanted_book/);

element("#item-search").value = "enchanted book sharpness v";
element("#item-search").handlers.input({});
assert.match(element("#item-options").innerHTML, /data-nbt-glint="true"/);
assert.doesNotMatch(element("#item-options").innerHTML, /tipped_arrow/);

const potionRecipe = {
  id: "create:filling/glowstone",
  method: "filling",
  machine: "spout",
  inputs: [
    { type: "item", id: "create:cinder_flour", amount: 1 },
    { type: "fluid", id: "create:potion", nbt: { Bottle: "REGULAR", Potion: "minecraft:night_vision" }, amount: 25 },
  ],
  output: { type: "item", id: "minecraft:glowstone_dust" },
  outputAmount: 1,
  outputs: [{ resource: { type: "item", id: "minecraft:glowstone_dust" }, amount: 1 }],
} as Recipe;
nbtPickers.openRecipePicker("Add a process", [potionRecipe, ironRecipe], () => {});
element("#recipe-search").value = "night vision";
element("#recipe-search").handlers.input({});
assert.match(element("#recipe-options").innerHTML, /create:filling\/glowstone/);
assert.doesNotMatch(element("#recipe-options").innerHTML, /minecraft:iron_ingot/);
assert.match(element("#recipe-options").innerHTML, /potion_overlay\.png/);
