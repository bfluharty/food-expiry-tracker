import { describe, expect, it } from 'vitest';
import { averages, baseAverages, baseDayTotals, baseStatus, baseTarget, catalogFoodFromItem, catalogFoodIdKey, catalogFoodShouldUpsert, catalogIdKeyFor, dataCoverage, dayTotals, effectiveClass, foodIdFor, foodIdForKey, formatBaseAmount, scaleEntryTotals, status } from '../packages/core/src/index.js';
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

  it('honors per-profile tracking overrides', () => {
    expect(effectiveClass(profile, 'sodium')).toBe('limit');
    const customized: Profile = { ...profile, targets: { caffeine: 400, protein: 150 }, monitored: ['sodium'], tracking: { caffeine: 'target', protein: 'monitor', sodium: 'monitor' } };
    expect(effectiveClass(customized, 'caffeine')).toBe('target');
    expect(effectiveClass(customized, 'protein')).toBe('monitor');
    expect(effectiveClass(customized, 'sodium')).toBe('monitor');
    expect(status(customized, 'caffeine', 300)).toBe('in_progress');
    expect(status(customized, 'caffeine', 400)).toBe('met');
    expect(status(customized, 'protein', 100)).toBe('neutral');
    expect(status(customized, 'sodium', 9999)).toBe('neutral');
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
    expect(foodIdFor(item)).toBe(foodIdForKey(catalogIdKeyFor(item)!));
    expect(catalogFoodFromItem(item)).toBeDefined();
    expect(catalogFoodFromItem({ ...item, category: 'Medicine' })).toBeUndefined();
  });

  it('treats missing, empty, null, and invalid barcodes as barcode-less foods', () => {
    const base = { name: 'Oats', category: 'Grain' as const };
    const expected = foodIdFor(base);
    expect(foodIdFor({ ...base, barcode: undefined })).toBe(expected);
    expect(foodIdFor({ ...base, barcode: '' })).toBe(expected);
    expect(foodIdFor({ ...base, barcode: null as unknown as string })).toBe(expected);
    expect(foodIdFor({ ...base, barcode: '123' })).toBe(expected);
    expect(foodIdFor({ name: 'Rice', category: 'Grain' })).not.toBe(expected);
  });

  it('stores a verifiable idKey and only canonical barcodes on catalog foods', () => {
    const nutrition = { v: 1 as const, source: 'manual' as const, fetchedAt: '', serving: { amount: 1, unit: 'g' as const }, perServing: { calories: 1 } };
    const item: FoodItem = { id: crypto.randomUUID(), name: 'Oats', category: 'Grain', expirationDate: '2026-01-01', calories: 1, quantity: 1, createdAt: '', updatedAt: '', nutrition };
    const manual = catalogFoodFromItem(item)!;
    expect(manual.idKey).toBe('nm:oats|grain');
    expect(foodIdForKey(manual.idKey!)).toBe(manual.id);

    const barcoded = catalogFoodFromItem({ ...item, barcode: '036000291452' })!;
    expect(barcoded.idKey).toBe('bc:0036000291452');
    expect(barcoded.barcode).toBe('0036000291452');

    const invalid = catalogFoodFromItem({ ...item, barcode: '123' })!;
    expect(invalid.idKey).toBe('nm:oats|grain');
    expect(invalid.barcode).toBeUndefined();

    const legacy = { ...manual };
    delete legacy.idKey;
    expect(catalogFoodIdKey(legacy)).toBe('nm:oats|grain');
  });

  it('scales existing entry totals without inventing missing nutrients', () => {
    const scaled = scaleEntryTotals({ ...entry, servings: 2, totals: { calories: 200, protein: 10 } }, 5);
    expect(scaled).toEqual({ calories: 500, protein: 25 });
  });

  it('averages only days that contain entries', () => {
    const result = averages([[entry], [], [{ ...entry, totals: { calories: 300 } }]]);
    expect(result).toEqual({ totals: { calories: 200, sodium: 50 }, included: 2, total: 3 });
  });

  it('totals base logs and applies base targets and modes', () => {
    const waterLog: LogEntry = {
      id: crypto.randomUUID(), profileId: profile.id, date: '2026-01-01', foodName: 'Water', servings: 1,
      totals: {}, baseMetric: 'waterOz', baseAmount: 12, loggedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    };
    expect(baseDayTotals([waterLog, { ...waterLog, id: crypto.randomUUID(), baseAmount: 8, deletedAt: '2026-01-01T01:00:00.000Z' }])).toEqual({ waterOz: 12 });
    expect(baseTarget(profile, 'waterOz')).toBe(80);
    expect(baseTarget(profile, 'creatineG')).toBe(5);
    expect(baseStatus(profile, 'waterOz', 79)).toBe('in_progress');
    expect(baseStatus(profile, 'waterOz', 80)).toBe('met');
    expect(baseStatus({ ...profile, baseTracking: { waterOz: 'limit' }, baseTargets: { waterOz: 100 } }, 'waterOz', 81)).toBe('near');
    expect(baseStatus({ ...profile, baseTracking: { waterOz: 'monitor' } }, 'waterOz', 500)).toBe('neutral');
    expect(baseStatus({ ...profile, baseTracking: { waterOz: 'off' } }, 'waterOz', 500)).toBe('untracked');
    expect(formatBaseAmount(80)).toBe('80');
    expect(formatBaseAmount(12.34)).toBe('12.34');
    expect(formatBaseAmount(0.1 + 0.2)).toBe('0.3');
  });

  it('averages base logs over days with any entries', () => {
    const waterLog: LogEntry = {
      id: crypto.randomUUID(), profileId: profile.id, date: '2026-01-01', foodName: 'Water', servings: 1,
      totals: {}, baseMetric: 'waterOz', baseAmount: 12, loggedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    };
    const creatineLog: LogEntry = {
      id: crypto.randomUUID(), profileId: profile.id, date: '2026-01-01', foodName: 'Creatine', servings: 1,
      totals: {}, baseMetric: 'creatineG', baseAmount: 5, loggedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z'
    };
    const result = baseAverages([
      [waterLog, creatineLog],
      [entry],
      [],
      [{ ...waterLog, id: crypto.randomUUID(), baseAmount: 24 }, { ...creatineLog, id: crypto.randomUUID(), baseAmount: 10 }]
    ]);
    expect(result).toEqual({ totals: { waterOz: 12, creatineG: 5 }, included: 3, total: 4 });
  });
});
