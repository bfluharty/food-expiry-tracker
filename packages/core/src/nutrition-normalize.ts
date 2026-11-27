import { NUTRIENT_REGISTRY } from './nutrients.js';
import { mapCategory } from './category-map.js';
import type { FoodCategory, NutritionData, NutrientKey } from './types.js';

export interface NutritionCandidate {
  name: string;
  categoryHint: FoodCategory;
  nutrition: NutritionData;
}

export interface NormalizeResult {
  candidate?: NutritionCandidate;
  warnings: string[];
}

function finiteNumber(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : undefined;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 ? number : undefined;
}

function gramsAmount(value: unknown, unit: unknown): number | undefined {
  const amount = finiteNumber(value);
  if (amount === undefined) return undefined;
  const normalized = String(unit ?? '').toUpperCase();
  if (normalized === 'KG') return amount * 1000;
  if (normalized === 'MG') return amount / 1000;
  if (normalized === 'UG') return amount / 1_000_000;
  return normalized === 'MLT' || normalized === 'ML' ? amount : amount;
}

export function gramsFromText(value: unknown): number | undefined {
  if (typeof value !== 'string') return undefined;
  const match = value.match(/([0-9]+(?:\.[0-9]+)?)[ \t]*(g|kg|oz|ml)\b/i);
  if (!match) return undefined;
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(amount) || amount < 0) return undefined;
  if (unit === 'kg') return amount * 1000;
  if (unit === 'oz') return amount * 28.349523125;
  return amount;
}

