import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  findUsdaCatalogDuplicate,
  mapUsdaCategory,
  normalizeUsdaGenericFood,
  nutritionValidationError,
  scaleUsdaPer100g,
  usdaFoodPortions
} from '@food-expiry/core';
import type { CatalogFood } from '@food-expiry/core';

const fixture = (name: string) => JSON.parse(
  readFileSync(join(process.cwd(), 'tests', 'fixtures', 'usda', name), 'utf8')
);

const foundationPotato = fixture('foundation-potato.json');
const foundationBanana = fixture('foundation-banana.json');
const srBanana = fixture('sr-legacy-banana-dehydrated.json');
const srChicken = fixture('sr-legacy-chicken-roasted.json');
const noPortions = fixture('sr-legacy-no-portions.json');

describe('normalizeUsdaGenericFood', () => {
  it('normalizes a Foundation food with Atwater-only energy', () => {
    const food = normalizeUsdaGenericFood(foundationPotato);
    expect(food).toBeDefined();
    expect(food!.fdcId).toBe(2346403);
    expect(food!.dataType).toBe('Foundation');
    expect(food!.name).toBe('Potatoes, gold, without skin, raw');
    expect(food!.categoryHint).toBe('Veggie');
    // Energy appears only under the Atwater entries (957/958 kcal).
    expect(food!.per100g.calories).toBeCloseTo(73.474, 2);
    expect(food!.per100g.protein).toBeCloseTo(1.813, 2);
    expect(food!.per100g.totalFat).toBeCloseTo(0.264, 2);
    // Foundation fiber comes from nutrient 293 when 291 is absent.
    expect(food!.per100g.fiber).toBeCloseTo(13.83, 2);
    // Foundation total sugars come from 269.3.
    expect(food!.per100g.totalSugars).toBeCloseTo(0.645, 2);
    expect(food!.per100g.sodium).toBeCloseTo(2.238, 2);
    // Selenium is reported as 0 by the source and stays 0.
    expect(food!.per100g.selenium).toBe(0);
    // The only portion is a RACC placeholder, so no household portions remain.
    expect(food!.portions).toEqual([]);
  });

  it('prefers nutrient 291 over 293 for fiber when both exist', () => {
    const food = normalizeUsdaGenericFood(foundationBanana);
    expect(food).toBeDefined();
    expect(food!.dataType).toBe('Foundation');
    expect(food!.per100g.calories).toBe(97);
    expect(food!.per100g.fiber).toBeCloseTo(1.7, 2);
    expect(food!.per100g.totalSugars).toBeCloseTo(15.8, 2);
    expect(food!.portions.map((portion) => portion.text)).toContain('1 Banana, Peeled (115 g)');
  });

  it('normalizes an SR Legacy food', () => {
    const food = normalizeUsdaGenericFood(srBanana);
    expect(food).toBeDefined();
    expect(food!.dataType).toBe('SR Legacy');
    expect(food!.categoryHint).toBe('Fruit');
    expect(food!.per100g.calories).toBe(346);
    expect(food!.per100g.fiber).toBeCloseTo(9.9, 2);
    expect(food!.per100g.totalSugars).toBeCloseTo(47.3, 2);
    // Vitamin D prefers the ug entry (328) over the IU entry (324).
    expect(food!.per100g.vitaminD).toBe(0);
  });

  it('builds portion labels from modifiers on undetermined measure units', () => {
    const food = normalizeUsdaGenericFood(srChicken);
    expect(food).toBeDefined();
    const texts = food!.portions.map((portion) => portion.text);
    expect(texts).toContain('0.5 breast, bone removed (98 g)');
    expect(texts).toContain('1 cup, chopped or diced (140 g)');
    expect(food!.categoryHint).toBe('Meat/Beans');
  });

  it('returns a food with no portions when none are usable', () => {
    const food = normalizeUsdaGenericFood(noPortions);
    expect(food).toBeDefined();
    expect(food!.portions).toEqual([]);
  });

  it('returns undefined when the food has no mappable nutrients', () => {
    expect(normalizeUsdaGenericFood({ fdcId: 1, description: 'X', dataType: 'Foundation', foodNutrients: [] })).toBeUndefined();
    expect(normalizeUsdaGenericFood({ fdcId: 1, description: 'X', dataType: 'Branded', foodNutrients: [{ nutrient: { number: '208' }, amount: 5 }] })).toBeUndefined();
    expect(normalizeUsdaGenericFood(null)).toBeUndefined();
  });

  it('matches nutrients by name when the number is unknown', () => {
    const food = normalizeUsdaGenericFood({
      fdcId: 9,
      description: 'Test food',
      dataType: 'SR Legacy',
      foodNutrients: [
        { nutrient: { number: '999', name: 'Protein', unitName: 'G' }, amount: 7 },
        { nutrient: { number: '203', name: 'Something else', unitName: 'G' }, amount: 3 }
      ]
    });
    // Number match wins over the earlier name-only entry.
    expect(food!.per100g.protein).toBe(3);
  });

  it('falls back to name matching and converts kJ energy to kcal', () => {
    const food = normalizeUsdaGenericFood({
      fdcId: 10,
      description: 'Kj food',
      dataType: 'Foundation',
      foodNutrients: [
        { nutrient: { number: '268', name: 'Energy', unitName: 'kJ' }, amount: 418.4 },
        { nutrient: { number: '9999', name: 'Total lipid (fat)', unitName: 'G' }, amount: 10 }
      ]
    });
    expect(food!.per100g.calories).toBeCloseTo(100, 2);
    expect(food!.per100g.totalFat).toBe(10);
  });

  it('converts vitamin D IU to ug and drops ambiguous IU values', () => {
    const food = normalizeUsdaGenericFood({
      fdcId: 11,
      description: 'Vitamin food',
      dataType: 'SR Legacy',
      foodNutrients: [
        { nutrient: { number: '324', name: 'Vitamin D (D2 + D3), International Units', unitName: 'IU' }, amount: 200 },
        { nutrient: { number: '310', name: 'Vitamin A, IU', unitName: 'IU' }, amount: 500 },
        { nutrient: { number: '323', name: 'Vitamin E', unitName: 'IU' }, amount: 15 }
      ]
    });
    expect(food!.per100g.vitaminD).toBe(5);
    expect(food!.per100g.vitaminA).toBeUndefined();
    expect(food!.per100g.vitaminE).toBeUndefined();
    expect(food!.warnings.some((warning) => warning.includes('ambiguous IU'))).toBe(true);
  });

  it('keeps unknown nutrients absent and stores reported zeros', () => {
    const food = normalizeUsdaGenericFood({
      fdcId: 12,
      description: 'Sparse food',
      dataType: 'Foundation',
      foodNutrients: [
        { nutrient: { number: '203', name: 'Protein', unitName: 'G' }, amount: 0 },
        { nutrient: { number: '999', name: 'Unmapped', unitName: 'G' }, amount: 4 }
      ]
    });
    expect(food!.per100g.protein).toBe(0);
    expect(food!.per100g.calories).toBeUndefined();
    expect(Object.keys(food!.per100g)).toEqual(['protein']);
  });
});

