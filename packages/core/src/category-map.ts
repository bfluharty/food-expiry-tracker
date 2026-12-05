import type { FoodCategory } from './types.js';

export const CATEGORY_RULES: ReadonlyArray<{ category: FoodCategory; keywords: readonly string[] }> = [
  { category: 'Drink', keywords: ['drink', 'beverage', 'juice', 'water', 'soda', 'coffee'] },
  { category: 'Vitamin', keywords: ['vitamin', 'supplement', 'multivitamin'] },
  { category: 'Nuts/Seeds', keywords: ['nut', 'seed', 'peanut butter'] },
  { category: 'Snack', keywords: ['chip', 'cracker', 'cookie', 'candy', 'bar', 'popcorn', 'pretzel'] },
  { category: 'Meal', keywords: ['soup', 'entree', 'frozen meal', 'pizza', 'prepared'] },
  { category: 'Meat/Beans', keywords: ['meat', 'poultry', 'fish', 'seafood', 'egg', 'bean', 'legume', 'tofu'] },
  { category: 'Grain', keywords: ['bread', 'cereal', 'rice', 'pasta', 'flour', 'tortilla', 'oat'] },
  { category: 'Fruit', keywords: ['fruit'] },
  { category: 'Veggie', keywords: ['vegetable', 'tomato', 'potato'] }
];

export function mapCategory(categoryText: string | undefined): FoodCategory {
  const text = (categoryText ?? '').trim().toLowerCase();
  if (!text) return 'Misc';
  return CATEGORY_RULES.find((rule) => rule.keywords.some((keyword) => text.includes(keyword)))?.category ?? 'Misc';
}

const USDA_CATEGORY_RULES: ReadonlyArray<{ category: FoodCategory; keywords: readonly string[] }> = [
  { category: 'Drink', keywords: ['beverage'] },
  { category: 'Fruit', keywords: ['fruit'] },
  { category: 'Veggie', keywords: ['vegetable'] },
  { category: 'Meat/Beans', keywords: ['meat', 'poultry', 'game', 'finfish', 'shellfish', 'pork', 'lamb', 'veal', 'sausage', 'luncheon', 'dairy', 'egg', 'legume'] },
  { category: 'Nuts/Seeds', keywords: ['nut', 'seed'] },
  { category: 'Grain', keywords: ['cereal', 'grain', 'pasta', 'baked', 'breakfast'] },
  { category: 'Snack', keywords: ['snack', 'sweet', 'candy', 'dessert'] },
  { category: 'Meal', keywords: ['soup', 'sauce', 'gravy', 'meal', 'entree', 'restaurant', 'fast food', 'prepared'] }
];

/** Maps a USDA FoodData Central food category onto the app categories. Never returns Medicine. */
export function mapUsdaCategory(categoryText: string | undefined): FoodCategory {
  const text = (categoryText ?? '').trim().toLowerCase();
  if (!text) return 'Misc';
  const usda = USDA_CATEGORY_RULES.find((rule) => rule.keywords.some((keyword) => text.includes(keyword)));
  return usda?.category ?? mapCategory(text);
}
