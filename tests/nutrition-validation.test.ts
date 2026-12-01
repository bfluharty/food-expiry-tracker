import { describe, expect, it } from 'vitest';
import { isNutritionData, nutritionValidationError, syncRequestError } from '@food-expiry/core';

const nutrition = {
  v: 1,
  source: 'manual',
  fetchedAt: '2026-11-27T12:00:00.000Z',
  serving: { amount: 30, unit: 'g' },
  servingsPerContainer: 2,
  perServing: { calories: 200, protein: 5 }
};

describe('nutrition validation', () => {
  it('accepts a compact nutrition object', () => {
    expect(isNutritionData(nutrition)).toBe(true);
  });

  it('rejects unknown nutrients and invalid numbers', () => {
    expect(nutritionValidationError({ ...nutrition, perServing: { mystery: 1 } }))
      .toContain('Unknown nutrient key');
    expect(nutritionValidationError({ ...nutrition, perServing: { protein: -1 } }))
      .toContain('finite and non-negative');
  });

  it('rejects oversized nutrition and invalid servings', () => {
    expect(nutritionValidationError({ ...nutrition, servingsPerContainer: 100_001 }))
      .toContain('at most 100000');
    expect(nutritionValidationError({ ...nutrition, servingsPerContainer: 1135 })).toBeUndefined();
    expect(nutritionValidationError({
      ...nutrition,
      perServing: Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`key${index}`, index]))
    })).toContain('Unknown nutrient key');
  });

  it('accepts the new fields in a sync request', () => {
    const item = {
      id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c1',
      name: 'Crackers',
      category: 'Snack',
      expirationDate: '2026-12-01',
      calories: 400,
      quantity: 2,
      createdAt: '2026-11-27T12:00:00.000Z',
      updatedAt: '2026-11-27T12:00:00.000Z',
      barcode: '0036000291452',
      nutrition,
      nutritionPending: false
    };
    expect(syncRequestError({ changes: [item] })).toBeUndefined();
  });

  it('rejects a non-canonical barcode in sync', () => {
    const item = {
      id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c1',
      name: 'Crackers',
      category: 'Snack',
      expirationDate: '2026-12-01',
      calories: 400,
      quantity: 2,
      createdAt: '2026-11-27T12:00:00.000Z',
      updatedAt: '2026-11-27T12:00:00.000Z',
      barcode: '036000291452'
    };
    expect(syncRequestError({ changes: [item] })).toContain('canonical barcode');
  });
});
