import type { Resource } from "../plant.ts";
import { resourceKey } from "../plant.ts";
import type { Ingredient } from "../recipes.ts";
import type { Recipe } from "../recipes.ts";
import { recipeOutputPorts } from "../recipe-queries.ts";
import { nbtSearchTerms } from "../resource-nbt.ts";
import { tagAttributes } from "./canvas.ts";
import { potionMixName } from "./recipe-name.ts";
import { potionDisplayName, resourceDisplayName } from "./resource-name.ts";

type Dependencies = {
  getRecipes: () => Recipe[];
  getItems: () => Resource[];
  renderResourceIcon: (resource: Pick<Ingredient, "type" | "id" | "alternatives" | "nbt">) => string | undefined;
  renderRecipePreview: (recipe: Recipe) => string;
  addItem: (kind: "supply" | "demand" | "pool", item: Resource, position: { x: number; y: number }) => void;
  setStatus: (message: string) => void;
};

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;

export function createPickers(dependencies: Dependencies) {
  let recipeAction: ((recipe: Recipe) => void) | undefined;
  let recipeOptions: Recipe[] = [];
  let recipeLimit = 100;
  let previewedRecipeId: string | undefined;
  let itemPosition = { x: 0, y: 0 };
  let itemOptions: Resource[] = [];
  let itemKinds: readonly ("supply" | "demand" | "pool")[] = ["supply", "demand", "pool"];
  let targetAction: ((item: Resource) => void) | undefined;
  let itemLimit = 100;
  let cancelRecipeLink: (() => void) | undefined;
  let cancelItemLink: (() => void) | undefined;

  $("#recipe-picker").addEventListener("close", () => { cancelRecipeLink?.(); cancelRecipeLink = undefined; });
  $("#item-picker").addEventListener("close", () => { cancelItemLink?.(); cancelItemLink = undefined; });
  $("#recipe-search").addEventListener("input", () => { recipeLimit = 100; renderRecipes(); });
  $("#recipe-options").addEventListener("pointerover", previewRecipeFromEvent);
  $("#recipe-options").addEventListener("focusin", previewRecipeFromEvent);
  $("#item-search").addEventListener("input", () => { itemLimit = 100; renderItems(); });
  for (const [search, options, choice] of [
    ["#recipe-search", "#recipe-options", "[data-recipe]"],
    ["#item-search", "#item-options", "[data-item-kind]"],
  ]) {
    $(search).addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      $(options).querySelector<HTMLButtonElement>(choice)?.click();
    });
  }
  $("#item-options").addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-item-kind]");
    if (!button) return;
    const item = itemOptions.find((resource) => button.dataset.itemKey ? resourceKey(resource) === button.dataset.itemKey : resource.id === button.dataset.itemId && resource.type === button.dataset.itemType);
    if (!item) return;
    $("#item-picker").close();
    try {
      if (targetAction) targetAction(item);
      else dependencies.addItem(button.dataset.itemKind as "supply" | "demand" | "pool", item, itemPosition);
    } catch (error) {
      cancelItemLink?.(); cancelItemLink = undefined;
      dependencies.setStatus(error instanceof Error ? error.message : "Could not add item");
    }
  });

  return { openRecipePicker, openItemPicker, openTargetPicker };

  function openRecipePicker(title: string, options: Recipe[], action: (recipe: Recipe) => void, onCancelLink?: () => void) {
    cancelRecipeLink = onCancelLink;
    $("#picker-title").textContent = title;
    recipeAction = action;
    recipeOptions = options;
    recipeLimit = 100;
    $("#recipe-search").value = "";
    clearRecipePreview();
    renderRecipes();
    $("#recipe-picker").showModal();
    $("#recipe-search").focus();
  }

  function openItemPicker(
    position: { x: number; y: number },
    options = dependencies.getItems(),
    allowedKinds: readonly ("supply" | "demand" | "pool")[] = ["supply", "demand", "pool"],
    onCancelLink?: () => void,
  ) {
    targetAction = undefined;
    cancelItemLink = onCancelLink;
    itemPosition = position;
    itemOptions = options;
    itemKinds = allowedKinds;
    showItemPicker("Add item source, sink, or pool");
  }

  function openTargetPicker(action: (item: Resource) => void) {
    targetAction = action;
    itemOptions = dependencies.getItems();
    showItemPicker("Choose a target item or fluid");
  }

  function showItemPicker(title: string) {
    $("#item-picker-title").textContent = title;
    itemLimit = 100;
    $("#item-search").value = "";
    renderItems();
    $("#item-picker").showModal();
    $("#item-search").focus();
  }

  function renderItems() {
    const terms = $("#item-search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matching = itemOptions.filter((item) => {
      const text = resourceSearchText(item).toLowerCase();
      return terms.every((term) => text.includes(term));
    });
    const list = matching.slice(0, itemLimit);
    $("#item-options").innerHTML = list.map((item) => {
      const rendered = dependencies.renderResourceIcon(item);
      const iconMarkup = rendered
        ? `<svg class="item-option-icon" viewBox="0 0 28 28" aria-hidden="true">${rendered}</svg>`
        : `<span class="item-icon-fallback">${esc(icon(item.id))}</span>`;
      const labels = { supply: "Source", demand: "Sink", pool: "Pool" };
      const choices = targetAction ? [{ kind: "target", label: "Select" }] : itemKinds.map((kind) => ({ kind, label: labels[kind] }));
      return `<div class="item-option">${iconMarkup}<span>${esc(resourceDisplayName(item))}${item.type === "fluid" ? " (fluid)" : ""}</span>${choices.map(({ kind, label }) => `<button type="button" data-item-kind="${kind}" data-item-type="${item.type}" data-item-id="${esc(item.id)}" data-item-key="${esc(resourceKey(item))}">${label}</button>`).join("")}</div>`;
    }).join("") || `<p>No matching items</p>`;
    if (matching.length > itemLimit) {
      const more = document.createElement("button");
      more.type = "button"; more.className = "recipe-option recipe-more";
      more.textContent = `Load more (${matching.length - itemLimit} remaining)`;
      more.addEventListener("click", () => { itemLimit += 100; renderItems(); });
      $("#item-options").append(more);
    }
  }

  function renderRecipes() {
    const terms = $("#recipe-search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matching = recipeOptions.filter((recipe) => {
      const resources = [...recipe.inputs, ...recipeOutputPorts(recipe).map(({ resource }) => resource)];
      const text = `${recipe.id} ${potionMixName(recipe.id) ?? ""} ${recipe.method} ${recipe.method === "splashing" ? "washing" : ""} ${recipe.machine ?? ""} ${resources.map((resource) => `${resourceKey(resource)} ${resourceSearchText(resource)}`).join(" ")}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    });
    const list = matching.slice(0, recipeLimit);
    if (previewedRecipeId && !list.some(({ id }) => id === previewedRecipeId)) clearRecipePreview();
    $("#recipe-options").innerHTML = list.map((recipe) => {
      const outputs = recipeOutputPorts(recipe);
      const inputIcons = recipe.inputs.map((resource) => dependencies.renderResourceIcon(resource));
      const outputIcons = outputs.map(({ resource }) => dependencies.renderResourceIcon(resource));
      const iconMarkup = (resource: Resource, rendered: string | undefined) => {
        const tagData = tagAttributes(resource);
        const name = esc(resourceDisplayName(resource));
        return rendered
          ? `<svg class="recipe-option-resource-icon" ${tagData} viewBox="0 0 28 28" role="img" aria-label="${name}" title="${name}">${rendered}</svg>`
          : `<span class="recipe-option-icon-fallback" ${tagData} title="${name}">${esc(icon(resource.id))}</span>`;
      };
      const minHeight = Math.max(64, Math.max(Math.ceil(inputIcons.length / 2), Math.ceil(outputIcons.length / 2)) * 30 + 20);
      return `<button class="recipe-option" style="min-height:${minHeight}px" type="button" data-recipe="${esc(recipe.id)}"><span class="recipe-option-input-icons">${recipe.inputs.map((resource, index) => iconMarkup(resource, inputIcons[index])).join("")}</span><span class="recipe-option-copy"><span>${esc(potionMixName(recipe.id) ?? recipe.id)}</span><small>${esc(recipe.method)}${recipe.machine ? ` · ${esc(recipe.machine)}` : ""} · ${recipe.inputs.length} inputs</small></span><span class="recipe-option-output-icons">${outputs.map(({ resource }, index) => iconMarkup(resource, outputIcons[index])).join("")}</span></button>`;
    }).join("") || `<p>No matching recipes</p>`;
    $("#recipe-options").querySelectorAll<HTMLButtonElement>("[data-recipe]").forEach((button) => button.addEventListener("click", () => {
      const recipe = recipeOptions.find(({ id }) => id === button.dataset.recipe);
      $("#recipe-picker").close();
      try {
        if (recipe) recipeAction?.(recipe);
        else dependencies.setStatus("Selected recipe is no longer available");
      } catch (error) {
        cancelRecipeLink?.(); cancelRecipeLink = undefined;
        dependencies.setStatus(error instanceof Error ? `Could not add recipe: ${error.message}` : "Could not add recipe");
        console.error("Could not add selected recipe", error);
      }
    }));
    if (matching.length > recipeLimit) {
      const more = document.createElement("button");
      more.type = "button"; more.className = "recipe-option recipe-more";
      more.textContent = `Load more (${matching.length - recipeLimit} remaining)`;
      more.addEventListener("click", () => { recipeLimit += 100; renderRecipes(); });
      $("#recipe-options").append(more);
    }
  }

  function clearRecipePreview() {
    previewedRecipeId = undefined;
    $("#recipe-preview").innerHTML = "<p>Hover or focus a recipe to preview it.</p>";
  }

  function previewRecipeFromEvent(event: Event) {
    const button = (event.target as Element).closest<HTMLButtonElement>("[data-recipe]");
    if (!button) return;
    const recipe = recipeOptions.find(({ id }) => id === button.dataset.recipe);
    if (recipe) {
      previewedRecipeId = recipe.id;
      $("#recipe-preview").innerHTML = dependencies.renderRecipePreview(recipe);
    }
  }
}

function resourceSearchText(resource: Resource): string {
  return `${resource.id} ${short(resource.id)} ${resource.type} ${nbtSearchTerms(resource.nbt)} ${potionDisplayName(resource) ?? ""}`;
}
function esc(value: string): string { return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!); }
function short(id: string): string { return id.split(":").at(-1)!.replaceAll("_", " "); }
function icon(id: string): string { return short(id).split(/[- _]/).map((part) => part[0]).join("").slice(0, 2).toUpperCase(); }
