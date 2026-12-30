import { describe, expect, it, vi } from 'vitest';
import {
  nutritionSyncRequestError,
  planWeekStart,
  planWeekDates,
  shiftPlanWeek,
  formatPlanWeekLabel,
  planMonthStart,
  planMonthDates,
  shiftPlanMonth,
  formatPlanMonthLabel,
  planRecipeSuggestedForSlot,
  planEntriesForSlot,
  planEntryDisplay,
  planEntryLogState,
  planEntryMoved,
  planEntryCopied,
  planLogDate,
  planShoppingList,
  shoppingListQuantity,
  recipePerServing,
  type CatalogFood,
  type PlanEntry,
  type Recipe
} from '../packages/core/src/index.js';

const now = '2026-11-28T12:00:00.000Z';
const later = '2026-11-29T12:00:00.000Z';
const foodId = '550e8400-e29b-41d4-a716-446655440001';
const recipeId = '550e8400-e29b-41d4-a716-446655440002';
const planId = '550e8400-e29b-41d4-a716-446655440003';
const newId = '550e8400-e29b-41d4-a716-446655440004';

const food: CatalogFood = {
  id: foodId,
  name: 'Oats',
  nutrition: {
    v: 1,
    source: 'manual',
    fetchedAt: now,
    serving: { amount: 40, unit: 'g' },
    perServing: { calories: 150, protein: 5 }
  },
  createdAt: now,
  updatedAt: now
};

const recipe: Recipe = {
  id: recipeId,
  name: 'Overnight oats',
  servings: 2,
  cuisine: 'American',
  type: 'Breakfast',
  ingredients: [{ foodId, servings: 1.5 }],
  createdAt: now,
  updatedAt: now
};

const baseEntry: PlanEntry = {
  id: planId,
  date: '2026-12-01',
  slot: 'dinner',
  kind: 'recipe',
  recipeId,
  name: 'Overnight oats',
  servings: 2,
  createdAt: now,
  updatedAt: now
};

const validRequest = (planEntries: unknown[]) => ({
  cursors: {},
  changes: { profiles: [], foods: [], logs: [], recipes: [], planEntries },
  pullLogsFor: []
});

describe('plan weeks', () => {
  it('starts weeks on Sunday', () => {
    // 2026-12-01 is a Tuesday; its Sunday is 2026-11-29.
    expect(planWeekStart('2026-12-01')).toBe('2026-11-29');
    // A Sunday maps to itself.
    expect(planWeekStart('2026-11-29')).toBe('2026-11-29');
    // Saturday maps back six days.
    expect(planWeekStart('2026-12-05')).toBe('2026-11-29');
  });

  it('handles month and year boundaries', () => {
    expect(planWeekStart('2027-01-01')).toBe('2026-12-27'); // Friday -> prior Sunday
    expect(planWeekDates('2026-12-27')).toEqual([
      '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02'
    ]);
    expect(shiftPlanWeek('2026-12-27', 1)).toBe('2027-01-03');
    expect(shiftPlanWeek('2026-12-27', -1)).toBe('2026-12-20');
  });

  it('crosses DST changes without shifting dates', () => {
    // US DST ends 2026-11-01; the week containing it still has seven calendar dates.
    const start = planWeekStart('2026-11-04');
    expect(start).toBe('2026-11-01');
    expect(planWeekDates(start)).toHaveLength(7);
    expect(planWeekDates(start)[6]).toBe('2026-11-07');
  });

  it('formats a week label', () => {
    expect(formatPlanWeekLabel('2026-11-29')).toBe('Nov 29 - Dec 5, 2026');
    expect(formatPlanWeekLabel('2026-12-27')).toBe('Dec 27 - Jan 2, 2027');
  });

  it('supports configurable week start days', () => {
    // Tuesday-start weeks: 2026-12-01 is a Tuesday.
    expect(planWeekStart('2026-12-01', 2)).toBe('2026-12-01');
    expect(planWeekStart('2026-12-02', 2)).toBe('2026-12-01');
    // Sunday 2026-11-29 belongs to the Tuesday-start week beginning 2026-11-24.
    expect(planWeekStart('2026-11-29', 2)).toBe('2026-11-24');
    expect(planWeekStart('2026-11-30', 2)).toBe('2026-11-24');
    // Monday-start weeks.
    expect(planWeekStart('2026-12-01', 1)).toBe('2026-11-30');
    expect(planWeekStart('2026-11-30', 1)).toBe('2026-11-30');
    // Week dates still produce seven days from the computed start.
    expect(planWeekDates(planWeekStart('2026-12-05', 2))).toEqual([
      '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07'
    ]);
  });
});

