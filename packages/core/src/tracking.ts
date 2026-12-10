import type { CatalogFood, LogEntry, NutrientKey, Profile, Recipe } from './types.js';
import { effectiveClass } from './nutrient-class.js';
import { recipeLogTotals, recipePerServing, type RecipePerServingResult } from './recipes.js';

export function dayTotals(entries: readonly LogEntry[]): Partial<Record<NutrientKey, number>> {
  const totals: Partial<Record<NutrientKey, number>> = {};
  for (const entry of entries) if (!entry.deletedAt) for (const [key, value] of Object.entries(entry.totals) as [NutrientKey, number][]) {
    totals[key] = (totals[key] ?? 0) + value;
  }
  return totals;
}

export function dataCoverage(entries: readonly LogEntry[], key: NutrientKey): { reported: number; total: number } {
  const active = entries.filter((entry) => !entry.deletedAt);
  return { reported: active.filter((entry) => entry.totals[key] !== undefined).length, total: active.length };
}

export type TrackingStatus = 'in_progress' | 'met' | 'over' | 'ok' | 'near' | 'neutral' | 'untracked';
export function status(profile: Profile, key: NutrientKey, consumed: number | undefined): TrackingStatus {
  const kind = effectiveClass(profile, key);
  if (kind === 'monitor') return 'neutral';
  const goal = profile.targets[key];
  if (goal === undefined || consumed === undefined || !kind) return 'untracked';
  const ratio = goal === 0 ? (consumed > 0 ? Infinity : 0) : consumed / goal;
  if (kind === 'limit') return ratio <= .8 ? 'ok' : ratio <= 1 ? 'near' : 'over';
  if (key === 'calories' && ratio > 1.1) return 'over';
  return ratio >= 1 ? 'met' : 'in_progress';
}

export function averages(days: readonly (readonly LogEntry[])[]): { totals: Partial<Record<NutrientKey, number>>; included: number; total: number } {
  const logged = days.filter((entries) => entries.some((entry) => !entry.deletedAt));
  const sums = logged.reduce((result, entries) => {
    for (const [key, value] of Object.entries(dayTotals(entries)) as [NutrientKey, number][]) result[key] = (result[key] ?? 0) + value;
    return result;
  }, {} as Partial<Record<NutrientKey, number>>);
  for (const key of Object.keys(sums) as NutrientKey[]) sums[key] = sums[key]! / logged.length;
  return { totals: sums, included: logged.length, total: days.length };
}

export function logTotals(food: CatalogFood, servings: number): Partial<Record<NutrientKey, number>> {
  return Object.fromEntries(Object.entries(food.nutrition.perServing).map(([key, value]) => [key, Math.round(value * servings * 1000) / 1000])) as Partial<Record<NutrientKey, number>>;
}

export function scaleEntryTotals(entry: LogEntry, servings: number): Partial<Record<NutrientKey, number>> {
  return Object.fromEntries(Object.entries(entry.totals).map(([key, value]) => [key, Math.round(value * servings / entry.servings * 1000) / 1000])) as Partial<Record<NutrientKey, number>>;
}

type FoodLookup = ReadonlyMap<string, CatalogFood> | Readonly<Record<string, CatalogFood>>;
type RecipeLookup = ReadonlyMap<string, Recipe> | Readonly<Record<string, Recipe>>;

function lookupValue<T>(source: ReadonlyMap<string, T> | Readonly<Record<string, T>>, id: string): T | undefined {
  return source instanceof Map ? source.get(id) : (source as Readonly<Record<string, T>>)[id];
}

function lookupValues<T>(source: ReadonlyMap<string, T> | Readonly<Record<string, T>>): T[] {
  return source instanceof Map ? [...source.values()] : Object.values(source);
}

function sameTotals(a: Partial<Record<NutrientKey, number>>, b: Partial<Record<NutrientKey, number>>): boolean {
  const entries = Object.entries(a) as [NutrientKey, number][];
  const other = new Map(Object.entries(b));
  return entries.length === other.size && entries.every(([key, value]) => other.get(key) === value);
}

function sameNutrientList(a: readonly NutrientKey[] | undefined, b: readonly NutrientKey[] | undefined): boolean {
  const first = a ?? [];
  const second = b ?? [];
  return first.length === second.length && first.every((key) => second.includes(key));
}

function refreshedTimestamp(previous: string, now: string): string {
  const base = Date.parse(now);
  const prior = Date.parse(previous);
  return new Date(Math.max(Number.isFinite(base) ? base : Date.now(), (Number.isFinite(prior) ? prior : 0) + 1)).toISOString();
}

/** All recipes that directly or transitively use any of the seed recipe ids. */
function dependentRecipes(recipes: readonly Recipe[], seeds: Iterable<string>): Set<string> {
  const affected = new Set<string>(seeds);
  const queue = [...affected];
  const usedBy = new Map<string, string[]>();
  for (const recipe of recipes) {
    for (const ingredient of recipe.ingredients) {
      if (ingredient.recipeId === undefined) continue;
      const parents = usedBy.get(ingredient.recipeId) ?? [];
      parents.push(recipe.id);
      usedBy.set(ingredient.recipeId, parents);
    }
  }
  while (queue.length) {
    const id = queue.shift()!;
    for (const parent of usedBy.get(id) ?? []) {
      if (!affected.has(parent)) {
        affected.add(parent);
        queue.push(parent);
      }
    }
  }
  return affected;
}

