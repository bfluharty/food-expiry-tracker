import { describe, expect, it } from 'vitest';
import { catalogIdKeyFor, foodIdForKey, nutritionSyncRequestError } from '../packages/core/src/index.js';

const id = '550e8400-e29b-41d4-a716-446655440000';
const now = '2026-11-28T12:00:00.000Z';

describe('nutrition sync validation', () => {
  it('accepts a valid empty sync request', () => {
    expect(nutritionSyncRequestError({ cursors: {}, changes: { profiles: [], foods: [], logs: [] }, pullLogsFor: [] })).toBeUndefined();
  });
  it('rejects future logs and invalid goal keys', () => {
    expect(nutritionSyncRequestError({ cursors: {}, pullLogsFor: [id], changes: { profiles: [], foods: [], logs: [{ id, profileId: id, foodId: id, foodName: 'Food', date: '2999-01-01', servings: 1, totals: {}, loggedAt: now, updatedAt: now }] } })).toMatch(/invalid date/i);
    expect(nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { foods: [], logs: [], profiles: [{ id, name: 'Alex', targets: { notANutrient: 1 }, monitored: [], createdAt: now, updatedAt: now }] } })).toMatch(/invalid targets/i);
    expect(nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { foods: [], logs: [], profiles: [{ id, name: 'Alex', targets: {}, monitored: ['notANutrient'], createdAt: now, updatedAt: now }] } })).toMatch(/invalid monitored/i);
  });

  it('accepts known log meals and rejects unknown ones', () => {
    const log = { id, profileId: id, foodId: id, foodName: 'Food', date: '2020-01-01', servings: 1, totals: {}, loggedAt: now, updatedAt: now };
    const check = (meal: unknown) => nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [], foods: [], logs: [{ ...log, meal }] } });
    expect(check('breakfast')).toBeUndefined();
    expect(check('supplement')).toBeUndefined();
    expect(check(undefined)).toBeUndefined();
    expect(check('brunch')).toMatch(/invalid meal/i);
  });

  it('accepts per-profile tracking overrides and rejects malformed ones', () => {
    const base = { id, name: 'Alex', targets: { caffeine: 400 }, monitored: [], createdAt: now, updatedAt: now };
    const check = (tracking: unknown) => nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [{ ...base, tracking }], foods: [], logs: [] } });
    expect(check({ caffeine: 'target', sodium: 'monitor' })).toBeUndefined();
    expect(check({ caffeine: 'off' })).toMatch(/invalid tracking/i);
    expect(check({ notANutrient: 'target' })).toMatch(/invalid tracking/i);
    expect(check('target')).toMatch(/invalid tracking/i);
  });

  it('rejects profile targets outside the allowed range', () => {
    expect(nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [{ id, name: 'Alex', targets: { calories: 1_000_001 }, monitored: [], createdAt: now, updatedAt: now }], foods: [], logs: [] } })).toMatch(/invalid targets/i);
  });

  it('accepts catalog food tombstones and rejects invalid deletedAt', () => {
    const food = {
      id, name: 'Oats', category: 'Grain',
      nutrition: { v: 1, source: 'manual', fetchedAt: now, serving: { amount: 40, unit: 'g' }, perServing: { calories: 150 } },
      createdAt: now, updatedAt: now
    };
    const check = (record: unknown) => nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [], foods: [record], logs: [] } });
    expect(check(food)).toBeUndefined();
    expect(check({ ...food, deletedAt: now })).toBeUndefined();
    expect(check({ ...food, deletedAt: 'not-a-date' })).toMatch(/invalid timestamps/i);
  });

  it('verifies catalog food idKey hashes and canonical barcodes', () => {
    const idKey = catalogIdKeyFor({ name: 'Oats', category: 'Grain' })!;
    const food = {
      id: foodIdForKey(idKey), idKey, name: 'Oats', category: 'Grain',
      nutrition: { v: 1, source: 'manual', fetchedAt: now, serving: { amount: 40, unit: 'g' }, perServing: { calories: 150 } },
      createdAt: now, updatedAt: now
    };
    const check = (record: unknown) => nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [], foods: [record], logs: [] } });
    expect(check(food)).toBeUndefined();
    expect(check({ ...food, id: '550e8400-e29b-41d4-a716-446655440001' })).toMatch(/idKey/i);
    expect(check({ ...food, idKey: 'nm:rice|grain' })).toMatch(/idKey/i);
    expect(check({ ...food, barcode: '123' })).toMatch(/canonical barcode/i);
    expect(check({ ...food, barcode: '036000291452' })).toMatch(/canonical barcode/i);
    expect(check({ ...food, barcode: '0036000291452' })).toMatch(/idKey/i);
    const barcodeKey = catalogIdKeyFor({ name: 'Oats', category: 'Grain', barcode: '0036000291452' })!;
    expect(check({ ...food, id: foodIdForKey(barcodeKey), idKey: barcodeKey, barcode: '0036000291452' })).toBeUndefined();
  });

  it('accepts base metric logs and profile base settings', () => {
    const baseLog = { id, profileId: id, date: '2020-01-01', foodName: 'Water', servings: 1, totals: {}, baseMetric: 'waterOz', baseAmount: 12, loggedAt: now, updatedAt: now };
    const checkLog = (record: unknown) => nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [], foods: [], logs: [record] } });
    expect(checkLog(baseLog)).toBeUndefined();
    expect(checkLog({ ...baseLog, foodId: id })).toMatch(/exactly one/i);
    expect(checkLog({ ...baseLog, baseAmount: 0 })).toMatch(/baseAmount/i);
    expect(checkLog({ ...baseLog, baseAmount: 1001 })).toMatch(/baseAmount/i);
    expect(checkLog({ ...baseLog, baseMetric: 'creatineG', baseAmount: 101 })).toMatch(/baseAmount/i);
    expect(checkLog({ ...baseLog, totals: { calories: 1 } })).toMatch(/nutrient totals/i);
    expect(checkLog({ ...baseLog, baseMetric: 'notBase' })).toMatch(/baseMetric/i);

    const profile = { id, name: 'Alex', targets: {}, monitored: [], baseTargets: { waterOz: 80, creatineG: 5 }, baseTracking: { waterOz: 'target', creatineG: 'monitor' }, createdAt: now, updatedAt: now };
    const checkProfile = (record: unknown) => nutritionSyncRequestError({ cursors: {}, pullLogsFor: [], changes: { profiles: [record], foods: [], logs: [] } });
    expect(checkProfile(profile)).toBeUndefined();
    expect(checkProfile({ ...profile, baseTargets: { waterOz: -1 } })).toMatch(/base targets/i);
    expect(checkProfile({ ...profile, baseTracking: { waterOz: 'bad' } })).toMatch(/base tracking/i);
  });
});