describe('plan months', () => {
  it('finds the month start and lists every date', () => {
    expect(planMonthStart('2026-12-15')).toBe('2026-12-01');
    expect(planMonthStart('2026-12-01')).toBe('2026-12-01');
    expect(planMonthDates('2026-12-01')).toHaveLength(31);
    expect(planMonthDates('2026-12-01')[0]).toBe('2026-12-01');
    expect(planMonthDates('2026-12-01')[30]).toBe('2026-12-31');
    // 2026 is not a leap year; 2024 is.
    expect(planMonthDates('2026-02-01')).toHaveLength(28);
    expect(planMonthDates('2024-02-01')).toHaveLength(29);
  });

  it('shifts months across year boundaries', () => {
    expect(shiftPlanMonth('2026-12-01', 1)).toBe('2027-01-01');
    expect(shiftPlanMonth('2026-01-01', -1)).toBe('2025-12-01');
    expect(shiftPlanMonth('2026-06-01', 14)).toBe('2027-08-01');
  });

  it('formats a month label', () => {
    expect(formatPlanMonthLabel('2026-12-01')).toBe('December 2026');
    expect(formatPlanMonthLabel('2027-01-01')).toBe('January 2027');
  });
});

describe('plan entry validation', () => {
  it('accepts a valid recipe entry', () => {
    expect(nutritionSyncRequestError(validRequest([baseEntry]))).toBeUndefined();
  });

  it('accepts valid food and note entries', () => {
    const foodEntry: PlanEntry = {
      id: planId, date: '2026-12-01', slot: 'snack', kind: 'food', foodId, name: 'Oats', servings: 1, createdAt: now, updatedAt: now
    };
    const noteEntry: PlanEntry = {
      id: newId, date: '2026-12-02', slot: 'lunch', kind: 'note', note: 'Eating out', createdAt: now, updatedAt: now
    };
    expect(nutritionSyncRequestError(validRequest([foodEntry, noteEntry]))).toBeUndefined();
  });

  it('rejects bad ids, dates, slots, and kinds', () => {
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, id: 'nope' }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, date: '2026-13-40' }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, date: '12/01/2026' }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, slot: 'brunch' }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, kind: 'drink' }]))).toMatch(/plan entry/);
  });

  it('enforces per-kind required and forbidden fields', () => {
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, foodId }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, note: 'hi' }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, name: undefined }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, servings: undefined }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, recipeId: undefined }]))).toMatch(/plan entry/);
    const foodEntry = { id: planId, date: '2026-12-01', slot: 'snack', kind: 'food', foodId, name: 'Oats', servings: 1, createdAt: now, updatedAt: now };
    expect(nutritionSyncRequestError(validRequest([{ ...foodEntry, recipeId }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...foodEntry, note: 'x' }]))).toMatch(/plan entry/);
    const noteEntry = { id: planId, date: '2026-12-01', slot: 'snack', kind: 'note', note: 'hi', createdAt: now, updatedAt: now };
    expect(nutritionSyncRequestError(validRequest([{ ...noteEntry, name: 'x' }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...noteEntry, servings: 1 }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...noteEntry, foodId }]))).toMatch(/plan entry/);
  });

  it('enforces lengths, servings range, and decimals', () => {
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, name: 'x'.repeat(121) }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, servings: 0 }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, servings: 100.01 }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, servings: 1.234 }]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, servings: 1.25 }]))).toBeUndefined();
    const noteEntry = { id: planId, date: '2026-12-01', slot: 'snack', kind: 'note', note: 'x'.repeat(121), createdAt: now, updatedAt: now };
    expect(nutritionSyncRequestError(validRequest([noteEntry]))).toMatch(/plan entry/);
    expect(nutritionSyncRequestError(validRequest([{ ...noteEntry, note: '   ' }]))).toMatch(/plan entry/);
  });

  it('rejects unexpected fields and oversized records', () => {
    expect(nutritionSyncRequestError(validRequest([{ ...baseEntry, bogus: 1 }]))).toMatch(/plan entry/);
    const huge = { ...baseEntry, name: 'x'.repeat(120), note: undefined };
    expect(nutritionSyncRequestError(validRequest([huge]))).toBeUndefined();
  });
});

