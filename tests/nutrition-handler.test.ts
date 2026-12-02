import { describe, expect, it, vi } from 'vitest';
import { foodIdFor } from '../packages/core/src/index.js';
import type { CatalogFood } from '../packages/core/src/types.js';

const now = '2026-11-28T12:00:00.000Z';
const later = '2026-11-29T12:00:00.000Z';

function food(id: string, name: string): CatalogFood {
  return {
    id,
    name,
    category: 'Grain',
    nutrition: { v: 1, source: 'manual', fetchedAt: now, serving: { amount: 40, unit: 'g' }, perServing: { calories: 150 } },
    createdAt: now,
    updatedAt: now
  };
}

describe('/nutrition-sync food identity', () => {
  it('rejects overwriting a catalog food id with a different legacy identity', async () => {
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
    const id = foodIdFor({ name: 'Oats', category: 'Grain' });
    store.set(`FOOD#${id}`, { ...food(id, 'Oats'), pk: 'FOOD', sk: id, serverUpdatedAt: now });
    const post = (record: CatalogFood) => nutritionHandler({
      headers: { 'x-api-key': 'secret-123' },
      requestContext: { http: { method: 'POST' } },
      isBase64Encoded: false,
      body: JSON.stringify({ cursors: {}, changes: { profiles: [], foods: [record], logs: [] }, pullLogsFor: [] })
    } as never) as Promise<{ statusCode: number; body: string }>;

    const conflict = await post({ ...food(id, 'Rice'), updatedAt: later });
    expect(conflict.statusCode).toBe(400);
    expect(JSON.parse(conflict.body).error).toMatch(/different catalog identity/i);
    expect(store.get(`FOOD#${id}`)?.name).toBe('Oats');

    const sameIdentity = await post({ ...food(id, 'Oats'), updatedAt: later });
    expect(sameIdentity.statusCode).toBe(200);
    expect(store.get(`FOOD#${id}`)?.updatedAt).toBe(later);
  });
});