function titleCase(value: string): string {
  if (value !== value.toUpperCase()) return value;
  return value.toLowerCase().replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function normalizeUsdaFood(response: any, barcode: string): NormalizeResult {
  const warnings: string[] = [];
  if (!response || typeof response !== 'object') return { warnings: ['USDA returned an invalid record.'] };
  const rawName = typeof response.description === 'string' ? titleCase(response.description.trim()) : '';
  const brand = typeof response.brandOwner === 'string' ? response.brandOwner.trim() : '';
  const name = `${brand && !rawName.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ` : ''}${rawName}`.trim().slice(0, 120);
  if (!name) warnings.push('USDA record was missing a name.');

  const perServing: Partial<Record<NutrientKey, number>> = {};
  const label = response.labelNutrients;
  if (label && typeof label === 'object') {
    for (const entry of NUTRIENT_REGISTRY) {
      const aliases = usdaLabelAliases(entry.key);
      let value: number | undefined;
      for (const alias of aliases) {
        value = finiteNumber(label[alias]?.value);
        if (value !== undefined) break;
      }
      if (value !== undefined) perServing[entry.key] = convertCanonical(entry.key, entry.unit, value);
    }
  }
  if (finiteNumber(label?.calories?.value) !== undefined) {
    perServing.calories = finiteNumber(label.calories.value);
  }

  const servingSize = finiteNumber(response.servingSize);
  const servingUnit = String(response.servingSizeUnit ?? '').toUpperCase();
  const servingAmount = servingSize;
  const isGram = servingUnit === 'GRM' || servingUnit === 'G';
  const isMl = servingUnit === 'MLT' || servingUnit === 'ML';
  const servingUnitCanonical = isGram ? 'g' : isMl ? 'ml' : 'other';
  const gramWeight = isGram ? servingAmount : isMl ? undefined : undefined;
  if (!servingAmount) warnings.push('USDA record was missing serving size.');

  if (Array.isArray(response.foodNutrients)) {
    for (const nutrient of response.foodNutrients) {
      const number = finiteNumber(nutrient?.nutrientNumber);
      if (number === undefined) continue;
      const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.usda.includes(number));
      if (!entry || perServing[entry.key] !== undefined) continue;
      const amount = finiteNumber(nutrient.value ?? nutrient.amount);
      if (amount === undefined) continue;
      if (servingAmount && (isGram || isMl)) {
        perServing[entry.key] = convertCanonical(entry.key, entry.unit, amount * servingAmount / 100);
      }
    }
  }

  const netGrams = gramsFromText(response.packageWeight);
  let servingsPerContainer: number | undefined;
  let servingsBasis: 'label' | 'computed' | 'user' | undefined;
  if (netGrams && servingAmount && isGram) {
    servingsPerContainer = Math.round((netGrams / servingAmount) * 10) / 10;
    servingsBasis = 'computed';
  } else if (response.servingsPerContainer !== undefined) {
    const labeled = finiteNumber(response.servingsPerContainer);
    if (labeled) {
      servingsPerContainer = labeled;
      servingsBasis = 'label';
    }
  }

  if (!name && !Object.keys(perServing).length) return { warnings: [...warnings, 'USDA candidate is weak.'] };
  return {
    warnings,
    candidate: {
      name,
      categoryHint: mapCategory(typeof response.brandedFoodCategory === 'string' ? response.brandedFoodCategory : ''),
      nutrition: {
        v: 1,
        source: 'usda',
        sourceId: String(response.fdcId ?? ''),
        fetchedAt: new Date().toISOString(),
        serving: {
          amount: servingAmount ?? 100,
          unit: servingUnitCanonical,
          ...(gramWeight ? { gramWeight } : {}),
          ...(typeof response.householdServingFullText === 'string'
            ? { text: response.householdServingFullText.slice(0, 120) }
            : {})
        },
        ...(servingsPerContainer ? { servingsPerContainer, servingsBasis } : {}),
        ...(netGrams ? { netWeight: { amount: netGrams, unit: 'g' } } : {}),
        perServing
      }
    }
  };
}

export function normalizeOffProduct(product: any, barcode: string): NormalizeResult {
  const warnings: string[] = [];
  if (!product || typeof product !== 'object') return { warnings: ['Open Food Facts returned an invalid record.'] };
  const nutriments = product.nutriments ?? {};
  const servingQuantity = finiteNumber(product.serving_quantity);
  const hasServing = servingQuantity !== undefined && servingQuantity > 0;
  const perServing: Partial<Record<NutrientKey, number>> = {};
  let hasCalories = false;

  for (const entry of NUTRIENT_REGISTRY) {
    for (const offKey of entry.off) {
      const servingKey = `${offKey}_serving`;
      const baseKey = `${offKey}_100g`;
      let value = finiteNumber(nutriments[servingKey]);
      if (value === undefined && offKey === 'energy-kcal') value = finiteNumber(nutriments['energy-kcal_serving']);
      if (value === undefined && hasServing) {
        const hundred = finiteNumber(nutriments[baseKey]);
        if (hundred !== undefined) value = hundred * servingQuantity / 100;
      }
      if (value === undefined) continue;
      if (entry.key === 'calories') hasCalories = true;
      perServing[entry.key] = convertOff(entry.key, entry.unit, value);
    }
  }

  if (!hasCalories) {
    const servingKj = finiteNumber(nutriments['energy-kj_serving']);
    const hundredKj = hasServing ? finiteNumber(nutriments['energy-kj_100g']) : undefined;
    const kj = servingKj ?? (hundredKj === undefined ? undefined : hundredKj * (servingQuantity! / 100));
    if (kj !== undefined) perServing.calories = kj / 4.184;
  }

  if (finiteNumber(nutriments.sodium_serving) === undefined
    && finiteNumber(nutriments.sodium_100g) === undefined
    && (nutriments.salt_serving !== undefined || nutriments.salt_100g !== undefined)) {
    const servingSalt = finiteNumber(nutriments.salt_serving);
    const hundredSalt = hasServing ? finiteNumber(nutriments.salt_100g) : undefined;
    const salt = servingSalt ?? (hundredSalt === undefined ? undefined : hundredSalt * (servingQuantity! / 100));
    if (salt !== undefined) perServing.sodium = salt * 393;
  }
  if (!perServing.calories) warnings.push('Open Food Facts record was missing calories.');

  const unitText = String(product.serving_quantity_unit ?? '').toLowerCase();
  const netAmount = finiteNumber(product.product_quantity);
  const netUnit = unitText === 'ml' ? 'ml' : 'g';
  let netWeight = netAmount ? { amount: netAmount, unit: netUnit as 'g' | 'ml' } : undefined;
  if (!netWeight) {
    const parsed = gramsFromText(product.quantity);
    if (parsed) netWeight = { amount: parsed, unit: 'g' };
  }

  let servingsPerContainer: number | undefined;
  if (netWeight && hasServing) {
    servingsPerContainer = Math.round((netWeight.amount / servingQuantity) * 10) / 10;
  }
  const name = typeof product.product_name === 'string' ? product.product_name.trim().slice(0, 120) : '';
  const categoryText = Array.isArray(product.categories_tags)
    ? product.categories_tags.join(' ')
    : typeof product.categories === 'string' ? product.categories : '';
  const categoryHint = mapCategory(categoryText);
  if (!name) warnings.push('Open Food Facts record was missing a name.');

  return {
    warnings,
    candidate: {
      name,
      categoryHint,
      nutrition: {
        v: 1,
        source: 'off',
        sourceId: barcode,
        fetchedAt: new Date().toISOString(),
        serving: {
          amount: servingQuantity ?? 100,
          unit: unitText === 'ml' ? 'ml' : 'g',
          text: typeof product.serving_size === 'string' ? product.serving_size.slice(0, 120) : undefined
        },
        ...(netWeight ? { netWeight } : {}),
        ...(servingsPerContainer ? { servingsPerContainer, servingsBasis: 'computed' } : {}),
        perServing
      }
    }
  };
}

export function nutritionCompleteness(candidate: NutritionCandidate): number {
  return Object.keys(candidate.nutrition.perServing).length;
}

export function chooseNutritionCandidate(
  usda: NormalizeResult,
  off: NormalizeResult
): NutritionCandidate | undefined {
  if (!usda.candidate && !off.candidate) return undefined;
  if (!usda.candidate) return off.candidate;
  if (!off.candidate) return usda.candidate;
  const usdaScore = nutritionCompleteness(usda.candidate);
  const offScore = nutritionCompleteness(off.candidate);
  return usdaScore >= offScore ? usda.candidate : off.candidate;
}

function usdaLabelAliases(key: NutrientKey): string[] {
  const aliases: Record<string, string[]> = {
    calories: ['calories'],
    protein: ['protein'],
    totalFat: ['fat'],
    saturatedFat: ['saturatedFat'],
    transFat: ['transFat'],
    cholesterol: ['cholesterol'],
    totalCarbs: ['carbohydrates'],
    fiber: ['fiber'],
    totalSugars: ['sugars'],
    addedSugars: ['addedSugars'],
    sodium: ['sodium'],
    calcium: ['calcium'],
    iron: ['iron'],
    potassium: ['potassium']
  };
  return aliases[key] ?? [key];
}

function convertCanonical(key: NutrientKey, unit: 'kcal' | 'g' | 'mg' | 'ug', value: number): number {
  void key;
  return unit === 'kcal' ? value : unit === 'mg' ? value : unit === 'ug' ? value : value;
}

function convertOff(key: NutrientKey, unit: 'kcal' | 'g' | 'mg' | 'ug', value: number): number {
  const converted = unit === 'kcal' ? value
    : unit === 'g' ? value
    : unit === 'mg' ? value * 1000
    : unit === 'ug' ? value * 1_000_000
    : value;
  void key;
  return Math.round(converted * 1_000_000) / 1_000_000;
}
