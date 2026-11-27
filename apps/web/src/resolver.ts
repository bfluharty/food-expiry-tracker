import { canonicalBarcode, totalsFor } from '@food-expiry/core';
import type { FoodItem, NutritionData, ProductCacheRecord } from '@food-expiry/core';
import type { IndexedDbItemRepository } from './repository.js';

export interface BarcodeResolution {
  status: 'found' | 'not_found' | 'error';
  barcode: string;
  name?: string;
  categoryHint?: FoodItem['category'];
  nutrition?: NutritionData;
  servingsPerContainer?: number;
  servingsBasis?: NutritionData['servingsBasis'];
  warnings: string[];
}

export async function resolveBarcode(
  input: string,
  repository: IndexedDbItemRepository,
  endpoint: string | null,
  secret: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<BarcodeResolution> {
  const barcode = canonicalBarcode(input);
  if (!barcode) return { status: 'error', barcode: input, warnings: ['Invalid barcode.'] };

  const existing = await repository.findLatestByBarcode(barcode);
  if (existing?.nutrition) {
    return resolutionFromNutrition('found', barcode, existing.name, existing.category, existing.nutrition, []);
  }

  const product = await repository.getProduct(barcode);
  if (product) {
    return resolutionFromProduct(product);
  }

  if (!navigatorOnLine() || !endpoint || !secret) {
    return { status: 'error', barcode, warnings: ['Lookup is unavailable while offline or not configured.'] };
  }
  try {
    const response = await fetchImpl(`${endpoint.replace(/\/+$/, '')}/`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': secret },
      body: JSON.stringify({ barcode })
    });
    if (!response.ok) return { status: 'error', barcode, warnings: [`Lookup failed with ${response.status}.`] };
    const body = await response.json() as {
      status: 'found' | 'not_found' | 'error';
      barcode: string;
      candidate?: {
        name: string;
        categoryHint?: FoodItem['category'];
        nutrition: NutritionData;
      };
      warnings?: string[];
    };
    if (body.status === 'found' && body.candidate) {
      const now = new Date().toISOString();
      await repository.cacheProduct({
        barcode,
        nutrition: body.candidate.nutrition,
        name: body.candidate.name,
        categoryHint: body.candidate.categoryHint,
        cachedAt: now,
        lastUsedAt: now
      });
      return resolutionFromNutrition(
        'found',
        barcode,
        body.candidate.name,
        body.candidate.categoryHint,
        body.candidate.nutrition,
        body.warnings ?? []
      );
    }
    return {
      status: body.status,
      barcode,
      warnings: body.warnings ?? []
    };
  } catch {
    return { status: 'error', barcode, warnings: ['Lookup request failed.'] };
  }
}

export async function resolvePendingNutrition(
  items: FoodItem[],
  repository: IndexedDbItemRepository,
  endpoint: string | null,
  secret: string | null,
  fetchImpl: typeof fetch = fetch
): Promise<number> {
  let resolved = 0;
  for (const item of items.filter((candidate) => candidate.nutritionPending && candidate.barcode)) {
    const resolution = await resolveBarcode(item.barcode!, repository, endpoint, secret, fetchImpl);
    if (resolution.status === 'found' && resolution.nutrition) {
      await repository.applyNutrition(item.id, resolution.nutrition, true);
      resolved += 1;
    } else if (resolution.status === 'not_found') {
      await repository.applyNutrition(item.id, undefined, true);
      resolved += 1;
    }
  }
  return resolved;
}

export function nutritionCalories(nutrition: NutritionData, servingsPerContainer: number): number | undefined {
  const item = {
    id: 'nutrition-preview',
    name: '',
    category: 'Misc' as const,
    expirationDate: '2000-01-01',
    calories: 0,
    quantity: 1,
    createdAt: '',
    updatedAt: '',
    nutrition: { ...nutrition, servingsPerContainer }
  };
  return totalsFor(item)?.calories;
}

function resolutionFromProduct(product: ProductCacheRecord): BarcodeResolution {
  return resolutionFromNutrition(
    'found',
    product.barcode,
    product.name,
    product.categoryHint,
    product.nutrition,
    []
  );
}

function resolutionFromNutrition(
  status: 'found',
  barcode: string,
  name: string,
  categoryHint: FoodItem['category'] | undefined,
  nutrition: NutritionData,
  warnings: string[]
): BarcodeResolution {
  return {
    status,
    barcode,
    name,
    ...(categoryHint ? { categoryHint } : {}),
    nutrition,
    ...(nutrition.servingsPerContainer !== undefined
      ? { servingsPerContainer: nutrition.servingsPerContainer }
      : {}),
    ...(nutrition.servingsBasis ? { servingsBasis: nutrition.servingsBasis } : {}),
    warnings
  };
}

function navigatorOnLine(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine;
}
