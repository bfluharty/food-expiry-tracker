import { NUTRIENT_KEYS } from './nutrients.js';
import type { NutritionData } from './types.js';

const MAX_SERIALIZED_SIZE = 4 * 1024;

export function nutritionValidationError(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return 'Nutrition must be an object.';
  const nutrition = value as Record<string, unknown>;
  if (nutrition.v !== 1) return 'Nutrition version must be 1.';
  if (nutrition.source !== 'usda' && nutrition.source !== 'off' && nutrition.source !== 'manual') {
    return 'Nutrition source must be usda, off, or manual.';
  }
  if (typeof nutrition.fetchedAt !== 'string' || !Number.isFinite(Date.parse(nutrition.fetchedAt))) {
    return 'Nutrition fetchedAt must be a valid timestamp.';
  }
  if (nutrition.sourceId !== undefined && (typeof nutrition.sourceId !== 'string' || nutrition.sourceId.length > 120)) {
    return 'Nutrition sourceId must be a string of at most 120 characters.';
  }
  if (nutrition.dataType !== undefined
    && nutrition.dataType !== 'Foundation'
    && nutrition.dataType !== 'SR Legacy'
    && nutrition.dataType !== 'Branded') {
    return 'Nutrition dataType must be Foundation, SR Legacy, or Branded.';
  }
  if (typeof nutrition.serving !== 'object' || nutrition.serving === null) return 'Nutrition serving must be an object.';
  const serving = nutrition.serving as Record<string, unknown>;
  if (typeof serving.amount !== 'number' || !Number.isFinite(serving.amount) || serving.amount <= 0) {
    return 'Nutrition serving amount must be a positive finite number.';
  }
  if (serving.unit !== 'g' && serving.unit !== 'ml' && serving.unit !== 'other') {
    return 'Nutrition serving unit must be g, ml, or other.';
  }
  if (serving.gramWeight !== undefined
    && (typeof serving.gramWeight !== 'number' || !Number.isFinite(serving.gramWeight) || serving.gramWeight <= 0)) {
    return 'Nutrition serving gramWeight must be positive.';
  }
  if (serving.text !== undefined && (typeof serving.text !== 'string' || serving.text.length > 120)) {
    return 'Nutrition serving text must be a string of at most 120 characters.';
  }
  if (nutrition.servingsPerContainer !== undefined
    && (typeof nutrition.servingsPerContainer !== 'number'
      || !Number.isFinite(nutrition.servingsPerContainer)
      || nutrition.servingsPerContainer <= 0
      || nutrition.servingsPerContainer > 100_000)) {
    return 'Nutrition servingsPerContainer must be greater than 0 and at most 100000.';
  }
  if (nutrition.servingsBasis !== undefined
    && nutrition.servingsBasis !== 'label'
    && nutrition.servingsBasis !== 'computed'
    && nutrition.servingsBasis !== 'user') {
    return 'Nutrition servingsBasis is invalid.';
  }
  if (nutrition.netWeight !== undefined) {
    if (typeof nutrition.netWeight !== 'object' || nutrition.netWeight === null) return 'Nutrition netWeight must be an object.';
    const netWeight = nutrition.netWeight as Record<string, unknown>;
    if (typeof netWeight.amount !== 'number' || !Number.isFinite(netWeight.amount) || netWeight.amount <= 0
      || (netWeight.unit !== 'g' && netWeight.unit !== 'ml')) {
      return 'Nutrition netWeight is invalid.';
    }
  }
  if (typeof nutrition.perServing !== 'object' || nutrition.perServing === null || Array.isArray(nutrition.perServing)) {
    return 'Nutrition perServing must be an object.';
  }
  for (const [key, number] of Object.entries(nutrition.perServing)) {
    if (!NUTRIENT_KEYS.includes(key as (typeof NUTRIENT_KEYS)[number])) return `Unknown nutrient key: ${key}.`;
    if (typeof number !== 'number' || !Number.isFinite(number) || number < 0) {
      return `Nutrition value for ${key} must be finite and non-negative.`;
    }
  }
  if (nutrition.edited !== undefined) {
    if (!Array.isArray(nutrition.edited)) return 'Nutrition edited must be an array.';
    if (nutrition.edited.some((key) => typeof key !== 'string'
      || !NUTRIENT_KEYS.includes(key as (typeof NUTRIENT_KEYS)[number]))) {
      return 'Nutrition edited contains an unknown nutrient key.';
    }
  }
  try {
    if (JSON.stringify(nutrition).length > MAX_SERIALIZED_SIZE) return 'Nutrition data exceeds 4 KB.';
  } catch {
    return 'Nutrition data must be serializable.';
  }
  return undefined;
}

export function isNutritionData(value: unknown): value is NutritionData {
  return nutritionValidationError(value) === undefined;
}
