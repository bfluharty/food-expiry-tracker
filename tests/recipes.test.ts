import { describe, expect, it, vi } from 'vitest';
import {
  nutritionSyncRequestError,
  recipeLogTotals,
  recipePerServing,
  scaleEntryTotals,
  type CatalogFood,
  type LogEntry,
  type Recipe
} from '../packages/core/src/index.js';

const foodId1 = '550e8400-e29b-41d4-a716-446655440001';
const foodId2 = '550e8400-e29b-41d4-a716-446655440002';
const recipeId = '550e8400-e29b-41d4-a716-446655440003';
const profileId = '550e8400-e29b-41d4-a716-446655440004';
const entryId = '550e8400-e29b-41d4-a716-446655440005';
const now = '2026-11-28T12:00:00.000Z';

const oats: CatalogFood = {
  id: foodId1,
  name: 'Oats',
  nutrition: {
    v: 1,
    source: 'manual',
    fetchedAt: now,
    serving: { amount: 40, unit: 'g' },
    perServing: { calories: 150, protein: 5, fiber: 4 }
  },
  createdAt: now,
  updatedAt: now
};

const milk: CatalogFood = {
  id: foodId2,
  name: 'Milk',
  nutrition: {
    v: 1,
    source: 'manual',
    fetchedAt: now,
    serving: { amount: 240, unit: 'ml' },
    perServing: { calories: 120, protein: 8, calcium: 300 }
  },
  createdAt: now,
  updatedAt: now
};

const baseRecipe: Recipe = {
  id: recipeId,
  name: 'Overnight oats',
  servings: 2,
  ingredients: [
    { foodId: foodId1, servings: 1.5 },
    { foodId: foodId2, servings: 1 }
  ],
  createdAt: now,
  updatedAt: now
};

const subRecipeId = '550e8400-e29b-41d4-a716-446655440006';
const subRecipe: Recipe = {
  id: subRecipeId,
  name: 'Oat blend',
  servings: 1,
  ingredients: [{ foodId: foodId1, servings: 2 }],
  createdAt: now,
  updatedAt: now
};

describe('recipes core', () => {
  it('computes per-serving nutrition, partial metadata, and omits unknown nutrients', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, oats], [foodId2, milk]]);
    const result = recipePerServing(baseRecipe, foods);

    expect(result.unresolved).toEqual([]);
    // calories: (150 * 1.5 + 120 * 1) / 2 = 345 / 2 = 172.5
    // protein: (5 * 1.5 + 8 * 1) / 2 = 15.5 / 2 = 7.75
    // fiber: (4 * 1.5) / 2 = 3 (only oats reports fiber -> partial)
    // calcium: (300 * 1) / 2 = 150 (only milk reports calcium -> partial)
    expect(result.perServing).toEqual({
      calories: 172.5,
      protein: 7.75,
      fiber: 3,
      calcium: 150
    });
    expect(result.partial).toEqual(['fiber', 'calcium']);
    expect(result.perServing.sodium).toBeUndefined();
  });

  it('rounds per-serving values to 3 decimals', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, oats]]);
    const recipe: Recipe = {
      ...baseRecipe,
      servings: 3,
      ingredients: [{ foodId: foodId1, servings: 1 }]
    };
    const result = recipePerServing(recipe, foods);
    // protein: 5 / 3 = 1.6666... -> 1.667
    // fiber: 4 / 3 = 1.3333... -> 1.333
    expect(result.perServing).toEqual({ calories: 50, protein: 1.667, fiber: 1.333 });
    expect(result.partial).toEqual([]);
  });

  it('resolves ingredients whose catalog food is deleted', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, { ...oats, deletedAt: now }], [foodId2, milk]]);
    const result = recipePerServing(baseRecipe, foods);
    expect(result.unresolved).toEqual([]);
    expect(result.perServing.calories).toBe(172.5);
  });

  it('reports unresolved ingredients and returns empty perServing', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, oats]]);
    const result = recipePerServing(baseRecipe, foods);
    expect(result.unresolved).toEqual([foodId2]);
    expect(result.perServing).toEqual({});
    expect(result.partial).toEqual([]);
  });

  it('computes per-serving nutrition through nested recipe ingredients', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, oats], [foodId2, milk]]);
    const recipes = new Map<string, Recipe>([[subRecipeId, subRecipe]]);
    const recipe: Recipe = {
      id: recipeId,
      name: 'Breakfast bowl',
      servings: 2,
      ingredients: [
        { recipeId: subRecipeId, servings: 1 },
        { foodId: foodId2, servings: 1 }
      ],
      createdAt: now,
      updatedAt: now
    };
    const result = recipePerServing(recipe, foods, recipes);
    expect(result.unresolved).toEqual([]);
    // subRecipe per serving: oats 2 servings -> calories 300, protein 10, fiber 8
    // parent: (300 * 1 + 120 * 1) / 2 = 210 calories; protein (10 + 8) / 2 = 9; calcium 150
    expect(result.perServing.calories).toBe(210);
    expect(result.perServing.protein).toBe(9);
    expect(result.perServing.calcium).toBe(150);
    expect(result.perServing.fiber).toBe(4);
    expect(result.partial).toEqual(['fiber', 'calcium']);
  });

  it('propagates unresolved ingredients from nested recipes', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, oats]]);
    const recipes = new Map<string, Recipe>([[subRecipeId, subRecipe]]);
    const recipe: Recipe = {
      ...baseRecipe,
      ingredients: [{ recipeId: subRecipeId, servings: 1 }, { foodId: foodId2, servings: 1 }]
    };
    const result = recipePerServing(recipe, foods, recipes);
    expect(result.unresolved).toEqual([foodId2]);
    expect(result.perServing).toEqual({});
  });

  it('reports recipe cycles as unresolved instead of recursing forever', () => {
    const foods = new Map<string, CatalogFood>([[foodId1, oats]]);
    const cyclic: Recipe = {
      id: recipeId,
      name: 'Loop',
      servings: 1,
      ingredients: [{ recipeId: subRecipeId, servings: 1 }],
      createdAt: now,
      updatedAt: now
    };
    const loopingSub: Recipe = {
      ...subRecipe,
      ingredients: [{ recipeId: recipeId, servings: 1 }]
    };
    const recipes = new Map<string, Recipe>([[subRecipeId, loopingSub]]);
    const result = recipePerServing(cyclic, foods, recipes);
    expect(result.unresolved).toEqual([recipeId]);
    expect(result.perServing).toEqual({});
  });

  it('computes recipeLogTotals and scales recipe entry totals', () => {
    const totals = recipeLogTotals({ calories: 172.5, protein: 7.75 }, 1.5);
    expect(totals).toEqual({ calories: 258.75, protein: 11.625 });

    const entry: LogEntry = {
      id: entryId,
      profileId,
      date: '2026-11-28',
      recipeId,
      foodName: 'Overnight oats',
      servings: 1.5,
      totals,
      partial: ['fiber'],
      loggedAt: now,
      updatedAt: now
    };
    expect(scaleEntryTotals(entry, 3)).toEqual({ calories: 517.5, protein: 23.25 });
  });
});