describe('plan slot hints', () => {
  it('suggests types per slot and always includes typeless recipes', () => {
    expect(planRecipeSuggestedForSlot({ type: 'Breakfast' }, 'breakfast')).toBe(true);
    expect(planRecipeSuggestedForSlot({ type: 'Breakfast' }, 'dinner')).toBe(false);
    expect(planRecipeSuggestedForSlot({ type: 'Dessert' }, 'snack')).toBe(true);
    expect(planRecipeSuggestedForSlot({ type: 'Dessert' }, 'breakfast')).toBe(false);
    expect(planRecipeSuggestedForSlot({}, 'breakfast')).toBe(true);
    expect(planRecipeSuggestedForSlot({ type: undefined }, 'lunch')).toBe(true);
  });
});

describe('plan display and log eligibility', () => {
  const foods = new Map([[foodId, food]]);
  const recipes = new Map([[recipeId, recipe]]);

  it('orders slot items by createdAt', () => {
    const older = { ...baseEntry, id: newId, createdAt: '2026-11-01T00:00:00.000Z' };
    const newer = { ...baseEntry, id: planId, createdAt: '2026-11-02T00:00:00.000Z' };
    expect(planEntriesForSlot([newer, older], '2026-12-01', 'dinner').map((e) => e.id)).toEqual([newId, planId]);
    expect(planEntriesForSlot([newer], '2026-12-02', 'dinner')).toEqual([]);
    expect(planEntriesForSlot([{ ...newer, deletedAt: later }], '2026-12-01', 'dinner')).toEqual([]);
  });

  it('resolves live names, snapshots, and deleted markers', () => {
    expect(planEntryDisplay(baseEntry, foods, recipes)).toEqual({ name: 'Overnight oats', deleted: false, resolved: true });
    const renamed = { ...recipe, name: 'New name' };
    expect(planEntryDisplay(baseEntry, foods, new Map([[recipeId, renamed]])).name).toBe('New name');
    const deletedRecipe = { ...recipe, deletedAt: later };
    expect(planEntryDisplay(baseEntry, foods, new Map([[recipeId, deletedRecipe]]))).toEqual({ name: 'Overnight oats', deleted: true, resolved: false });
    expect(planEntryDisplay(baseEntry, foods, new Map())).toEqual({ name: 'Overnight oats', deleted: false, resolved: false });
    const foodEntry: PlanEntry = { ...baseEntry, kind: 'food', foodId, recipeId: undefined, name: 'Oats snapshot' };
    expect(planEntryDisplay(foodEntry, foods, recipes).name).toBe('Oats');
    const note: PlanEntry = { ...baseEntry, kind: 'note', note: 'Eating out', recipeId: undefined, name: undefined, servings: undefined };
    expect(planEntryDisplay(note, foods, recipes).name).toBe('Eating out');
  });

  it('computes log eligibility', () => {
    expect(planEntryLogState(baseEntry, foods, recipes).allowed).toBe(true);
    const unresolvedRecipe = { ...recipe, ingredients: [{ foodId: '550e8400-e29b-41d4-a716-446655440099', servings: 1 }] };
    const unresolved = planEntryLogState(baseEntry, foods, new Map([[recipeId, unresolvedRecipe]]));
    expect(unresolved.allowed).toBe(false);
    expect(unresolved.reason).toMatch(/ingredients/i);
    const deletedRecipe = { ...recipe, deletedAt: later };
    expect(planEntryLogState(baseEntry, foods, new Map([[recipeId, deletedRecipe]])).reason).toMatch(/deleted/i);
    expect(planEntryLogState(baseEntry, foods, new Map()).reason).toMatch(/sync/i);
    const emptyRecipe = { ...recipe, ingredients: [{ foodId, servings: 1 }] };
    const noNutrition = { ...food, nutrition: { ...food.nutrition, perServing: {} } };
    expect(planEntryLogState(baseEntry, new Map([[foodId, noNutrition]]), new Map([[recipeId, emptyRecipe]])).reason).toMatch(/nutrition/i);
    const foodEntry: PlanEntry = { ...baseEntry, kind: 'food', foodId, recipeId: undefined };
    expect(planEntryLogState(foodEntry, foods, recipes).allowed).toBe(true);
    const note: PlanEntry = { ...baseEntry, kind: 'note', note: 'x', recipeId: undefined, name: undefined, servings: undefined };
    expect(planEntryLogState(note, foods, recipes).allowed).toBe(false);
  });

  it('defaults log dates to today for future plans', () => {
    expect(planLogDate('2026-12-01', '2026-12-05')).toBe('2026-12-01');
    expect(planLogDate('2026-12-10', '2026-12-05')).toBe('2026-12-05');
    expect(planLogDate('2026-12-05', '2026-12-05')).toBe('2026-12-05');
  });
});

