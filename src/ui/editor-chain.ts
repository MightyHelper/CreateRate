import { recipeOutputPorts, resourceKey } from "../core/index.ts";
import type { PlantComponent, Resource } from "../core/index.ts";
import type { RecipeChainRoute } from "../core/recipe-chain.ts";
import type { Recipe } from "../recipes.ts";
import { evaluateNumericExpression } from "./numeric-expression.ts";
import { processGeometry, renderResourceIcon } from "./canvas.ts";
import { resourceDisplayName } from "./resource-name.ts";
import type { ChainTargetRequest, ChainTargetResponse, ChainWorkerRequest } from "./recipe-chain-worker.ts";
import { potionMixName } from "./recipe-name.ts";
import { $, escapeHtml, nextId, setStatus, short } from "./editor-dom.ts";
import type { Point } from "./editor-dom.ts";
import { fitView, iconState, render } from "./editor-render.ts";
import { ui } from "./editor-services.ts";
import { catalog, editor, interaction } from "./editor-state.ts";
import { save } from "./editor-storage.ts";

export let chainTarget: ChainTargetRequest & { route?: RecipeChainRoute; options?: Recipe[]; recipe?: Recipe } | undefined;

let chainRequestId = 0;

let chainWorker: Worker | undefined;

export function bindChainDialog() {
  $("#plan-chain").addEventListener("click", () => ui.pickers.openTargetPicker(configureChain));
  $("#chain-target-recipe").addEventListener("click", () => {
    const request = chainTarget;
    if (!request?.options?.length) return;
    ui.pickers.openRecipePicker(`Produce ${short(request.target.id)} · Plan chain`, request.options, (recipe) => {
      request.recipe = recipe;
      renderChainRecipeChoice();
    });
  });
  $("#chain-recipe-automatic").addEventListener("click", () => {
    if (!chainTarget) return;
    chainTarget.recipe = undefined;
    renderChainRecipeChoice();
    $("#chain-target-recipe").focus();
  });
  $("#chain-target-close").addEventListener("click", () => $("#chain-target").close());
  $("#chain-prefer-route").addEventListener("click", () => {
    if (!chainTarget) return;
    const recipeId = chainRecipeChoice();
    if (!recipeId) return;
    const key = resourceKey(chainTarget.target);
    updateChainRule(key, editor.chainRules[key] === recipeId ? undefined : recipeId);
    refreshChainRules();
  });
  $("#chain-stop-item").addEventListener("click", () => {
    if (!chainTarget) return;
    const key = resourceKey(chainTarget.target);
    updateChainRule(key, editor.chainRules[key] === null ? undefined : null);
    refreshChainRules();
  });
  $("#chain-rule-list").addEventListener("click", (event) => {
    const key = (event.target as Element).closest<HTMLButtonElement>("[data-remove-chain-rule]")?.dataset.removeChainRule;
    if (!key) return;
    updateChainRule(key, undefined);
    refreshChainRules(true);
  });
  $<HTMLDialogElement>("#chain-target").addEventListener("close", (event) => {
    if (!(event.currentTarget as HTMLDialogElement).open) chainTarget = undefined;
  });
  $("#chain-target-form").addEventListener("submit", (event) => {
    event.preventDefault();
    if (!chainTarget?.route || !editor.chainPlanner) return;
    try {
      const rate = evaluateNumericExpression($("#chain-target-rate").value);
      const chain = editor.chainPlanner.build(chainTarget.target, rate, nextId, chainTarget.recipe?.id, chainTarget.route, editor.chainRules);
      const right = Math.max(0, ...editor.plant.components.map(({ id }) => editor.positions[id]?.x ?? 0));
      const depth = Math.max(...chain.depths.values());
      const origin = { x: editor.plant.components.length ? right + (depth + 1) * 460 : 0, y: 0 };
      placeChain(chain.plant.components, chain.depths, origin, chain.targetId);
      editor.plant = {
        ...editor.plant,
        components: [...editor.plant.components, ...chain.plant.components],
        connections: [...editor.plant.connections, ...chain.plant.connections],
        constraints: [...editor.plant.constraints, ...chain.plant.constraints],
      };
      $("#chain-target").close();
      const searchLimit = chain.searchLimitedInputs.length
        ? ` · Automatic recipe search limit reached at ${chain.searchLimitedInputs.join(", ")} (unexpanded inputs)`
        : "";
      finishChainEdit(chain.cycleInputs, `Recipe chain expanded${searchLimit}`);
    } catch (error) {
      const message = $("#chain-target-error");
      message.textContent = error instanceof Error ? error.message : "Could not expand chain";
      message.hidden = false;
    }
  });
}