describe('usdaFoodPortions', () => {
  it('skips placeholder measures, missing weights and numeric modifiers', () => {
    const portions = usdaFoodPortions({
      foodPortions: [
        { amount: 1, gramWeight: 0, modifier: 'cup', measureUnit: { name: 'undetermined' } },
        { amount: 1, measureUnit: { name: 'cup' } },
        { amount: 2, gramWeight: 30, modifier: '42', measureUnit: { name: 'undetermined' } },
        { amount: 1, gramWeight: 240, portionDescription: 'Quantity not specified', measureUnit: { name: 'cup' } },
        { amount: 1, gramWeight: 240, portionDescription: '1 cup', measureUnit: { name: 'undetermined' } }
      ]
    });
    expect(portions).toEqual([{ text: '1 cup (240 g)', gramWeight: 240, amount: 1 }]);
  });
});

describe('scaleUsdaPer100g', () => {
  it('scales per-100 g values to the chosen portion', () => {
    const scaled = scaleUsdaPer100g({ calories: 97, protein: 1.2345 }, 118);
    expect(scaled.calories).toBeCloseTo(114.46, 2);
    expect(scaled.protein).toBeCloseTo(1.457, 3);
    expect(scaleUsdaPer100g({ calories: 97 }, 100).calories).toBe(97);
  });
});

