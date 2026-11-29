import { describe, expect, it } from 'vitest';
import { isSyncRequest, syncRequestError, type FoodItem } from '@food-expiry/core';
import { validateRequest } from '../services/aws/src/sync/handler.js';

const validItem: FoodItem = {
  id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c1',
  name: 'Milk',
  category: 'Meal',
  expirationDate: '2026-11-10',
  calories: 120,
  quantity: 1,
  createdAt: '2026-11-01T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z'
};

describe('sync request validation', () => {
  it('accepts a valid request with or without a cursor', () => {
    expect(isSyncRequest({ changes: [validItem] })).toBe(true);
    expect(isSyncRequest({ cursor: '2026-11-02T10:00:00.000Z', changes: [validItem] })).toBe(true);
  });

  it('identifies an invalid cursor', () => {
    expect(syncRequestError({ cursor: 'invalid', changes: [] })).toBe('Cursor must be a valid timestamp.');
  });

  it('identifies a malformed pending change', () => {
    expect(syncRequestError({ changes: [{ ...validItem, id: 'not-a-uuid' }] }))
      .toBe('Change 1 must have a valid UUID.');
  });

  it('identifies an oversized batch', () => {
    expect(syncRequestError({ changes: Array.from({ length: 101 }, () => validItem) }))
      .toBe('Changes cannot contain more than 100 items.');
  });

  it('identifies an invalid item field', () => {
    expect(syncRequestError({ changes: [{ ...validItem, name: 'x'.repeat(121) }] }))
      .toBe('Change 1 must have a non-empty name of at most 120 characters.');
  });

  it('includes the rejected category in the validation error', () => {
    expect(syncRequestError({ changes: [{ ...validItem, category: 'Dairy' }] }))
      .toBe('Change 1 must have a valid category (received "Dairy").');
  });

  it('preserves barcode and nutrition fields in the server sync mapper', () => {
    const nutrition = {
      v: 1 as const,
      source: 'manual' as const,
      fetchedAt: '2026-11-27T12:00:00.000Z',
      serving: { amount: 30, unit: 'g' as const },
      servingsPerContainer: 2,
      perServing: { calories: 200, protein: 5 }
    };
    const result = validateRequest({
      changes: [{
        ...validItem,
        barcode: '0036000291452',
        nutrition,
        nutritionPending: false
      }]
    });
    expect(result.changes[0]).toMatchObject({
      barcode: '0036000291452',
      nutrition,
      nutritionPending: false
    });
  });
});
