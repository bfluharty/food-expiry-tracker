import { NUTRIENT_REGISTRY } from './nutrients.js';
import type { CatalogFood, NutrientKey, Recipe } from './types.js';

export interface RecipePerServingResult {
  perServing: Partial<Record<NutrientKey, number>>;
  partial: NutrientKey[];
  unresolved: string[];
}

/**
 * Compute per-serving nutrition for a recipe.
 *
 * For each nutrient in the registry:
 * - If no ingredient reports it, it is unknown (omitted).
 * - If some but not all ingredients report it, the sum is used but the key is added to `partial`.
 * - If any ingredient is unresolved, `unresolved` is populated and the caller should block logging.
 */
export function recipePerServing(
  recipe: Recipe,
  foodsById: ReadonlyMap<string, CatalogFood> | Readonly<Record<string, CatalogFood>>
): RecipePerServingResult {
  const getFood = (id: string): CatalogFood | undefined =>
    foodsById instanceof Map ? foodsById.get(id) : (foodsById as Record<string, CatalogFood>)[id];

  const unresolved: string[] = [];
  for (const ingredient of recipe.ingredients) {
    if (!getFood(ingredient.foodId)) {
      unresolved.push(ingredient.foodId);
    }
  }

  const perServing: Partial<Record<NutrientKey, number>> = {};
  const partial: NutrientKey[] = [];

  if (unresolved.length > 0) {
    return { perServing, partial, unresolved };
  }

  for (const { key } of NUTRIENT_REGISTRY) {
    const reporting = recipe.ingredients.filter(
      (ingredient) => getFood(ingredient.foodId)?.nutrition.perServing[key] !== undefined
    );

    if (reporting.length === 0) continue; // unknown for this recipe

    const sum = reporting.reduce((total, ingredient) => {
      const food = getFood(ingredient.foodId)!;
      return total + (food.nutrition.perServing[key]! * ingredient.servings);
    }, 0);

    perServing[key] = Math.round(sum / recipe.servings * 1000) / 1000;

    if (reporting.length < recipe.ingredients.length) {
      partial.push(key);
    }
  }

  return { perServing, partial, unresolved };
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
