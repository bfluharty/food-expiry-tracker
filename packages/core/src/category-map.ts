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
