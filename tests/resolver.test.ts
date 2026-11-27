import { describe, expect, it, vi } from 'vitest';
import { resolveBarcode } from '../apps/web/src/resolver.js';
import type { IndexedDbItemRepository } from '../apps/web/src/repository.js';
import type { FoodItem, NutritionData, ProductCacheRecord } from '@food-expiry/core';

const nutrition: NutritionData = {
  v: 1,
  source: 'manual',
  fetchedAt: '2026-11-27T12:00:00.000Z',
  serving: { amount: 30, unit: 'g' },
  servingsPerContainer: 2,
  perServing: { calories: 200, protein: 5 }
};

const item: FoodItem = {
  id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c1',
  name: 'Crackers',
  category: 'Snack',
  expirationDate: '2026-12-01',
  calories: 400,
  quantity: 2,
  createdAt: '2026-11-27T12:00:00.000Z',
  updatedAt: '2026-11-27T12:00:00.000Z',
  barcode: '0036000291452',
  nutrition
};

function repository(overrides: Partial<IndexedDbItemRepository>): IndexedDbItemRepository {
  return {
    findLatestByBarcode: vi.fn(),
    getProduct: vi.fn(),
    cacheProduct: vi.fn(),
    ...overrides
  } as unknown as IndexedDbItemRepository;
}

describe('barcode resolver', () => {
  it('prefers the latest existing item with nutrition', async () => {
    const repo = repository({
      findLatestByBarcode: vi.fn().mockResolvedValue(item)
    });
    const result = await resolveBarcode('036000291452', repo, null, null);
    expect(result.status).toBe('found');
    expect(result.name).toBe('Crackers');
    expect(result.nutrition).toBe(nutrition);
  });

  it('uses the local products cache without a network call', async () => {
    const product: ProductCacheRecord = {
      barcode: '0036000291452',
      name: 'Cached Crackers',
      categoryHint: 'Snack',
      nutrition,
      cachedAt: '2026-11-27T12:00:00.000Z',
      lastUsedAt: '2026-11-27T12:00:00.000Z'
    };
    const repo = repository({
      findLatestByBarcode: vi.fn().mockResolvedValue(undefined),
      getProduct: vi.fn().mockResolvedValue(product)
    });
    const fetchImpl = vi.fn();
    const result = await resolveBarcode('036000291452', repo, 'https://lookup.example', 'secret', fetchImpl as typeof fetch);
    expect(result.status).toBe('found');
    expect(result.name).toBe('Cached Crackers');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('caches a found lookup response', async () => {
    const repo = repository({
      findLatestByBarcode: vi.fn().mockResolvedValue(undefined),
      getProduct: vi.fn().mockResolvedValue(undefined),
      cacheProduct: vi.fn().mockResolvedValue(undefined)
    });
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      status: 'found',
      barcode: '0036000291452',
      candidate: { name: 'Remote Crackers', categoryHint: 'Snack', nutrition }
    }), { status: 200 }));
    const originalNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { onLine: true }
    });
    try {
      const result = await resolveBarcode('036000291452', repo, 'https://lookup.example', 'secret', fetchImpl as typeof fetch);
      expect(result.status).toBe('found');
      expect(result.name).toBe('Remote Crackers');
      expect(repo.cacheProduct).toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: originalNavigator
      });
    }
  });

  it('returns an error without endpoint configuration', async () => {
    const repo = repository({
      findLatestByBarcode: vi.fn().mockResolvedValue(undefined),
      getProduct: vi.fn().mockResolvedValue(undefined)
    });
    const result = await resolveBarcode('036000291452', repo, null, null);
    expect(result.status).toBe('error');
  });
});