describe('plan move and copy', () => {
  it('move keeps the id and updates date, slot, and updatedAt', () => {
    const moved = planEntryMoved(baseEntry, '2026-12-03', 'lunch', later);
    expect(moved.id).toBe(planId);
    expect(moved.date).toBe('2026-12-03');
    expect(moved.slot).toBe('lunch');
    expect(moved.updatedAt).toBe(later);
    expect(moved.createdAt).toBe(now);
    expect(moved.recipeId).toBe(recipeId);
  });

  it('copy creates a new id with the same content and fresh timestamps', () => {
    const copied = planEntryCopied(baseEntry, '2026-12-04', 'snack', later, newId);
    expect(copied.id).toBe(newId);
    expect(copied.id).not.toBe(planId);
    expect(copied.date).toBe('2026-12-04');
    expect(copied.slot).toBe('snack');
    expect(copied.kind).toBe('recipe');
    expect(copied.recipeId).toBe(recipeId);
    expect(copied.name).toBe('Overnight oats');
    expect(copied.servings).toBe(2);
    expect(copied.createdAt).toBe(later);
    expect(copied.updatedAt).toBe(later);
    expect(copied.deletedAt).toBeUndefined();
    expect(nutritionSyncRequestError(validRequest([copied]))).toBeUndefined();
  });
});

