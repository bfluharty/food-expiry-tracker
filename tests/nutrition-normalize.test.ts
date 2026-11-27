import { describe, expect, it } from 'vitest';
import { chooseNutritionCandidate, normalizeOffProduct, normalizeUsdaFood } from '@food-expiry/core';

describe('source nutrition normalizers', () => {
  it('normalizes USDA label nutrients and computed servings', () => {
    const result = normalizeUsdaFood({
      fdcId: 123,
      description: 'CHEEZ-IT ORIGINAL',
      brandOwner: 'Kellogg',
      brandedFoodCategory: 'Crackers',
      servingSize: 30,
      servingSizeUnit: 'GRM',
      householdServingFullText: '1 pouch',
      packageWeight: '12 oz/340 g',
      labelNutrients: {
        calories: { value: 150 },
        protein: { value: 3 },
        fat: { value: 7 },
        carbohydrates: { value: 20 },
        sodium: { value: 230 }
      }
    }, '0021000658534');
    expect(result.warnings).toEqual([]);
    expect(result.candidate?.name).toContain('Cheez-It Original');
    expect(result.candidate?.categoryHint).toBe('Snack');
    expect(result.candidate?.nutrition.perServing).toMatchObject({
      calories: 150,
      protein: 3,
      totalFat: 7,
      totalCarbs: 20,
      sodium: 230
    });
    expect(result.candidate?.nutrition.servingsPerContainer).toBe(11.3);
    expect(result.candidate?.nutrition.servingsBasis).toBe('computed');
  });

  it('normalizes OFF per-serving values and converts grams to canonical units', () => {
    const result = normalizeOffProduct({
      code: '0036000291452',
      product_name: 'Whole Grain Crackers',
      categories: 'Cereals and their products, Crackers',
      serving_size: '30 g',
      serving_quantity: 30,
      serving_quantity_unit: 'g',
      product_quantity: 240,
      product_quantity_unit: 'g',
      nutriments: {
        'energy-kcal_serving': 120,
        'proteins_serving': 0.004,
        'fat_serving': 0.005,
        'sodium_serving': 0.0002,
        'iron_serving': 0.001
      }
    }, '0036000291452');
    expect(result.candidate?.categoryHint).toBe('Snack');
    expect(result.candidate?.nutrition.perServing).toMatchObject({
      calories: 120,
      protein: 0.004,
      totalFat: 0.005,
      sodium: 0.2,
      iron: 1
    });
    expect(result.candidate?.nutrition.servingsPerContainer).toBe(8);
  });

  it('falls back to OFF 100g values when no serving value exists', () => {
    const result = normalizeOffProduct({
      code: '00000000',
      product_name: 'Oats',
      serving_quantity: 40,
      serving_quantity_unit: 'g',
      product_quantity: 400,
      nutriments: {
        'energy-kcal_100g': 380,
        'proteins_100g': 0.13,
        'fat_100g': 0.06
      }
    }, '00000000');
    expect(result.candidate?.nutrition.perServing).toMatchObject({
      calories: 152,
      protein: 0.052,
      totalFat: 0.024
    });
  });

  it('chooses USDA on a completeness tie', () => {
    const usda = normalizeUsdaFood({
      fdcId: 1,
      description: 'USDA product',
      servingSize: 100,
      servingSizeUnit: 'GRM',
      labelNutrients: { calories: { value: 100 }, protein: { value: 5 } }
    }, '0036000291452');
    const off = normalizeOffProduct({
      product_name: 'OFF product',
      serving_quantity: 100,
      nutriments: { 'energy-kcal_serving': 100, 'proteins_serving': 0.005 }
    }, '0036000291452');
    expect(chooseNutritionCandidate(usda, off)?.nutrition.source).toBe('usda');
  });
});