function foodLookupMap(foodsById: FoodLookup, overrides: readonly CatalogFood[]): Map<string, CatalogFood> {
  const map = new Map<string, CatalogFood>();
  for (const food of lookupValues(foodsById)) map.set(food.id, food);
  for (const food of overrides) map.set(food.id, food);
  return map;
}

function refreshEntries(
  entries: readonly LogEntry[],
  foodMap: ReadonlyMap<string, CatalogFood>,
  recipesById: RecipeLookup,
  changedFoodIds: ReadonlySet<string>,
  affectedRecipes: ReadonlySet<string>,
  now: string
): LogEntry[] {
  const recipeCalcs = new Map<string, RecipePerServingResult>();
  const updated: LogEntry[] = [];
  for (const entry of entries) {
    if (entry.deletedAt) continue;
    let totals: Partial<Record<NutrientKey, number>> | undefined;
    let foodName: string | undefined;
    let partial: NutrientKey[] | undefined;
    let recipeEntry = false;
    if (entry.foodId !== undefined && changedFoodIds.has(entry.foodId)) {
      const food = foodMap.get(entry.foodId);
      if (!food) continue;
      totals = logTotals(food, entry.servings);
      foodName = food.name;
    } else if (entry.recipeId !== undefined && affectedRecipes.has(entry.recipeId)) {
      const recipe = lookupValue(recipesById, entry.recipeId);
      if (!recipe) continue;
      let calc = recipeCalcs.get(recipe.id);
      if (!calc) {
        calc = recipePerServing(recipe, foodMap, recipesById);
        recipeCalcs.set(recipe.id, calc);
      }
      if (calc.unresolved.length > 0) continue;
      totals = recipeLogTotals(calc.perServing, entry.servings);
      partial = calc.partial;
      foodName = recipe.name;
      recipeEntry = true;
    } else {
      continue;
    }
    const nextPartial = recipeEntry ? (partial!.length ? partial : undefined) : entry.partial;
    if (sameTotals(entry.totals, totals)
      && (foodName === undefined || entry.foodName === foodName)
      && sameNutrientList(entry.partial, nextPartial)) continue;
    const refreshed: LogEntry = { ...entry, totals, updatedAt: refreshedTimestamp(entry.updatedAt, now), syncPending: true };
    if (foodName !== undefined) refreshed.foodName = foodName;
    if (recipeEntry) {
      if (nextPartial?.length) refreshed.partial = nextPartial;
      else delete refreshed.partial;
    }
    updated.push(refreshed);
  }
  return updated;
}

/**
 * Recompute stored log totals for entries affected by catalog food updates.
 *
 * Direct food entries are rebuilt from the food's current `perServing` values. Recipe
 * entries are rebuilt for every recipe that transitively contains a changed food,
 * including recipes reached through nested recipe ingredients. Entries whose recipe
 * still has unresolved ingredients are left untouched. Returns only the entries that
 * actually changed, marked pending sync.
 */
export function recomputeLogEntriesForFoods(
  entries: readonly LogEntry[],
  foodsById: FoodLookup,
  recipesById: RecipeLookup,
  changedFoods: readonly CatalogFood[],
  now = new Date().toISOString()
): LogEntry[] {
  if (!changedFoods.length) return [];
  const changedFoodIds = new Set(changedFoods.map((food) => food.id));
  const foodMap = foodLookupMap(foodsById, changedFoods);
  const recipes = lookupValues(recipesById);
  const seeds = recipes
    .filter((recipe) => recipe.ingredients.some((ingredient) => ingredient.foodId !== undefined && changedFoodIds.has(ingredient.foodId)))
    .map((recipe) => recipe.id);
  return refreshEntries(entries, foodMap, recipesById, changedFoodIds, dependentRecipes(recipes, seeds), now);
}

/**
 * Recompute stored log totals for entries affected by recipe updates.
 *
 * Every non-deleted recipe in `changedRecipes` recomputes its own entries, and every
 * recipe that transitively uses one of them recomputes as well. Deleted recipes are
 * ignored so tombstones keep their historical snapshots. Entries whose recipe still
 * has unresolved ingredients are left untouched. Returns only changed entries marked
 * pending sync.
 */
export function recomputeLogEntriesForRecipes(
  entries: readonly LogEntry[],
  foodsById: FoodLookup,
  recipesById: RecipeLookup,
  changedRecipes: readonly Recipe[],
  now = new Date().toISOString()
): LogEntry[] {
  const active = changedRecipes.filter((recipe) => !recipe.deletedAt);
  if (!active.length) return [];
  const recipeMap = new Map<string, Recipe>();
  for (const recipe of lookupValues(recipesById)) recipeMap.set(recipe.id, recipe);
  for (const recipe of active) recipeMap.set(recipe.id, recipe);
  const recipes = [...recipeMap.values()];
  const foodMap = foodLookupMap(foodsById, []);
  return refreshEntries(entries, foodMap, recipeMap, new Set(), dependentRecipes(recipes, active.map((recipe) => recipe.id)), now);
}