describe('plan shopping list', () => {
  const milkId = '550e8400-e29b-41d4-a716-446655440005';
  const subRecipeId = '550e8400-e29b-41d4-a716-446655440006';
  const milk: CatalogFood = {
    id: milkId,
    name: 'Milk',
    nutrition: {
      v: 1,
      source: 'manual',
      fetchedAt: now,
      serving: { amount: 240, unit: 'ml', text: '1 cup (240 ml)' },
      servingsPerContainer: 8,
      perServing: {}
    },
    createdAt: now,
    updatedAt: now
  };
  const bakingSoda: CatalogFood = {
    id: '550e8400-e29b-41d4-a716-446655440007',
    name: 'Baking soda',
    nutrition: {
      v: 1,
      source: 'manual',
      fetchedAt: now,
      serving: { amount: 1, unit: 'other', text: '1 tsp' },
      perServing: {}
    },
    createdAt: now,
    updatedAt: now
  };
  const foods = new Map([[foodId, food], [milkId, milk], [bakingSoda.id, bakingSoda]]);
  const subRecipe: Recipe = {
    id: subRecipeId,
    name: 'Simple syrup',
    servings: 4,
    ingredients: [{ foodId: milkId, servings: 2 }],
    createdAt: now,
    updatedAt: now
  };
  const nestedRecipe: Recipe = {
    ...recipe,
    id: '550e8400-e29b-41d4-a716-446655440008',
    name: 'Syrup oats',
    ingredients: [{ recipeId: subRecipeId, servings: 8 }, { foodId: bakingSoda.id, servings: 1 }]
  };
  const recipes = new Map([[recipeId, recipe], [subRecipeId, subRecipe], [nestedRecipe.id, nestedRecipe]]);

  it('aggregates one batch of a planned recipe regardless of planned servings', () => {
    const planned = { ...baseEntry, servings: 10 };
    const { items, unresolved } = planShoppingList([planned], ['2026-12-01'], foods, recipes);
    expect(unresolved).toEqual([]);
    expect(items).toEqual([{
      foodId,
      name: 'Oats',
      servings: 1.5,
      amount: 60,
      unit: 'g'
    }]);
  });

  it('expands nested recipe ingredients into base foods', () => {
    const entry: PlanEntry = { ...baseEntry, recipeId: nestedRecipe.id, name: 'Syrup oats' };
    const { items } = planShoppingList([entry], ['2026-12-01'], foods, recipes);
    // 8 servings of a 4-serving syrup = 2 batches x 2 milk servings = 4 milk servings.
    const milkItem = items.find((item) => item.foodId === milkId);
    expect(milkItem?.servings).toBe(4);
    expect(milkItem?.containers).toBe(1);
    expect(milkItem?.servingsPerContainer).toBe(8);
    expect(items.find((item) => item.foodId === bakingSoda.id)?.servings).toBe(1);
  });

  it('combines recipe ingredients and direct food entries, sorted by name', () => {
    const foodEntry: PlanEntry = {
      id: newId, date: '2026-12-01', slot: 'snack', kind: 'food', foodId: milkId, name: 'Milk', servings: 3, createdAt: now, updatedAt: now
    };
    const { items } = planShoppingList([baseEntry, foodEntry], ['2026-12-01'], foods, recipes);
    expect(items.map((item) => item.name)).toEqual(['Milk', 'Oats']);
    expect(items[0].servings).toBe(3);
    expect(items[0].containers).toBe(1);
  });

  it('only includes entries within the given dates and skips notes and tombstones', () => {
    const otherDay = { ...baseEntry, id: newId, date: '2026-12-05' };
    const deleted = { ...baseEntry, deletedAt: later };
    const note: PlanEntry = { id: planId, date: '2026-12-01', slot: 'lunch', kind: 'note', note: 'Out', createdAt: now, updatedAt: now };
    const { items } = planShoppingList([otherDay, deleted, note], ['2026-12-01'], foods, recipes);
    expect(items).toEqual([]);
  });

  it('reports unresolved recipes, foods, and cycles without failing', () => {
    const missingRecipe = { ...recipe, id: '550e8400-e29b-41d4-a716-446655440009', name: 'Missing', ingredients: [{ foodId: 'missing-food', servings: 1 }] };
    const missingRecipes = new Map([...recipes, [missingRecipe.id, missingRecipe]]);
    const cycleA: Recipe = { ...recipe, id: '550e8400-e29b-41d4-a716-446655440010', name: 'Cycle', ingredients: [{ recipeId: '550e8400-e29b-41d4-a716-446655440011', servings: 1 }] };
    const cycleB: Recipe = { ...recipe, id: '550e8400-e29b-41d4-a716-446655440011', ingredients: [{ recipeId: cycleA.id, servings: 1 }] };
    const cyclicRecipes = new Map([...missingRecipes, [cycleA.id, cycleA], [cycleB.id, cycleB]]);
    const entries: PlanEntry[] = [
      { ...baseEntry, recipeId: missingRecipe.id, name: 'Missing' },
      { ...baseEntry, id: newId, recipeId: cycleA.id, name: 'Cycle' },
      { ...baseEntry, kind: 'food', foodId: 'missing-food', recipeId: undefined, name: 'Ghost' }
    ];
    const { items, unresolved } = planShoppingList(entries, ['2026-12-01'], foods, cyclicRecipes);
    expect(items).toEqual([]);
    expect(unresolved).toContain('Missing');
    expect(unresolved).toContain('Cycle');
    expect(unresolved).toContain('Ghost');
  });

  it('formats quantities with containers, weights, and serving text', () => {
    const { items } = planShoppingList([baseEntry], ['2026-12-01'], foods, recipes);
    const oats = items[0];
    expect(shoppingListQuantity(oats)).toBe('60 g · 1.5 servings');
    const milkEntry: PlanEntry = { id: newId, date: '2026-12-01', slot: 'breakfast', kind: 'food', foodId: milkId, name: 'Milk', servings: 20, createdAt: now, updatedAt: now };
    const milkList = planShoppingList([milkEntry], ['2026-12-01'], foods, recipes);
    expect(shoppingListQuantity(milkList.items[0])).toBe('≈ 3 containers · 20 servings');
    const sodaEntry: PlanEntry = { ...milkEntry, foodId: bakingSoda.id, name: 'Baking soda', servings: 2 };
    const sodaList = planShoppingList([sodaEntry], ['2026-12-01'], foods, recipes);
    expect(shoppingListQuantity(sodaList.items[0])).toBe('2 servings (1 tsp)');
  });
});

