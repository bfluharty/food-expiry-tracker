import type { CatalogFood, Cuisine, Recipe, RecipeIngredient, RecipeType } from './types.js';

export function recipeCuisine(recipe: Pick<Recipe, 'cuisine'>): Cuisine {
  return recipe.cuisine ?? 'Misc';
}

export type RecipeSortKey = 'az' | 'za' | 'newest' | 'oldest';
export type RecipeCuisineFilter = 'all' | Cuisine;
export type RecipeTypeFilter = 'all' | RecipeType | 'not-set';

export interface RecipeFilterOptions {
  search?: string;
  cuisine?: RecipeCuisineFilter;
  type?: RecipeTypeFilter;
  sort?: RecipeSortKey;
}

const nameCollator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function filterRecipes(recipes: readonly Recipe[], options: RecipeFilterOptions = {}): Recipe[] {
  const needle = options.search?.trim().toLowerCase() ?? '';
  const cuisine = options.cuisine ?? 'all';
  const type = options.type ?? 'all';
  const sort = options.sort ?? 'az';
  const filtered = recipes.filter((recipe) => {
    if (recipe.deletedAt) return false;
    if (needle && !recipe.name.toLowerCase().includes(needle)) return false;
    if (cuisine !== 'all' && recipeCuisine(recipe) !== cuisine) return false;
    if (type === 'not-set') {
      if (recipe.type !== undefined) return false;
    } else if (type !== 'all' && recipe.type !== type) {
      return false;
    }
    return true;
  });
  const byName = (first: Recipe, second: Recipe) => nameCollator.compare(first.name, second.name);
  switch (sort) {
    case 'za':
      return filtered.sort((first, second) => nameCollator.compare(second.name, first.name));
    case 'newest':
      return filtered.sort((first, second) => second.createdAt.localeCompare(first.createdAt) || byName(first, second));
    case 'oldest':
      return filtered.sort((first, second) => first.createdAt.localeCompare(second.createdAt) || byName(first, second));
    default:
      return filtered.sort(byName);
  }
}

export function recipeFiltersActive(options: RecipeFilterOptions): boolean {
  return Boolean(options.search?.trim())
    || (options.cuisine !== undefined && options.cuisine !== 'all')
    || (options.type !== undefined && options.type !== 'all')
    || (options.sort !== undefined && options.sort !== 'az');
}

type FoodLookup = ReadonlyMap<string, CatalogFood> | Readonly<Record<string, CatalogFood>>;
type RecipeLookup = ReadonlyMap<string, Recipe> | Readonly<Record<string, Recipe>>;

function lookup<T>(source: FoodLookup | RecipeLookup | undefined, id: string): T | undefined {
  if (!source) return undefined;
  return source instanceof Map ? (source as ReadonlyMap<string, T>).get(id) : (source as Record<string, T>)[id];
}

function formatAmount(servings: number): string {
  return String(servings);
}

/**
 * One-line ingredient description such as "Whole milk: 2.5 x 1 cup (240 ml)".
 * Deleted catalog foods still display; unresolved references get a placeholder.
 */
export function recipeIngredientLine(
  ingredient: RecipeIngredient,
  foods?: FoodLookup,
  recipes?: RecipeLookup
): string {
  if (ingredient.foodId !== undefined) {
    const food = lookup<CatalogFood>(foods, ingredient.foodId);
    if (!food) return 'Food not synced yet';
    const serving = food.nutrition?.serving;
    const servingText = serving?.text
      ?? (serving
        ? serving.unit === 'other'
          ? String(serving.amount)
          : `${serving.amount} ${serving.unit}`
        : undefined);
    const amount = formatAmount(ingredient.servings);
    return servingText
      ? `${food.name}: ${amount} x ${servingText}`
      : `${food.name}: ${amount} servings`;
  }
  if (ingredient.recipeId !== undefined) {
    const subRecipe = lookup<Recipe>(recipes, ingredient.recipeId);
    if (!subRecipe) return 'Recipe not synced yet';
    return `${subRecipe.name} (recipe): ${formatAmount(ingredient.servings)} servings`;
  }
  return 'Ingredient not synced yet';
}
