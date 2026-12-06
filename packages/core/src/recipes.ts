import { NUTRIENT_REGISTRY } from './nutrients.js';
import type { CatalogFood, NutrientKey, Recipe } from './types.js';

export interface RecipePerServingResult {
  perServing: Partial<Record<NutrientKey, number>>;
  partial: NutrientKey[];
  unresolved: string[];
}

type FoodLookup = ReadonlyMap<string, CatalogFood> | Readonly<Record<string, CatalogFood>>;
type RecipeLookup = ReadonlyMap<string, Recipe> | Readonly<Record<string, Recipe>>;

interface IngredientEntry {
  servings: number;
  map: Partial<Record<NutrientKey, number>>;
  partial: ReadonlySet<NutrientKey>;
}

function lookup<T>(source: FoodLookup | RecipeLookup | undefined, id: string): T | undefined {
  if (!source) return undefined;
  return source instanceof Map ? (source as ReadonlyMap<string, T>).get(id) : (source as Record<string, T>)[id];
}

/**
 * Compute per-serving nutrition for a recipe.
 *
 * For each nutrient in the registry:
 * - If no ingredient reports it, it is unknown (omitted).
 * - If some but not all ingredients report it, the sum is used but the key is added to `partial`.
 * - If any ingredient is unresolved (missing food/recipe, or a recipe cycle), `unresolved` is
 *   populated and the caller should block logging.
 *
 * Ingredients may reference catalog foods (`foodId`) or other recipes (`recipeId`). A recipe
 * ingredient's `servings` is a number of servings of that recipe.
 */
export function recipePerServing(
  recipe: Recipe,
  foodsById: FoodLookup,
  recipesById?: RecipeLookup
): RecipePerServingResult {
  const compute = (current: Recipe, ancestors: ReadonlySet<string>): RecipePerServingResult => {
    const unresolved: string[] = [];
    const entries: IngredientEntry[] = [];

    for (const ingredient of current.ingredients) {
      if (ingredient.recipeId !== undefined) {
        const sub = lookup<Recipe>(recipesById, ingredient.recipeId);
        if (!sub || ancestors.has(ingredient.recipeId)) {
          unresolved.push(ingredient.recipeId);
          continue;
        }
        const nextAncestors = new Set(ancestors);
        nextAncestors.add(ingredient.recipeId);
        const subResult = compute(sub, nextAncestors);
        if (subResult.unresolved.length > 0) {
          unresolved.push(...subResult.unresolved);
        } else {
          entries.push({
            servings: ingredient.servings,
            map: subResult.perServing,
            partial: new Set(subResult.partial)
          });
        }
        continue;
      }
      const food = ingredient.foodId !== undefined ? lookup<CatalogFood>(foodsById, ingredient.foodId) : undefined;
      if (!food) {
        unresolved.push(ingredient.foodId ?? ingredient.recipeId ?? '');
        continue;
      }
      entries.push({ servings: ingredient.servings, map: food.nutrition.perServing, partial: new Set() });
    }

    if (unresolved.length > 0) {
      return { perServing: {}, partial: [], unresolved: [...new Set(unresolved)] };
    }

    const perServing: Partial<Record<NutrientKey, number>> = {};
    const partial = new Set<NutrientKey>();

    for (const { key } of NUTRIENT_REGISTRY) {
      const reporting = entries.filter((entry) => entry.map[key] !== undefined);

      if (reporting.length === 0) continue; // unknown for this recipe

      const sum = reporting.reduce((total, entry) => total + entry.map[key]! * entry.servings, 0);

      perServing[key] = Math.round((sum / current.servings) * 1000) / 1000;

      if (
        reporting.length < entries.length ||
        reporting.some((entry) => entry.partial.has(key))
      ) {
        partial.add(key);
      }
    }

    return { perServing, partial: [...partial], unresolved: [] };
  };

  return compute(recipe, new Set([recipe.id]));
}

/**
 * Compute log entry totals from a recipe per-serving result and a number of servings logged.
 */
export function recipeLogTotals(
  perServing: Partial<Record<NutrientKey, number>>,
  servingsLogged: number
): Partial<Record<NutrientKey, number>> {
  return Object.fromEntries(
    Object.entries(perServing).map(([key, value]) => [
      key,
      Math.round(value * servingsLogged * 1000) / 1000
    ])
  ) as Partial<Record<NutrientKey, number>>;
}
