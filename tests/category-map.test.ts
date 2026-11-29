import { describe, expect, it } from 'vitest';
import { mapCategory } from '@food-expiry/core';

describe('source category mapping', () => {
  it.each([
    ['roasted peanuts', 'Nuts/Seeds'],
    ['potato chips', 'Snack'],
    ['frozen pizza', 'Meal'],
    ['seafood', 'Meat/Beans'],
    ['whole grain bread', 'Grain'],
    ['fresh fruit', 'Fruit'],
    ['fresh vegetables', 'Veggie'],
    ['orange juice', 'Drink'],
    ['daily multivitamin', 'Vitamin']
  ])('maps %s to %s', (text, category) => {
    expect(mapCategory(text)).toBe(category);
  });

  it('defaults to Misc and never maps Medicine', () => {
    expect(mapCategory('unrecognized branded food')).toBe('Misc');
    expect(mapCategory('medicine and pain relief')).not.toBe('Medicine');
  });
});