describe('/nutrition-sync planEntries handler', () => {
  const setup = async (env: Record<string, string> = {}) => {
    const store = new Map<string, Record<string, unknown>>();
    const sendMock = vi.fn(async (command: { input: Record<string, unknown> }) => {
      const name = command.constructor.name;
      if (name === 'GetCommand') {
        const key = command.input.Key as { pk: string; sk: string };
        return { Item: store.get(`${key.pk}#${key.sk}`) };
      }
      if (name === 'PutCommand') {
        const item = command.input.Item as { pk: string; sk: string; updatedAt: string };
        const existing = store.get(`${item.pk}#${item.sk}`);
        if (existing && (existing.updatedAt as string) >= item.updatedAt) {
          const err = new Error('Condition failed');
          err.name = 'ConditionalCheckFailedException';
          throw err;
        }
        store.set(`${item.pk}#${item.sk}`, item);
        return {};
      }
      if (name === 'QueryCommand') {
        const vals = command.input.ExpressionAttributeValues as { ':pk': string; ':floor'?: string };
        const items = [...store.values()].filter((item) =>
          item.pk === vals[':pk'] && (!vals[':floor'] || (item.serverUpdatedAt as string) > vals[':floor'])
        );
        return { Items: items };
      }
      return {};
    });
    vi.resetModules();
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    vi.doMock('@aws-sdk/lib-dynamodb', () => ({
      DynamoDBDocumentClient: { from: () => ({ send: sendMock }) },
      GetCommand: class GetCommand { constructor(public input: Record<string, unknown>) {} },
      PutCommand: class PutCommand { constructor(public input: Record<string, unknown>) {} },
      QueryCommand: class QueryCommand { constructor(public input: Record<string, unknown>) {} },
      BatchWriteCommand: class BatchWriteCommand { constructor(public input: Record<string, unknown>) {} }
    }));
    vi.doMock('../services/aws/src/shared/sync-auth.js', () => ({
      constantTimeEqual: (a: string, b: string) => a === b,
      getSyncSecret: async () => 'secret-123'
    }));
    const { nutritionHandler } = await import('../services/aws/src/sync/nutrition-handler.js');
    const post = (body: unknown, key = 'secret-123') => nutritionHandler({
      headers: { 'x-api-key': key },
      requestContext: { http: { method: 'POST' } },
      isBase64Encoded: false,
      body: JSON.stringify(body)
    } as never) as Promise<{ statusCode: number; body: string }>;
    return { store, post };
  };

  it('rejects unauthorized and invalid plan entries', async () => {
    const { post } = await setup();
    const bad = await post(validRequest([baseEntry]), 'wrong');
    expect(bad.statusCode).toBe(401);
    const invalid = await post(validRequest([{ ...baseEntry, slot: 'brunch' }]));
    expect(invalid.statusCode).toBe(400);
  });

  it('saves plan entries under PLAN with LWW, tombstones, cursor pulls, and paging fields', async () => {
    const { store, post } = await setup();
    const res = await post(validRequest([baseEntry]));
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    const saved = body.changes.planEntries.find((entry: PlanEntry) => entry.id === planId);
    expect(saved?.kind).toBe('recipe');
    expect(body.cursors.planEntries).toBeTruthy();
    expect(body.hasMore.planEntries).toBe(false);
    const stored = store.get(`PLAN#2026-12-01#${planId}`);
    expect(stored?.kind).toBe('recipe');
    expect(stored?.pk).toBe('PLAN');
    expect(stored?.sk).toBe(`2026-12-01#${planId}`);

    // Older write loses; newer tombstone wins and gets expiresAt.
    const stale = await post(validRequest([{ ...baseEntry, name: 'Stale', updatedAt: '2026-11-01T00:00:00.000Z' }]));
    expect(stale.statusCode).toBe(200);
    expect(store.get(`PLAN#2026-12-01#${planId}`)?.name).toBe('Overnight oats');
    const deletedAt = '2026-11-30T12:00:00.000Z';
    await post(validRequest([{ ...baseEntry, deletedAt, updatedAt: deletedAt }]));
    const tomb = store.get(`PLAN#2026-12-01#${planId}`);
    expect(tomb?.deletedAt).toBe(deletedAt);
    expect(typeof tomb?.expiresAt).toBe('number');

    // A second device pulls the tombstone via the plan cursor.
    const cursor = (JSON.parse(res.body).cursors as { planEntries: string }).planEntries;
    const pull = await post({ cursors: { planEntries: cursor }, changes: { profiles: [], foods: [], logs: [], recipes: [] }, pullLogsFor: [] });
    expect(pull.statusCode).toBe(200);
    const pulled = (JSON.parse(pull.body).changes as { planEntries: PlanEntry[] }).planEntries;
    expect(pulled.some((entry) => entry.id === planId && entry.deletedAt === deletedAt)).toBe(true);
  });

  it('sets expiresAt from the entry date when PLAN_RETENTION_MONTHS is enabled', async () => {
    const { store, post } = await setup({ PLAN_RETENTION_MONTHS: '1' });
    const res = await post(validRequest([baseEntry]));
    expect(res.statusCode).toBe(200);
    const stored = store.get(`PLAN#2026-12-01#${planId}`);
    // 2026-12-01 + 1 month = 2027-01-01 UTC.
    expect(stored?.expiresAt).toBe(Math.floor(Date.parse('2027-01-01T00:00:00.000Z') / 1000));
  });
});
