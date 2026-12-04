import type { NutrientKey, Profile } from './types.js';

export type NutrientClass = 'target' | 'limit' | 'monitor';

const target: NutrientKey[] = [
  'calories', 'protein', 'totalFat', 'totalCarbs', 'fiber', 'omega3',
  'vitaminA', 'vitaminC', 'vitaminD', 'vitaminE', 'vitaminK', 'thiamin',
  'riboflavin', 'niacin', 'pantothenicAcid', 'vitaminB6', 'biotin', 'folate',
  'vitaminB12', 'choline', 'calcium', 'iron', 'phosphorus', 'iodine',
  'magnesium', 'zinc', 'selenium', 'copper', 'manganese', 'chromium',
  'molybdenum', 'potassium', 'chloride'
];
const limit: NutrientKey[] = ['saturatedFat', 'transFat', 'addedSugars', 'sodium'];
const monitor: NutrientKey[] = ['monounsaturatedFat', 'polyunsaturatedFat', 'cholesterol', 'totalSugars', 'sugarAlcohol', 'caffeine'];

export const nutrientClass: Record<NutrientKey, NutrientClass | undefined> = Object.fromEntries([
  ...target.map((key) => [key, 'target']), ...limit.map((key) => [key, 'limit']), ...monitor.map((key) => [key, 'monitor'])
]) as Record<NutrientKey, NutrientClass | undefined>;

export function effectiveClass(profile: Pick<Profile, 'tracking'> | undefined, key: NutrientKey): NutrientClass | undefined {
  return profile?.tracking?.[key] ?? nutrientClass[key];
}

export const nutrientGroups = [
  { label: 'Calories and macros', keys: ['calories', 'protein', 'totalFat', 'saturatedFat', 'transFat', 'polyunsaturatedFat', 'monounsaturatedFat', 'cholesterol', 'totalCarbs', 'fiber', 'totalSugars', 'addedSugars', 'sugarAlcohol', 'sodium'] },
  { label: 'Essential fatty acids', keys: ['omega3'] },
  { label: 'Vitamins', keys: ['vitaminA', 'vitaminC', 'vitaminD', 'vitaminE', 'vitaminK', 'thiamin', 'riboflavin', 'niacin', 'pantothenicAcid', 'vitaminB6', 'biotin', 'folate', 'vitaminB12', 'choline'] },
  { label: 'Minerals', keys: ['calcium', 'iron', 'phosphorus', 'iodine', 'magnesium', 'zinc', 'selenium', 'copper', 'manganese', 'chromium', 'molybdenum', 'potassium', 'chloride'] },
  { label: 'Other', keys: ['caffeine', 'alcohol'] }
] as const satisfies readonly { label: string; keys: readonly NutrientKey[] }[];
