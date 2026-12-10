import { describe, expect, it } from 'vitest';
import { recomputeLogEntriesForFoods, recomputeLogEntriesForRecipes } from '../packages/core/src/index.js';
import type { CatalogFood, LogEntry, NutrientKey, Recipe } from '../packages/core/src/types.js';

const now = '2026-12-01T12:00:00.000Z';
const later = '2026-12-02T12:00:00.000Z';

const foodId = '550e8400-e29b-41d4-a716-446655440001';
const otherFoodId = '550e8400-e29b-41d4-a716-446655440002';
const recipeId = '550e8400-e29b-41d4-a716-446655440003';
const parentRecipeId = '550e8400-e29b-41d4-a716-446655440004';
const profileId = '550e8400-e29b-41d4-a716-446655440005';

function food(overrides: Partial<CatalogFood> = {}): CatalogFood {
  return {
    id: foodId,
    name: 'Oats',
    nutrition: {
      v: 1,
      source: 'manual',
      fetchedAt: now,
      serving: { amount: 40, unit: 'g' },
      perServing: { calories: 150, protein: 5, fiber: 4 }
    },
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

function entry(overrides: Partial<LogEntry> = {}): LogEntry {
  return {
    id: crypto.randomUUID(),
    profileId,
    date: '2026-11-30',
    foodId,
    foodName: 'Oats',
    servings: 2,
    totals: { calories: 300, protein: 10, fiber: 8 },
    loggedAt: '2026-11-30T08:00:00.000Z',
    updatedAt: '2026-11-30T08:00:00.000Z',
    ...overrides
  };
}

describe('recomputeLogEntriesForFoods', () => {
  it('recomputes direct food entries and refreshes the logged name', () => {
    const updated = food({
      name: 'Rolled oats',
      nutrition: { ...food().nutrition, perServing: { calories: 200, protein: 6 } }
    });
    const foods = new Map([[foodId, updated], [otherFoodId, food({ id: otherFoodId, name: 'Milk' })]]);
    const target = entry();
    const untouched = entry({ foodId: otherFoodId, foodName: 'Milk' });
    const deleted = entry({ deletedAt: now });

    const result = recomputeLogEntriesForFoods([target, untouched, deleted], foods, new Map(), [updated], later);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: target.id,
      foodName: 'Rolled oats',
      totals: { calories: 400, protein: 12 },
      syncPending: true
    });
    expect(result[0]!.totals.fiber).toBeUndefined();
    expect(result[0]!.updatedAt > target.updatedAt).toBe(true);
  });

  it('returns nothing when stored totals already match', () => {
    const unchanged = food();
    const foods = new Map([[foodId, unchanged]]);
    const target = entry({ totals: { calories: 300, protein: 10, fiber: 8 } });
    expect(recomputeLogEntriesForFoods([target], foods, new Map(), [unchanged], later)).toEqual([]);
  });

  it('recomputes recipe entries for recipes containing the food, including nested recipes', () => {
    const recipe: Recipe = {
      id: recipeId,
      name: 'Oat bowl',
      servings: 2,
      ingredients: [{ foodId, servings: 2 }],
      createdAt: now,
      updatedAt: now
    };
    const parent: Recipe = {
      id: parentRecipeId,
      name: 'Big bowl',
      servings: 1,
      ingredients: [{ recipeId, servings: 1 }, { foodId: otherFoodId, servings: 1 }],
      createdAt: now,
      updatedAt: now
    };
    const other = food({ id: otherFoodId, name: 'Milk', nutrition: { ...food().nutrition, perServing: { calories: 100 } } });
    const updated = food({ nutrition: { ...food().nutrition, perServing: { calories: 200, protein: 6, fiber: 4 } } });
    const foods = new Map([[foodId, updated], [otherFoodId, other]]);
    const recipes = new Map([[recipeId, recipe], [parentRecipeId, parent]]);

    const recipeEntry = entry({ foodId: undefined, recipeId, foodName: 'Oat bowl', totals: { calories: 150 }, partial: ['fiber'] });
    const parentEntry = entry({ foodId: undefined, recipeId: parentRecipeId, foodName: 'Big bowl', totals: { calories: 999 } });
    const unrelated = entry({ foodId: undefined, recipeId: crypto.randomUUID(), foodName: 'Other', totals: { calories: 1 } });

    const result = recomputeLogEntriesForFoods([recipeEntry, parentEntry, unrelated], foods, recipes, [updated], later);

    expect(result.map((item) => item.id).sort()).toEqual([recipeEntry.id, parentEntry.id].sort());
    const refreshedRecipe = result.find((item) => item.id === recipeEntry.id)!;
    // perServing calories = 200 * 2 / 2 = 200; entry servings 2 -> 400
    expect(refreshedRecipe.totals).toEqual({ calories: 400, protein: 12, fiber: 8 });
    expect(refreshedRecipe.partial).toBeUndefined();
    expect(refreshedRecipe.foodName).toBe('Oat bowl');
  });

  it('skips recipe entries whose recipe still has unresolved ingredients', () => {
    const recipe: Recipe = {
      id: recipeId,
      name: 'Oat bowl',
      servings: 1,
      ingredients: [{ foodId, servings: 1 }, { foodId: otherFoodId, servings: 1 }],
      createdAt: now,
      updatedAt: now
    };
    const updated = food({ nutrition: { ...food().nutrition, perServing: { calories: 200 } } });
    const foods = new Map([[foodId, updated]]);
    const recipes = new Map([[recipeId, recipe]]);
    const target = entry({ foodId: undefined, recipeId, foodName: 'Oat bowl', totals: { calories: 150 } });

    expect(recomputeLogEntriesForFoods([target], foods, recipes, [updated], later)).toEqual([]);
  });

  it('clears partial metadata when the recipe becomes fully reported', () => {
    const recipe: Recipe = {
      id: recipeId,
      name: 'Oat bowl',
      servings: 1,
      ingredients: [{ foodId, servings: 1 }],
      createdAt: now,
      updatedAt: now
    };
    const updated = food({ nutrition: { ...food().nutrition, perServing: { calories: 200, protein: 6, fiber: 4, calcium: 100 } } });
    const foods = new Map([[foodId, updated]]);
    const recipes = new Map([[recipeId, recipe]]);
    const target = entry({
      foodId: undefined,
      recipeId,
      foodName: 'Oat bowl',
      servings: 1,
      totals: { calories: 150 },
      partial: ['calcium' as NutrientKey]
    });

    const result = recomputeLogEntriesForFoods([target], foods, recipes, [updated], later);
    expect(result).toHaveLength(1);
    expect(result[0]!.partial).toBeUndefined();
    expect(result[0]!.totals.calcium).toBe(100);
  });
});