describe('recipe and log entry sync validation', () => {
  it('accepts valid recipes including decimal yield and ingredient servings', () => {
    const err = nutritionSyncRequestError({
      cursors: {},
      pullLogsFor: [],
      changes: {
        profiles: [],
        foods: [],
        logs: [],
        recipes: [
          {
            ...baseRecipe,
            servings: 1.13,
            ingredients: [{ foodId: foodId1, servings: 0.125 }]
          }
        ]
      }
    });
    expect(err).toBeUndefined();
  });

  it('rejects invalid recipe fields', () => {
    const check = (recipe: unknown) =>
      nutritionSyncRequestError({
        cursors: {},
        pullLogsFor: [],
        changes: { profiles: [], foods: [], logs: [], recipes: [recipe as Recipe] }
      });

    expect(check({ ...baseRecipe, name: '' })).toMatch(/name/i);
    expect(check({ ...baseRecipe, name: 'x'.repeat(81) })).toMatch(/name/i);
    expect(check({ ...baseRecipe, servings: 0 })).toMatch(/servings/i);
    expect(check({ ...baseRecipe, servings: 100.01 })).toMatch(/servings/i);
    expect(check({ ...baseRecipe, servings: 1.123456 })).toMatch(/servings/i);
    expect(check({ ...baseRecipe, ingredients: [] })).toMatch(/ingredients/i);
    expect(check({
      ...baseRecipe,
      ingredients: [{ foodId: foodId1, servings: 1 }, { foodId: foodId1, servings: 2 }]
    })).toMatch(/repeated/i);
    expect(check({
      ...baseRecipe,
      ingredients: [{ foodId: foodId1, servings: 0.123456 }]
    })).toMatch(/servings/i);
  });

  it('accepts recipe ingredients and rejects ambiguous or repeated ingredient ids', () => {
    const check = (recipe: unknown) =>
      nutritionSyncRequestError({
        cursors: {},
        pullLogsFor: [],
        changes: { profiles: [], foods: [], logs: [], recipes: [recipe as Recipe] }
      });

    expect(check({
      ...baseRecipe,
      ingredients: [{ recipeId: subRecipeId, servings: 1 }]
    })).toBeUndefined();

    expect(check({
      ...baseRecipe,
      ingredients: [{ foodId: foodId1, recipeId: subRecipeId, servings: 1 }]
    })).toMatch(/foodId or recipeId/i);

    expect(check({
      ...baseRecipe,
      ingredients: [{ servings: 1 }]
    })).toMatch(/foodId or recipeId/i);

    expect(check({
      ...baseRecipe,
      ingredients: [
        { foodId: foodId1, servings: 1 },
        { recipeId: foodId1, servings: 1 }
      ]
    })).toMatch(/repeated/i);
  });

  it('enforces exactly one of foodId or recipeId on log entries and validates partial keys', () => {
    const checkLog = (log: unknown) =>
      nutritionSyncRequestError({
        cursors: {},
        pullLogsFor: [],
        changes: { profiles: [], foods: [], logs: [log as LogEntry], recipes: [] }
      });

    expect(checkLog({
      id: entryId,
      profileId,
      recipeId,
      foodName: 'Overnight oats',
      date: '2026-11-28',
      servings: 1.13,
      totals: { calories: 172.5 },
      partial: ['fiber'],
      loggedAt: now,
      updatedAt: now
    })).toBeUndefined();

    // Both foodId and recipeId
    expect(checkLog({
      id: entryId,
      profileId,
      foodId: foodId1,
      recipeId,
      foodName: 'Overnight oats',
      date: '2026-11-28',
      servings: 1,
      totals: {},
      loggedAt: now,
      updatedAt: now
    })).toMatch(/exactly one/i);

    // Neither foodId nor recipeId
    expect(checkLog({
      id: entryId,
      profileId,
      foodName: 'Overnight oats',
      date: '2026-11-28',
      servings: 1,
      totals: {},
      loggedAt: now,
      updatedAt: now
    })).toMatch(/exactly one/i);

    // Invalid partial key
    expect(checkLog({
      id: entryId,
      profileId,
      recipeId,
      foodName: 'Overnight oats',
      date: '2026-11-28',
      servings: 1,
      totals: {},
      partial: ['unknownKey'],
      loggedAt: now,
      updatedAt: now
    })).toMatch(/partial/i);
  });
});

