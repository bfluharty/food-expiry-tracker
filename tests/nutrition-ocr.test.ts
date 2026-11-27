import { NUTRIENT_REGISTRY } from '@food-expiry/core';
import { describe, expect, it } from 'vitest';
import { parseNutritionLabelText } from '../apps/web/src/nutrition-ocr.js';

describe('nutrition label OCR parsing', () => {
  it('extracts every registered nutrient label', () => {
    const text = [
      'Serving size 1 bar (22 g)',
      '8 servings per container',
      ...NUTRIENT_REGISTRY.map((entry, index) => `${entry.label} ${index + 1} ${entry.unit}`)
    ].join('\n');

    const result = parseNutritionLabelText(text);
    expect(result.extracted).toHaveLength(NUTRIENT_REGISTRY.length);
    for (const [index, entry] of NUTRIENT_REGISTRY.entries()) {
      expect(result.nutrition.perServing[entry.key]).toBe(index + 1);
    }
    expect(result.nutrition.serving).toEqual({
      amount: 22,
      unit: 'g',
      text: '1 bar (22 g)'
    });
    expect(result.nutrition.servingsPerContainer).toBe(8);
  });

  it('converts displayed nutrient units and ignores daily-value percentages', () => {
    const result = parseNutritionLabelText([
      'Serving Size 1 cup (240 ml)',
      'Calories 90',
      'Total Fat 3 g 4%',
      'Total Sugars 5 g',
      'Includes 2 g Added Sugars 4%',
      'Vitamin A 900 mcg 100%',
      'Vitamin D 0.02 mg 100%',
      'Sodium 1.2 g 52%'
    ].join('\n'));

    expect(result.nutrition.perServing.calories).toBe(90);
    expect(result.nutrition.perServing.totalFat).toBe(3);
    expect(result.nutrition.perServing.totalSugars).toBe(5);
    expect(result.nutrition.perServing.addedSugars).toBe(2);
    expect(result.nutrition.perServing.vitaminA).toBe(900);
    expect(result.nutrition.perServing.vitaminD).toBe(20);
    expect(result.nutrition.perServing.sodium).toBe(1200);
    expect(result.nutrition.serving.amount).toBe(240);
    expect(result.nutrition.serving.unit).toBe('ml');
  });

  it('does not interpret a daily-value percentage as a nutrient amount', () => {
    const result = parseNutritionLabelText('Vitamin D 10%');

    expect(result.nutrition.perServing.vitaminD).toBeUndefined();
    expect(result.extracted).toEqual([]);
  });
});
