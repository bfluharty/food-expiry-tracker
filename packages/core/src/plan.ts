import { addDays } from './dates.js';
import { recipePerServing } from './recipes.js';
import type { CatalogFood, PlanEntry, PlanSlot, Recipe, RecipeType } from './types.js';

/**
 * Meal plan helpers: Sunday-start calendar weeks (dates are YYYY-MM-DD in
 * America/New_York, so all math stays in UTC date space), slot type hints,
 * display-name resolution, and Log eligibility.
 */

export function planWeekStart(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -day);
}

export function planWeekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
}

export function shiftPlanWeek(weekStart: string, weeks: number): string {
  return addDays(weekStart, weeks * 7);
}

const weekLabelFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function formatPlanWeekLabel(weekStart: string): string {
  const dates = planWeekDates(weekStart);
  const start = new Date(`${dates[0]}T00:00:00Z`);
  const end = new Date(`${dates[6]}T00:00:00Z`);
  return `${weekLabelFormat.format(start)} - ${weekLabelFormat.format(end)}, ${dates[6].slice(0, 4)}`;
}

export const PLAN_SLOT_SUGGESTED_TYPES: Record<PlanSlot, readonly RecipeType[]> = {
  breakfast: ['Breakfast', 'Drink'],
  lunch: ['Entree', 'Side', 'Drink'],
  dinner: ['Entree', 'Side', 'Dessert', 'Drink'],
  snack: ['Snack', 'Dessert', 'Drink']
};

/** Recipes with no Type always match every slot. */
export function planRecipeSuggestedForSlot(recipe: Pick<Recipe, 'type'>, slot: PlanSlot): boolean {
  return recipe.type === undefined || PLAN_SLOT_SUGGESTED_TYPES[slot].includes(recipe.type);
}

/** Planned items within a slot, oldest first. */
export function planEntriesForSlot(
  entries: readonly PlanEntry[],
  date: string,
  slot: PlanSlot
): PlanEntry[] {
  return entries
    .filter((entry) => !entry.deletedAt && entry.date === date && entry.slot === slot)
    .sort((first, second) => first.createdAt.localeCompare(second.createdAt) || first.id.localeCompare(second.id));
}

type FoodLookup = ReadonlyMap<string, CatalogFood> | Readonly<Record<string, CatalogFood>>;
type RecipeLookup = ReadonlyMap<string, Recipe> | Readonly<Record<string, Recipe>>;

function lookup<T>(source: FoodLookup | RecipeLookup | undefined, id: string): T | undefined {
  if (!source) return undefined;
  return source instanceof Map ? (source as ReadonlyMap<string, T>).get(id) : (source as Record<string, T>)[id];
}

export interface PlanEntryDisplay {
  /** Live name when the recipe/food resolves and is not deleted, else the snapshot. */
  name: string;
  /** True when the referenced recipe/food exists but is deleted. */
  deleted: boolean;
  /** True when the live record was found and is not deleted (notes are always resolved). */
  resolved: boolean;
}

export function planEntryDisplay(
  entry: PlanEntry,
  foods?: FoodLookup,
  recipes?: RecipeLookup
): PlanEntryDisplay {
  if (entry.kind === 'note') {
    return { name: entry.note ?? '', deleted: false, resolved: true };
  }
  if (entry.kind === 'recipe') {
    const recipe = entry.recipeId ? lookup<Recipe>(recipes, entry.recipeId) : undefined;
    if (recipe && !recipe.deletedAt) return { name: recipe.name, deleted: false, resolved: true };
    if (recipe?.deletedAt) return { name: entry.name ?? 'Recipe', deleted: true, resolved: false };
    return { name: entry.name ?? 'Recipe', deleted: false, resolved: false };
  }
  const food = entry.foodId ? lookup<CatalogFood>(foods, entry.foodId) : undefined;
  if (food && !food.deletedAt) return { name: food.name, deleted: false, resolved: true };
  if (food?.deletedAt) return { name: entry.name ?? 'Food', deleted: true, resolved: false };
  return { name: entry.name ?? 'Food', deleted: false, resolved: false };
}

export interface PlanLogState {
  allowed: boolean;
  reason?: string;
}

/**
 * Whether a planned item can be logged right now. Mirrors the Log dialog rules:
 * deleted or unresolved recipes/foods are blocked, and a recipe additionally
 * needs every ingredient resolved and at least one usable nutrient.
 */
export function planEntryLogState(
  entry: PlanEntry,
  foods?: FoodLookup,
  recipes?: RecipeLookup
): PlanLogState {
  if (entry.kind === 'note') return { allowed: false, reason: 'Notes cannot be logged.' };
  const display = planEntryDisplay(entry, foods, recipes);
  if (display.deleted) {
    return { allowed: false, reason: entry.kind === 'recipe' ? 'Recipe was deleted.' : 'Food was deleted.' };
  }
  if (!display.resolved) {
    return { allowed: false, reason: entry.kind === 'recipe' ? 'Waiting for recipe to sync.' : 'Waiting for food to sync.' };
  }
  if (entry.kind === 'recipe' && entry.recipeId) {
    const recipe = lookup<Recipe>(recipes, entry.recipeId);
    if (recipe) {
      const calc = recipePerServing(recipe, foods ?? {}, recipes);
      if (calc.unresolved.length > 0) return { allowed: false, reason: 'Waiting for ingredients to sync.' };
      if (Object.keys(calc.perServing).length === 0) return { allowed: false, reason: 'No usable nutrition data.' };
    }
  }
  return { allowed: true };
}

/** Log entries may not be dated in the future, so future plans log as today. */
export function planLogDate(entryDate: string, today: string): string {
  return entryDate <= today ? entryDate : today;
}

/** Move keeps the same record (same id) with a new date/slot. */
export function planEntryMoved(entry: PlanEntry, date: string, slot: PlanSlot, now: string): PlanEntry {
  return { ...entry, date, slot, updatedAt: now };
}

/** Copy creates a new record with a new id and fresh timestamps. */
export function planEntryCopied(entry: PlanEntry, date: string, slot: PlanSlot, now: string, id: string): PlanEntry {
  const { id: _id, createdAt: _created, updatedAt: _updated, deletedAt: _deleted, serverUpdatedAt: _server, syncPending: _pending, ...content } = entry;
  return { ...content, date, slot, id, createdAt: now, updatedAt: now };
}
