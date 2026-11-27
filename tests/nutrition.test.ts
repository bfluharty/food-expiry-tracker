import { describe, expect, it } from 'vitest';
import {
  coverage,
  formatNutrientValue,
  nutritionState,
  pantryTotals,
  totalsFor,
  type FoodItem,
  type NutritionData
} from '@food-expiry/core';

const nutrition = (servings?: number): NutritionData => ({
  v: 1,
  source: 'manual',
  fetchedAt: '2026-11-27T12:00:00.000Z',
  serving: { amount: 30, unit: 'g' },
  ...(servings ? { servingsPerContainer: servings } : {}),
  perServing: { calories: 200, protein: 5, totalFat: 8, vitaminC: 0 }
});

const item = (overrides: Partial<FoodItem> = {}): FoodItem => ({
  id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c1',
  name: 'Crackers',
  category: 'Snack',
  expirationDate: '2026-12-01',
  calories: 400,
  quantity: 2,
  createdAt: '2026-11-27T12:00:00.000Z',
  updatedAt: '2026-11-27T12:00:00.000Z',
  ...overrides
});

describe('nutrition math', () => {
  it('computes whole-item totals and inventory totals', () => {
    const crackers = item({ nutrition: nutrition(2) });
    expect(totalsFor(crackers)).toEqual({
      calories: 400,
      protein: 10,
      totalFat: 16,
      vitaminC: 0
    });
    expect(pantryTotals([crackers])).toMatchObject({
      covered: 1,
      eligible: 1,
      totals: { calories: 800, protein: 20, totalFat: 32, vitaminC: 0 }
    });
  });

  it('returns null totals when servings are unknown', () => {
    const incomplete = item({ nutrition: nutrition() });
    expect(totalsFor(incomplete)).toBeNull();
    expect(nutritionState(incomplete)).toBe('incomplete');
  });

  it('reports pending and ineligible states', () => {
    expect(nutritionState(item({ nutritionPending: true }))).toBe('pending');
    expect(nutritionState(item({ category: 'Medicine' }))).toBe('ineligible');
  });

  it('counts eligible items and excludes unknown nutrients and Medicine', () => {
    const result = coverage([
      item({ nutrition: nutrition(2) }),
      item({ id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c2' }),
      item({ id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c3', category: 'Medicine' })
    ]);
    expect(result).toEqual({ covered: 1, eligible: 2 });
  });

  it('uses display rounding without changing stored values', () => {
    expect(formatNutrientValue('calories', 149.6)).toBe('150');
    expect(formatNutrientValue('protein', 12.34)).toBe('12.3');
    expect(formatNutrientValue('iron', 0.125)).toBe('0.13');
  });
});
