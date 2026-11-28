import { describe, expect, it } from 'vitest';
import { averages, catalogFoodFromItem, catalogFoodShouldUpsert, dataCoverage, dayTotals, foodIdFor, scaleEntryTotals, status } from '../packages/core/src/index.js';
import type { FoodItem, LogEntry, Profile } from '../packages/core/src/types.js';

const profile: Profile = { id: crypto.randomUUID(), name: 'Alex', targets: { calories: 2000, sodium: 2300 }, monitored: ['caffeine'], createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const entry: LogEntry = { id: crypto.randomUUID(), profileId: profile.id, date: '2026-01-01', foodId: crypto.randomUUID(), foodName: 'Food', servings: 1, totals: { calories: 100, sodium: 100 }, loggedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };

describe('nutrition tracking core', () => {
  it('uses exact target and limit boundaries', () => {
    expect(status(profile, 'calories', 1999)).toBe('in_progress');
    expect(status(profile, 'calories', 2000)).toBe('met');
    expect(status(profile, 'calories', 2200)).toBe('met');
    expect(status(profile, 'calories', 2201)).toBe('over');
    expect(status(profile, 'sodium', 1840)).toBe('ok');
    expect(status(profile, 'sodium', 1841)).toBe('near');
    expect(status(profile, 'sodium', 2301)).toBe('over');
  });

  it('keeps unknown values distinct from zeros', () => {
    expect(dayTotals([entry])).toEqual({ calories: 100, sodium: 100 });
    expect(dataCoverage([entry, { ...entry, id: crypto.randomUUID(), totals: { calories: 0 } }], 'sodium')).toEqual({ reported: 1, total: 2 });
  });

  it('detects meaningful catalog changes and ignores timestamp-only changes', () => {
    const food = catalogFoodFromItem({
      id: crypto.randomUUID(),
      name: 'Oats',
      category: 'Grain',
      expirationDate: '2026-01-01',
      calories: 100,
      quantity: 1,
      createdAt: '',
      updatedAt: '',
      nutrition: { v: 1, source: 'manual', fetchedAt: '', serving: { amount: 1, unit: 'g' }, perServing: { calories: 100 } }
    })!;
    expect(catalogFoodShouldUpsert(food, { ...food, updatedAt: '2026-01-02T00:00:00.000Z' })).toBe(false);
    expect(catalogFoodShouldUpsert(food, { ...food, name: 'Rolled oats' })).toBe(true);
  });

  it('creates stable catalog identity and excludes medicine', () => {
    const item: FoodItem = { id: crypto.randomUUID(), name: ' Oats ', category: 'Grain', expirationDate: '2026-01-01', calories: 1, quantity: 1, createdAt: '', updatedAt: '', nutrition: { v: 1, source: 'manual', fetchedAt: '', serving: { amount: 1, unit: 'g' }, perServing: { calories: 1 } } };
    expect(foodIdFor(item)).toBe(foodIdFor({ ...item, name: 'oats' }));
    expect(catalogFoodFromItem(item)).toBeDefined();
    expect(catalogFoodFromItem({ ...item, category: 'Medicine' })).toBeUndefined();
  });

  it('scales existing entry totals without inventing missing nutrients', () => {
    const scaled = scaleEntryTotals({ ...entry, servings: 2, totals: { calories: 200, protein: 10 } }, 5);
    expect(scaled).toEqual({ calories: 500, protein: 25 });
  });

  it('averages only days that contain entries', () => {
    const result = averages([[entry], [], [{ ...entry, totals: { calories: 300 } }]]);
    expect(result).toEqual({ totals: { calories: 200, sodium: 50 }, included: 2, total: 3 });
  });
});