describe('recomputeLogEntriesForRecipes', () => {
  const recipe: Recipe = {
    id: recipeId,
    name: 'Oat bowl',
    servings: 2,
    ingredients: [{ foodId, servings: 2 }],
    createdAt: now,
    updatedAt: now
  };
  const foods = new Map<string, CatalogFood>([[foodId, food()]]);

  it('recomputes a logged recipe entry when an ingredient is added', () => {
    const milk = food({ id: otherFoodId, name: 'Milk', nutrition: { ...food().nutrition, perServing: { calories: 100, calcium: 300 } } });
    const edited: Recipe = {
      ...recipe,
      name: 'Oat bowl v2',
      ingredients: [...recipe.ingredients, { foodId: otherFoodId, servings: 1 }]
    };
    const withMilk = new Map(foods).set(otherFoodId, milk);
    const recipes = new Map([[recipeId, edited]]);
    const target = entry({
      foodId: undefined,
      recipeId,
      foodName: 'Oat bowl',
      servings: 2,
      totals: { calories: 300, protein: 10, fiber: 8 }
    });

    const result = recomputeLogEntriesForRecipes([target], withMilk, recipes, [edited], later);

    expect(result).toHaveLength(1);
    // perServing: calories (150*2 + 100*1)/2 = 200, protein (5*2)/2 = 5 (partial),
    // fiber (4*2)/2 = 4 (partial), calcium (300*1)/2 = 150 (partial); x 2 servings
    expect(result[0]!.totals).toEqual({ calories: 400, protein: 10, fiber: 8, calcium: 300 });
    expect(result[0]!.partial).toEqual(['protein', 'fiber', 'calcium']);
    expect(result[0]!.foodName).toBe('Oat bowl v2');
    expect(result[0]!.syncPending).toBe(true);
  });

  it('recomputes entries for recipes that contain the edited recipe', () => {
    const parent: Recipe = {
      id: parentRecipeId,
      name: 'Big bowl',
      servings: 1,
      ingredients: [{ recipeId, servings: 1 }],
      createdAt: now,
      updatedAt: now
    };
    const edited: Recipe = { ...recipe, servings: 4 };
    const recipes = new Map([[recipeId, edited], [parentRecipeId, parent]]);
    const own = entry({ foodId: undefined, recipeId, foodName: 'Oat bowl', servings: 1, totals: { calories: 150 } });
    const parentEntry = entry({ foodId: undefined, recipeId: parentRecipeId, foodName: 'Big bowl', servings: 1, totals: { calories: 999 } });

    const result = recomputeLogEntriesForRecipes([own, parentEntry], foods, recipes, [edited], later);

    expect(result.map((item) => item.id).sort()).toEqual([own.id, parentEntry.id].sort());
    // edited yield 4: perServing calories = 150*2/4 = 75
    expect(result.find((item) => item.id === own.id)!.totals.calories).toBe(75);
    // parent perServing calories = 75; entry servings 1 -> 75
    expect(result.find((item) => item.id === parentEntry.id)!.totals.calories).toBe(75);
  });

  it('ignores deleted recipes so tombstones keep their snapshots', () => {
    const deleted: Recipe = { ...recipe, deletedAt: now };
    const target = entry({ foodId: undefined, recipeId, foodName: 'Oat bowl', totals: { calories: 1 } });
    expect(recomputeLogEntriesForRecipes([target], foods, new Map([[recipeId, deleted]]), [deleted], later)).toEqual([]);
  });

  it('skips recipe entries whose recipe still has unresolved ingredients', () => {
    const edited: Recipe = {
      ...recipe,
      ingredients: [...recipe.ingredients, { foodId: otherFoodId, servings: 1 }]
    };
    const recipes = new Map([[recipeId, edited]]);
    const target = entry({ foodId: undefined, recipeId, foodName: 'Oat bowl', totals: { calories: 1 } });
    expect(recomputeLogEntriesForRecipes([target], foods, recipes, [edited], later)).toEqual([]);
  });
});