describe('/nutrition-sync recipes handler', () => {
  it('saves recipes with LWW, handles tombstones, and pulls recipes with cursor', async () => {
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

    const res = await nutritionHandler({
      headers: { 'x-api-key': 'secret-123' },
      requestContext: { http: { method: 'POST' } },
      isBase64Encoded: false,
      body: JSON.stringify({
        cursors: {},
        changes: { profiles: [], foods: [], logs: [], recipes: [baseRecipe] },
        pullLogsFor: []
      })
    } as never) as { statusCode: number; body: string };

    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.changes.recipes.length).toBeGreaterThanOrEqual(1);
    expect(body.changes.recipes[0].id).toBe(recipeId);
    expect(body.cursors.recipes).toBeTruthy();
    expect(body.hasMore.recipes).toBe(false);

    // Tombstone sets expiresAt in DynamoDB
    const deletedAt = '2026-11-29T12:00:00.000Z';
    const res2 = await nutritionHandler({
      headers: { 'x-api-key': 'secret-123' },
      requestContext: { http: { method: 'POST' } },
      isBase64Encoded: false,
      body: JSON.stringify({
        cursors: { recipes: body.cursors.recipes },
        changes: {
          profiles: [],
          foods: [],
          logs: [],
          recipes: [{ ...baseRecipe, deletedAt, updatedAt: deletedAt }]
        },
        pullLogsFor: []
      })
    } as never) as { statusCode: number; body: string };

    expect(res2.statusCode).toBe(200);
    const stored = store.get(`RECIPE#${recipeId}`);
    expect(stored?.deletedAt).toBe(deletedAt);
    expect(typeof stored?.expiresAt).toBe('number');
  });

  it('keeps catalog food tombstones permanently and propagates them to other devices', async () => {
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

    const deletedAt = '2026-11-29T12:00:00.000Z';
    const tombstone = { ...oats, deletedAt, updatedAt: deletedAt };
    const post = (body: unknown) => nutritionHandler({
      headers: { 'x-api-key': 'secret-123' },
      requestContext: { http: { method: 'POST' } },
      isBase64Encoded: false,
      body: JSON.stringify(body)
    } as never) as Promise<{ statusCode: number; body: string }>;

    const res = await post({
      cursors: {},
      changes: { profiles: [], foods: [tombstone], logs: [] },
      pullLogsFor: []
    });
    expect(res.statusCode).toBe(200);

    // Food tombstones get no expiresAt, unlike log/profile/recipe tombstones.
    const stored = store.get(`FOOD#${foodId1}`);
    expect(stored?.deletedAt).toBe(deletedAt);
    expect(stored?.expiresAt).toBeUndefined();

    // A second device pulling foods receives the tombstone.
    const cursor = (JSON.parse(res.body).cursors as { foods: string }).foods;
    const pull = await post({
      cursors: { foods: cursor },
      changes: { profiles: [], foods: [], logs: [] },
      pullLogsFor: []
    });
    expect(pull.statusCode).toBe(200);
    const pulled = (JSON.parse(pull.body).changes as { foods: CatalogFood[] }).foods;
    expect(pulled.some((food) => food.id === foodId1 && food.deletedAt === deletedAt)).toBe(true);
  });
});