describe('mapUsdaCategory', () => {
  it.each([
    ['Fruits and Fruit Juices', 'Fruit'],
    ['Vegetables and Vegetable Products', 'Veggie'],
    ['Legumes and Legume Products', 'Meat/Beans'],
    ['Nut and Seed Products', 'Nuts/Seeds'],
    ['Cereal Grains and Pasta', 'Grain'],
    ['Breakfast Cereals', 'Grain'],
    ['Baked Products', 'Grain'],
    ['Snacks', 'Snack'],
    ['Sweets', 'Snack'],
    ['Soups, Sauces and Gravies', 'Meal'],
    ['Meals, Entrees and Side Dishes', 'Meal'],
    ['Meat, Poultry and Game', 'Meat/Beans'],
    ['Finfish and Shellfish Products', 'Meat/Beans'],
    ['Dairy and Egg Products', 'Meat/Beans'],
    ['Beverages', 'Drink'],
    ['Fats and Oils', 'Misc'],
    ['Something Unheard Of', 'Misc'],
    [undefined, 'Misc']
  ])('maps %s to %s', (input, expected) => {
    expect(mapUsdaCategory(input)).toBe(expected);
  });

  it('never returns Medicine', () => {
    expect(mapUsdaCategory('Medicine')).not.toBe('Medicine');
  });
});

describe('nutrition dataType validation', () => {
  const base = {
    v: 1,
    source: 'usda',
    sourceId: '2346403',
    fetchedAt: '2026-12-04T00:00:00.000Z',
    serving: { amount: 100, unit: 'g', gramWeight: 100, text: '100 g' },
    perServing: { calories: 73 }
  };

  it('accepts Foundation, SR Legacy and Branded and leaves existing data valid', () => {
    for (const dataType of ['Foundation', 'SR Legacy', 'Branded']) {
      expect(nutritionValidationError({ ...base, dataType })).toBeUndefined();
    }
    expect(nutritionValidationError(base)).toBeUndefined();
    expect(nutritionValidationError({ ...base, dataType: 'Survey (FNDDS)' })).toContain('dataType');
  });
});

describe('findUsdaCatalogDuplicate', () => {
  const food = (overrides: Partial<CatalogFood>): CatalogFood => ({
    id: '90bf5a93-dda6-5a7f-9f64-b4eb014513c1',
    name: 'Banana',
    nutrition: { v: 1, source: 'usda', sourceId: '1105314', fetchedAt: '2026-01-01T00:00:00Z', serving: { amount: 100, unit: 'g' }, perServing: {} },
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  });

  it('matches on sourceId and ignores deleted or differently-sourced foods', () => {
    const match = food({});
    const deleted = food({ id: 'a', deletedAt: '2026-01-02T00:00:00Z' });
    const manual = food({ id: 'b', nutrition: { ...match.nutrition, source: 'manual', sourceId: undefined } });
    const other = food({ id: 'c', nutrition: { ...match.nutrition, sourceId: '999' } });
    expect(findUsdaCatalogDuplicate([deleted, manual, other, match], 1105314)).toBe(match);
    expect(findUsdaCatalogDuplicate([deleted, manual, other], 1105314)).toBeUndefined();
  });
});
