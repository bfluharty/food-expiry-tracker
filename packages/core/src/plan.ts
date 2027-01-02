import { addDays } from './dates.js';
import { recipePerServing } from './recipes.js';
import type { CatalogFood, PlanEntry, PlanSlot, Recipe, RecipeType } from './types.js';

/**
 * Meal plan helpers: Sunday-start calendar weeks (dates are YYYY-MM-DD in
 * America/New_York, so all math stays in UTC date space), slot type hints,
 * display-name resolution, and Log eligibility.
 */

/** Start of the week containing `date`; `weekStartDay` is 0 (Sunday) through 6 (Saturday). */
export function planWeekStart(date: string, weekStartDay = 0): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, -((day - weekStartDay + 7) % 7));
}

export function planWeekDates(weekStart: string): string[] {
  return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
}

export function shiftPlanWeek(weekStart: string, weeks: number): string {
  return addDays(weekStart, weeks * 7);
}

/** First day of the month containing `date`. */
export function planMonthStart(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

/** Every calendar date in the month containing `monthStart` (YYYY-MM-01). */
export function planMonthDates(monthStart: string): string[] {
  const [year, month] = monthStart.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: lastDay }, (_, index) => addDays(monthStart, index));
}

export function shiftPlanMonth(monthStart: string, months: number): string {
  const [year, month] = monthStart.split('-').map(Number);
  return `${new Date(Date.UTC(year, month - 1 + months, 1)).toISOString().slice(0, 7)}-01`;
}

const weekLabelFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function formatPlanWeekLabel(weekStart: string): string {
  const dates = planWeekDates(weekStart);
  const start = new Date(`${dates[0]}T00:00:00Z`);
  const end = new Date(`${dates[6]}T00:00:00Z`);
  return `${weekLabelFormat.format(start)} - ${weekLabelFormat.format(end)}, ${dates[6].slice(0, 4)}`;
}

const monthLabelFormat = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export function formatPlanMonthLabel(monthStart: string): string {
  return monthLabelFormat.format(new Date(`${monthStart}T00:00:00Z`));
}

export const PLAN_SLOT_SUGGESTED_TYPES: Record<PlanSlot, readonly RecipeType[]> = {
  breakfast: ['Breakfast', 'Drink'],
  lunch: ['Entree', 'Side', 'Sauce/Condiment', 'Drink'],
  dinner: ['Entree', 'Side', 'Sauce/Condiment', 'Dessert', 'Drink'],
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

export interface ShoppingListItem {
  foodId: string;
  name: string;
  /** Total units of the food's nutrition serving needed. */
  servings: number;
  /** Total amount when the serving has a g/ml basis. */
  amount?: number;
  unit?: 'g' | 'ml' | 'other';
  servingText?: string;
  servingsPerContainer?: number;
  /** ceil(servings / servingsPerContainer); only set when container info exists. */
  containers?: number;
}

export interface PlanShoppingList {
  items: ShoppingListItem[];
  /** Display names of planned recipes/foods that could not be expanded. */
  unresolved: string[];
}

const roundServings = (value: number) => Math.round(value * 100) / 100;

/**
 * Aggregate the ingredients needed for every recipe/food planned on `dates`.
 * Each planned recipe contributes one batch (its ingredient list as written);
 * nested recipe ingredients are expanded recursively. Quantities are in units
 * of each food's nutrition serving. Missing or cyclic references are reported
 * in `unresolved` rather than failing the whole list.
 */
export function planShoppingList(
  entries: readonly PlanEntry[],
  dates: readonly string[],
  foods?: FoodLookup,
  recipes?: RecipeLookup
): PlanShoppingList {
  const dateSet = new Set(dates);
  const totals = new Map<string, number>();
  const unresolved: string[] = [];
  const unresolvedSeen = new Set<string>();
  const addUnresolved = (name: string) => {
    if (!unresolvedSeen.has(name)) {
      unresolvedSeen.add(name);
      unresolved.push(name);
    }
  };

  /** Expands a recipe into base-food servings; returns names of ingredients that could not be resolved. */
  const expandRecipe = (recipe: Recipe, batches: number, ancestors: ReadonlySet<string>, problems: string[]): void => {
    for (const ingredient of recipe.ingredients) {
      if (ingredient.recipeId !== undefined) {
        const sub = lookup<Recipe>(recipes, ingredient.recipeId);
        if (!sub || sub.deletedAt || ancestors.has(ingredient.recipeId)) {
          problems.push(sub?.name ?? ingredient.recipeId);
          continue;
        }
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(ingredient.recipeId);
        const subBatches = sub.servings > 0 ? ingredient.servings / sub.servings : 0;
        expandRecipe(sub, batches * subBatches, nextAncestors, problems);
        continue;
      }
      if (ingredient.foodId !== undefined) {
        const food = lookup<CatalogFood>(foods, ingredient.foodId);
        if (!food || food.deletedAt) {
          problems.push(food?.name ?? ingredient.foodId);
          continue;
        }
        totals.set(ingredient.foodId, (totals.get(ingredient.foodId) ?? 0) + batches * ingredient.servings);
      }
    }
  };

  for (const entry of entries) {
    if (entry.deletedAt || !dateSet.has(entry.date) || entry.kind === 'note') continue;
    const display = planEntryDisplay(entry, foods, recipes);
    if (entry.kind === 'recipe') {
      const recipe = entry.recipeId ? lookup<Recipe>(recipes, entry.recipeId) : undefined;
      if (!recipe || recipe.deletedAt) {
        addUnresolved(display.name);
        continue;
      }
      const problems: string[] = [];
      expandRecipe(recipe, 1, new Set([recipe.id]), problems);
      if (problems.length > 0) addUnresolved(display.name);
      continue;
    }
    const food = entry.foodId ? lookup<CatalogFood>(foods, entry.foodId) : undefined;
    if (!food || food.deletedAt) {
      addUnresolved(display.name);
      continue;
    }
    totals.set(food.id, (totals.get(food.id) ?? 0) + (entry.servings ?? 1));
  }

  const items = [...totals.entries()].map(([foodId, servings]) => {
    const food = lookup<CatalogFood>(foods, foodId)!;
    const serving = food.nutrition.serving;
    const item: ShoppingListItem = {
      foodId,
      name: food.name,
      servings: roundServings(servings)
    };
    if (serving.unit === 'g' || serving.unit === 'ml') {
      item.amount = Math.round(servings * serving.amount * 10) / 10;
      item.unit = serving.unit;
    } else {
      item.unit = 'other';
      item.servingText = serving.text;
    }
    const perContainer = food.nutrition.servingsPerContainer;
    if (perContainer !== undefined && perContainer > 0) {
      item.servingsPerContainer = perContainer;
      item.containers = Math.ceil(servings / perContainer);
    }
    return item;
  }).sort((first, second) => first.name.localeCompare(second.name));

  return { items, unresolved };
}

/** Human-readable quantity for a shopping list row. */
export function shoppingListQuantity(item: ShoppingListItem): string {
  const servingsText = `${item.servings} serving${item.servings === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (item.containers !== undefined) {
    parts.push(`≈ ${item.containers} container${item.containers === 1 ? '' : 's'}`);
    parts.push(servingsText);
  } else if (item.unit === 'g' || item.unit === 'ml') {
    const amount = item.amount ?? 0;
    const amountText = Number.isInteger(amount) ? String(amount) : amount.toFixed(1);
    parts.push(`${amountText} ${item.unit}`);
    parts.push(servingsText);
  } else {
    parts.push(item.servingText ? `${servingsText} (${item.servingText})` : servingsText);
  }
  return parts.join(' · ');
}
