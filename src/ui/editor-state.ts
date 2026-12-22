import { createPlant, normalizeBlazeFuelSettings } from "../core/index.ts";
import type { createRecipeChainPlanner, Plant, PlantConstraint, PlantQuantityRef, PortRef, Resource } from "../core/index.ts";
import type { RecipeChainRules } from "../core/recipe-chain.ts";
import type { Recipe } from "../recipes.ts";
import type { PlantRateAnalysis } from "../plant-analysis.ts";
import type { CanvasState } from "./canvas.ts";
import { normalizeRateDisplayOverrides } from "../core/rate-units.ts";
import type { Tap } from "./gestures.ts";
import type { Point } from "./editor-dom.ts";

type PortOrder = Record<string, { input?: string[]; output?: string[] }>;
type PointerGesture = {
  kind: "pan" | "move" | "duplicate" | "pending" | "pinch" | "box-select" | "link" | "reorder-or-link" | "port-reorder" | "flow";
  start: Point;
  origin: Point;
  id?: string;
  ids?: string[];
  origins?: Record<string, Point>;
  port?: PortRef;
  pointerType?: string;
  button?: number;
  timer?: number;
  moved?: boolean;
  background?: boolean;
  duplicated?: boolean;
  wasSelected?: boolean;
  wasPopoverOpen?: boolean;
  pinchDistance?: number;
  pinchScale?: number;
  constraintTarget?: PlantQuantityRef;
  initialPlant?: Plant;
  initialPositions?: Record<string, Point>;
  initialPortOrder?: PortOrder;
  initialSelected?: string;
  initialSelectedIds?: string[];
};

export const catalog = {
  recipes: [] as Recipe[],
  recipesById: new Map<string, Recipe>(),
  recipeCatalogLoaded: false,
  itemTags: {} as Record<string, string[]>,
  fluidTags: {} as Record<string, string[]>,
  itemAnimations: {} as CanvasState["itemAnimations"],
  itemModelIds: {} as CanvasState["itemModelIds"],
  itemModels: {} as CanvasState["itemModels"],
  machineModelIds: {} as CanvasState["machineModelIds"],
  machineModels: {} as CanvasState["machineModels"],
  machineLayoutRules: { blockStep: 16, basinMethods: [], basinModel: "", heaterModels: {} } as CanvasState["machineLayoutRules"],
  itemIcons: {} as Record<string, string>,
  knownItems: [] as Resource[],
};

export const editor = {
  chainPlanner: undefined as ReturnType<typeof createRecipeChainPlanner> | undefined,
  chainRules: load<RecipeChainRules>("chain-rules", {}),
  plant: loadPlant(),
  rateAnalysis: undefined as PlantRateAnalysis | undefined,
  positions: load<Record<string, Point>>("positions", {}),
  portOrder: load<PortOrder>("port-order", {}),
  rateDisplayOverrides: normalizeRateDisplayOverrides(load("rate-display-overrides", {})),
  blazeFuel: normalizeBlazeFuelSettings(load("blaze-fuel", null)),
};

export const interaction = {
  view: { x: 0, y: 0, scale: 1 },
  selected: "",
  selectedIds: new Set<string>(),
  selectedFlowIds: new Set<string>(),
  selectionPopoverOpen: false,
  pendingPort: undefined as { componentId: string; direction: "input" | "output"; resource: Resource } | undefined,
  previewPoint: undefined as Point | undefined,
  lastTap: undefined as Tap | undefined,
  pointers: new Map<number, Point>(),
  gesture: undefined as PointerGesture | undefined,
};

function load<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(`createrate:${key}`) ?? "null") ?? fallback; } catch { return fallback; } }

function loadPlant(): Plant {
  const stored = load<Plant>("plant", createPlant("main"));
  return {
    ...stored,
    constraints: (stored.constraints ?? []).map((constraint) =>
      "kind" in constraint ? constraint : { ...constraint, kind: "bound" as const }) as PlantConstraint[],
  };
}