function configureChain(target: Resource) {
  $("#chain-target-item").innerHTML = `${chainRuleIcon(target, 28)}<span>${escapeHtml(resourceDisplayName(target))}</span>`;
  $("#chain-target-rate-label").textContent = `Target rate (${target.type === "fluid" ? "mB" : "items"}/min)`;
  $("#chain-target").showModal();
  requestChainOptions(target);
  $("#chain-target-rate").focus();
  $("#chain-target-rate").select();
}

export function requestChainOptions(target: Resource, recipe?: Recipe) {
  const request: ChainTargetRequest = { id: ++chainRequestId, target, rules: editor.chainRules };
  chainTarget = { ...request, recipe };
  $<HTMLButtonElement>("#chain-target-form button[type=submit]").disabled = true;
  $("#chain-target-error").hidden = true;
  renderChainRecipeChoice();
  try {
    if (!chainWorker) {
      chainWorker = new Worker(new URL("build/recipe-chain-worker.js", document.baseURI), { type: "module" });
      chainWorker.onmessage = ({ data }: MessageEvent<ChainTargetResponse>) => {
        if (data.id !== chainTarget?.id || !$<HTMLDialogElement>("#chain-target").open) return;
        if ("error" in data) {
          showChainOptionsError(data.error);
          return;
        }
        chainTarget.route = data.route;
        chainTarget.options = data.options.flatMap(({ id }) => {
          const recipe = catalog.recipesById.get(id);
          return recipe ? [recipe] : [];
        });
        if (chainTarget.recipe && !chainTarget.options.includes(chainTarget.recipe)) chainTarget.recipe = undefined;
        renderChainRecipeChoice();
        $<HTMLButtonElement>("#chain-target-form button[type=submit]").disabled = false;
      };
      chainWorker.onerror = () => {
        chainWorker?.terminate();
        chainWorker = undefined;
        showChainOptionsError("Could not start automatic recipe planning");
      };
      chainWorker.postMessage({ recipes: catalog.recipes } satisfies ChainWorkerRequest);
    }
    chainWorker.postMessage(request);
  } catch {
    showChainOptionsError("Could not start automatic recipe planning");
  }
}

function chainRecipeChoice() {
  return chainTarget?.recipe?.id ?? chainTarget?.route?.production?.producer.recipe.id;
}

function chainRuleIcon(resource: Resource, size: number) {
  const icon = renderResourceIcon(resource, iconState(), size);
  return icon ? `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${icon}</svg>` : "";
}

function renderChainRuleActions() {
  if (!chainTarget) return;
  const rule = editor.chainRules[resourceKey(chainTarget.target)];
  const recipe = chainRecipeChoice();
  const prefer = $<HTMLButtonElement>("#chain-prefer-route");
  prefer.disabled = !chainTarget.route || !recipe;
  prefer.setAttribute("aria-pressed", String(recipe !== undefined && rule === recipe));
  $("#chain-stop-item").setAttribute("aria-pressed", String(rule === null));
  const entries = Object.entries(editor.chainRules);
  $("#chain-saved-rules").hidden = !entries.length;
  $("#chain-rule-count").textContent = `Route rules (${entries.length})`;
  const items = new Map(catalog.knownItems.map((item) => [resourceKey(item), item]));
  $("#chain-rule-list").innerHTML = entries.map(([key, recipeId]) => {
    const item = items.get(key);
    const icon = item && chainRuleIcon(item, 24);
    const name = key.slice(key.indexOf(":") + 1);
    return `<li><div class="chain-rule-item">${icon ?? ""}<span>${escapeHtml(name)}<small>${recipeId === null ? "Raw input" : escapeHtml(recipeId)}</small></span></div><button type="button" data-remove-chain-rule="${escapeHtml(key)}" aria-label="Remove rule for ${escapeHtml(name)}">Remove</button></li>`;
  }).join("");
}

function updateChainRule(key: string, rule: string | null | undefined) {
  const next = { ...editor.chainRules };
  if (rule === undefined) delete next[key];
  else next[key] = rule;
  editor.chainRules = next;
}

function refreshChainRules(keepRecipeChoice = false) {
  save();
  if (chainTarget) requestChainOptions(chainTarget.target, keepRecipeChoice ? chainTarget.recipe : undefined);
}

function renderChainRecipeChoice() {
  if (!chainTarget) return;
  const automatic = chainTarget.route?.production?.producer.recipe.id;
  const chosen = chainTarget.recipe;
  const rule = editor.chainRules[resourceKey(chainTarget.target)];
  const description = chosen ? potionMixName(chosen.id) ?? chosen.id : !chainTarget.route ? "Finding recipes…" :
    automatic ? `${rule === automatic ? "Preferred" : "Automatic"} · ${potionMixName(automatic) ?? automatic}`
      : rule === null ? "Stopped · use as a raw input" : "Automatic · use as a raw input";
  $("#chain-recipe-description").textContent = description;
  const button = $<HTMLButtonElement>("#chain-target-recipe");
  button.disabled = !chainTarget.options?.length;
  button.textContent = chosen ? "Change recipe…" : "Choose recipe…";
  $("#chain-recipe-automatic").hidden = !chosen;
  renderChainRuleActions();
}

