import type { NutrientKey } from './types.js';

export interface NutrientEntry {
  key: NutrientKey;
  label: string;
  group: 'macro' | 'vitamin' | 'mineral' | 'other';
  unit: 'kcal' | 'g' | 'mg' | 'ug';
  dailyValue?: number;
  /** USDA FoodData Central nutrient numbers, or exact nutrient names as a fallback. First match wins. */
  usda: ReadonlyArray<number | string>;
  off: string[];
}

export const NUTRIENT_REGISTRY: readonly NutrientEntry[] = [
  { key: 'calories', label: 'Calories', group: 'macro', unit: 'kcal', usda: [208], off: ['energy-kcal'] },
  { key: 'protein', label: 'Protein', group: 'macro', unit: 'g', dailyValue: 50, usda: [203, 'Protein'], off: ['proteins'] },
  { key: 'totalFat', label: 'Total fat', group: 'macro', unit: 'g', dailyValue: 78, usda: [204, 'Total lipid (fat)'], off: ['fat'] },
  { key: 'saturatedFat', label: 'Saturated fat', group: 'macro', unit: 'g', dailyValue: 20, usda: [606], off: ['saturated-fat'] },
  { key: 'transFat', label: 'Trans fat', group: 'macro', unit: 'g', usda: [605], off: ['trans-fat'] },
  { key: 'polyunsaturatedFat', label: 'Polyunsaturated fat', group: 'macro', unit: 'g', usda: [646], off: ['polyunsaturated-fat'] },
  { key: 'monounsaturatedFat', label: 'Monounsaturated fat', group: 'macro', unit: 'g', usda: [645], off: ['monounsaturated-fat'] },
  { key: 'cholesterol', label: 'Cholesterol', group: 'macro', unit: 'mg', dailyValue: 300, usda: [601], off: ['cholesterol'] },
  { key: 'totalCarbs', label: 'Total carbohydrate', group: 'macro', unit: 'g', dailyValue: 275, usda: [205, 'Carbohydrate, by difference'], off: ['carbohydrates'] },
  { key: 'fiber', label: 'Dietary fiber', group: 'macro', unit: 'g', dailyValue: 28, usda: [291, 293], off: ['fiber'] },
  { key: 'totalSugars', label: 'Total sugars', group: 'macro', unit: 'g', usda: [269, 269.3], off: ['sugars'] },
  { key: 'addedSugars', label: 'Added sugars', group: 'macro', unit: 'g', dailyValue: 50, usda: [1235], off: ['added-sugars'] },
  { key: 'sugarAlcohol', label: 'Sugar alcohol', group: 'macro', unit: 'g', usda: [1079], off: ['sugar-alcohol'] },
  { key: 'sodium', label: 'Sodium', group: 'macro', unit: 'mg', dailyValue: 2300, usda: [307, 'Sodium, Na'], off: ['sodium'] },
  { key: 'vitaminA', label: 'Vitamin A', group: 'vitamin', unit: 'ug', dailyValue: 900, usda: [320], off: ['vitamin-a'] },
  { key: 'vitaminC', label: 'Vitamin C', group: 'vitamin', unit: 'mg', dailyValue: 90, usda: [401], off: ['vitamin-c'] },
  { key: 'vitaminD', label: 'Vitamin D', group: 'vitamin', unit: 'ug', dailyValue: 20, usda: [328, 324], off: ['vitamin-d'] },
  { key: 'vitaminE', label: 'Vitamin E', group: 'vitamin', unit: 'mg', dailyValue: 13, usda: [323], off: ['vitamin-e'] },
  { key: 'vitaminK', label: 'Vitamin K', group: 'vitamin', unit: 'ug', dailyValue: 120, usda: [430], off: ['vitamin-k'] },
  { key: 'thiamin', label: 'Thiamin', group: 'vitamin', unit: 'mg', dailyValue: 1.2, usda: [404], off: ['thiamin'] },
  { key: 'riboflavin', label: 'Riboflavin', group: 'vitamin', unit: 'mg', dailyValue: 1.3, usda: [405], off: ['riboflavin'] },
  { key: 'niacin', label: 'Niacin', group: 'vitamin', unit: 'mg', dailyValue: 16, usda: [406], off: ['niacin'] },
  { key: 'pantothenicAcid', label: 'Pantothenic acid', group: 'vitamin', unit: 'mg', dailyValue: 5, usda: [410], off: ['pantothenic-acid'] },
  { key: 'vitaminB6', label: 'Vitamin B6', group: 'vitamin', unit: 'mg', dailyValue: 1.7, usda: [415], off: ['vitamin-b6'] },
  { key: 'biotin', label: 'Biotin', group: 'vitamin', unit: 'ug', dailyValue: 30, usda: [416], off: ['biotin'] },
  { key: 'folate', label: 'Folate', group: 'vitamin', unit: 'ug', dailyValue: 400, usda: [432, 417], off: ['folate'] },
  { key: 'vitaminB12', label: 'Vitamin B12', group: 'vitamin', unit: 'ug', dailyValue: 2.4, usda: [418], off: ['vitamin-b12'] },
  { key: 'choline', label: 'Choline', group: 'vitamin', unit: 'mg', dailyValue: 550, usda: [421], off: ['choline'] },
  { key: 'calcium', label: 'Calcium', group: 'mineral', unit: 'mg', dailyValue: 1300, usda: [301, 'Calcium, Ca'], off: ['calcium'] },
  { key: 'iron', label: 'Iron', group: 'mineral', unit: 'mg', dailyValue: 18, usda: [303, 'Iron, Fe'], off: ['iron'] },
  { key: 'phosphorus', label: 'Phosphorus', group: 'mineral', unit: 'mg', dailyValue: 1250, usda: [305], off: ['phosphorus'] },
  { key: 'iodine', label: 'Iodine', group: 'mineral', unit: 'ug', dailyValue: 150, usda: [394], off: ['iodine'] },
  { key: 'magnesium', label: 'Magnesium', group: 'mineral', unit: 'mg', dailyValue: 420, usda: [304], off: ['magnesium'] },
  { key: 'zinc', label: 'Zinc', group: 'mineral', unit: 'mg', dailyValue: 11, usda: [309], off: ['zinc'] },
  { key: 'selenium', label: 'Selenium', group: 'mineral', unit: 'ug', dailyValue: 55, usda: [317], off: ['selenium'] },
  { key: 'copper', label: 'Copper', group: 'mineral', unit: 'mg', dailyValue: 0.9, usda: [312], off: ['copper'] },
  { key: 'manganese', label: 'Manganese', group: 'mineral', unit: 'mg', dailyValue: 2.3, usda: [315], off: ['manganese'] },
  { key: 'chromium', label: 'Chromium', group: 'mineral', unit: 'ug', dailyValue: 35, usda: [313], off: ['chromium'] },
  { key: 'molybdenum', label: 'Molybdenum', group: 'mineral', unit: 'ug', dailyValue: 45, usda: [1008], off: ['molybdenum'] },
  { key: 'potassium', label: 'Potassium', group: 'mineral', unit: 'mg', dailyValue: 4700, usda: [306, 'Potassium, K'], off: ['potassium'] },
  { key: 'chloride', label: 'Chloride', group: 'mineral', unit: 'mg', dailyValue: 2300, usda: [308], off: ['chloride'] },
  { key: 'caffeine', label: 'Caffeine', group: 'other', unit: 'mg', usda: [262], off: ['caffeine'] },
  { key: 'alcohol', label: 'Alcohol', group: 'other', unit: 'g', usda: [1018], off: ['alcohol'] },
  { key: 'omega3', label: 'Omega-3 fatty acids', group: 'other', unit: 'g', usda: [629, 851], off: ['omega-3-fat'] }
];

export const NUTRIENT_KEYS = NUTRIENT_REGISTRY.map((entry) => entry.key);