function showChainOptionsError(error: string) {
  if (!$<HTMLDialogElement>("#chain-target").open) return;
  $("#chain-recipe-description").textContent = "Recipes unavailable";
  const message = $("#chain-target-error");
  message.textContent = error;
  message.hidden = false;
}

export function openRecipeSwap(processId: string) {
  const planner = editor.chainPlanner;
  const options = planner?.swapOptions(editor.plant, processId);
  if (!planner || !options || "reason" in options) return;
  ui.pickers.openRecipePicker(`Swap recipe for ${short(options.resource.id)}`, options.recipes, (recipe) => {
    const chain = planner.swap(editor.plant, processId, recipe.id, nextId, editor.chainRules);
    applyChainReplacement(processId, chain, "Recipe swapped and upstream branch rebuilt");
  });
}

export function editSelectedChainRule(action: "prefer-route" | "stop-expanding") {
  const planner = editor.chainPlanner;
  const component = editor.plant.components.find(({ id }) => id === interaction.selected);
  if (!planner || component?.kind !== "process") return;
  const output = singlePrimaryOutput(component.id);
  if (!output) return;
  const key = resourceKey(output.from.resource);
  if (action === "prefer-route") {
    const clear = editor.chainRules[key] === component.recipeId;
    updateChainRule(key, clear ? undefined : component.recipeId);
    save();
    render(false);
    setStatus(clear ? "Preferred recipe cleared" : `Preferred recipe saved for ${short(output.from.resource.id)}`);
    return;
  }
  try {
    const chain = planner.stop(editor.plant, component.id, nextId);
    updateChainRule(key, null);
    applyChainReplacement(component.id, chain, `Stopped at ${short(output.from.resource.id)} · Raw input`);
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Could not stop this branch");
  }
}

export function singlePrimaryOutput(processId: string) {
  const outlets = editor.plant.connections.filter(({ from, secondary }) => from.componentId === processId && !secondary);
  return outlets.length === 1 ? outlets[0] : undefined;
}

function applyChainReplacement(processId: string, chain: ReturnType<NonNullable<typeof editor.chainPlanner>["swap"]>, message: string) {
  const origin = editor.positions[processId] ?? { x: 0, y: 0 };
  for (const id of chain.removedComponentIds) {
    delete editor.positions[id];
    delete editor.portOrder[id];
  }
  placeChain(chain.plant.components, chain.depths, origin);
  editor.plant = chain.plant;
  finishChainEdit(chain.cycleInputs, message, chain.rootId);
}

function placeChain(components: PlantComponent[], depths: Map<string, number>, origin: Point, targetId?: string) {
  const byId = new Map(components.map((component) => [component.id, component]));
  const bottoms = new Map<number, number>();
  const height = (component?: PlantComponent) => {
    const recipe = component?.kind === "process" ? catalog.recipesById.get(component.recipeId) : undefined;
    return recipe ? processGeometry(short(recipe.id), Math.max(recipe.inputs.length, recipeOutputPorts(recipe).length)).height : 72;
  };
  const occupied = editor.plant.components.flatMap((component) => editor.positions[component.id]
    ? [{ ...editor.positions[component.id], height: height(component) }] : []);
  const place = (id: string, depth: number) => {
    const x = origin.x - depth * 460;
    const nodeHeight = height(byId.get(id));
    let y = bottoms.get(depth) ?? origin.y + (nodeHeight === 72 ? 62 : 0);
    if (depth !== 0 || bottoms.has(depth)) {
      for (const box of occupied.filter((box) => Math.abs(box.x - x) < 350).sort((a, b) => a.y - b.y)) {
        if (y + nodeHeight + 30 > box.y && y < box.y + box.height + 30) y = box.y + box.height + 30;
      }
    }
    editor.positions[id] = { x, y };
    bottoms.set(depth, y + nodeHeight + 46);
  };
  if (targetId) place(targetId, -1);
  for (const [id, depth] of depths) if (id !== targetId) place(id, depth);
}

function finishChainEdit(cycleInputs: string[], message: string, processId?: string) {
  interaction.selectionPopoverOpen = false;
  interaction.selected = processId ?? "";
  interaction.selectedIds = new Set(processId ? [processId] : []);
  interaction.selectedFlowIds.clear();
  interaction.pendingPort = undefined;
  interaction.previewPoint = undefined;
  save();
  fitView();
  setStatus(cycleInputs.length ? `${message} · Cycle stopped at ${cycleInputs.join(", ")} (raw input)` : message);
  render();
}
