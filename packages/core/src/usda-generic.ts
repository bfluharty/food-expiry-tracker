import { NUTRIENT_REGISTRY } from './nutrients.js';
import { mapUsdaCategory } from './category-map.js';
import type { CatalogFood, FoodCategory, NutrientKey } from './types.js';

export type UsdaDataType = 'Foundation' | 'SR Legacy' | 'Branded';

export interface UsdaPortion {
  /** Serving description including gram weight, e.g. "1 medium (118 g)". */
  text: string;
  gramWeight: number;
  amount: number;
}

export interface UsdaGenericFood {
  fdcId: number;
  name: string;
  dataType: UsdaDataType;
  /** Raw USDA food category description, when present. */
  foodCategory?: string;
  categoryHint: FoodCategory;
  /** Nutrient values per 100 g in canonical registry units. */
  per100g: Partial<Record<NutrientKey, number>>;
  portions: UsdaPortion[];
  warnings: string[];
}

interface UsdaNutrientEntry {
  nutrient?: { id?: unknown; number?: unknown; name?: unknown; unitName?: unknown };
  nutrientNumber?: unknown;
  nutrientName?: unknown;
  unitName?: unknown;
  amount?: unknown;
  value?: unknown;
}

const SEARCH_DATA_TYPES = new Set<UsdaDataType>(['Foundation', 'SR Legacy']);
const PLACEHOLDER_MEASURES = new Set(['undetermined', 'quantity not specified', 'racc', 'quantity not determined']);
const ENERGY_NUMBERS = ['208', '957', '958'];
const KJ_PER_KCAL = 4.184;

function finite(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : undefined;
  return typeof number === 'number' && Number.isFinite(number) ? number : undefined;
}

function nonNegative(value: unknown): number | undefined {
  const number = finite(value);
  return number !== undefined && number >= 0 ? number : undefined;
}

function nutrientEntries(response: any): UsdaNutrientEntry[] {
  return Array.isArray(response?.foodNutrients) ? response.foodNutrients as UsdaNutrientEntry[] : [];
}

function entryNumber(entry: UsdaNutrientEntry): string | undefined {
  const raw = entry.nutrient?.number ?? entry.nutrientNumber;
  if (raw === undefined || raw === null) return undefined;
  return String(raw);
}

function entryName(entry: UsdaNutrientEntry): string | undefined {
  const raw = entry.nutrient?.name ?? entry.nutrientName;
  return typeof raw === 'string' && raw.trim() ? raw.trim().toLowerCase() : undefined;
}

function entryUnit(entry: UsdaNutrientEntry): string {
  const raw = entry.nutrient?.unitName ?? entry.unitName;
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

function entryAmount(entry: UsdaNutrientEntry): number | undefined {
  return nonNegative(entry.amount ?? entry.value);
}

function normalizeUnit(unitName: string): 'g' | 'mg' | 'ug' | 'kcal' | 'kj' | 'iu' | undefined {
  if (unitName === 'g' || unitName === 'gram' || unitName === 'grams') return 'g';
  if (unitName === 'mg' || unitName === 'milligram' || unitName === 'milligrams') return 'mg';
  if (unitName === 'ug' || unitName === 'µg' || unitName === 'mcg'
    || unitName === 'microgram' || unitName === 'micrograms') return 'ug';
  if (unitName === 'kcal' || unitName === 'calorie' || unitName === 'calories') return 'kcal';
  if (unitName === 'kj' || unitName === 'kilojoule' || unitName === 'kilojoules') return 'kj';
  if (unitName === 'iu' || unitName === 'international units') return 'iu';
  return undefined;
}

function toGrams(unit: 'g' | 'mg' | 'ug', value: number): number {
  return unit === 'g' ? value : unit === 'mg' ? value / 1000 : value / 1_000_000;
}

function fromGrams(unit: 'g' | 'mg' | 'ug', grams: number): number {
  return unit === 'g' ? grams : unit === 'mg' ? grams * 1000 : grams * 1_000_000;
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Converts a per-100 g nutrient value into the registry's canonical unit. Returns undefined when the unit is unusable. */
function convertToCanonical(
  key: NutrientKey,
  canonical: 'kcal' | 'g' | 'mg' | 'ug',
  unitName: string,
  value: number,
  warnings: string[]
): number | undefined {
  const unit = normalizeUnit(unitName);
  if (!unit) {
    warnings.push(`Dropped ${key}: unsupported unit "${unitName}".`);
    return undefined;
  }
  if (unit === 'iu') {
    if (key === 'vitaminD') return round3(value / 40);
    warnings.push(`Dropped ${key}: ambiguous IU value.`);
    return undefined;
  }
  if (canonical === 'kcal') {
    if (unit === 'kcal') return value;
    if (unit === 'kj') return value / KJ_PER_KCAL;
    warnings.push(`Dropped ${key}: energy reported in ${unitName}.`);
    return undefined;
  }
  if (unit === 'kj' || unit === 'kcal') {
    warnings.push(`Dropped ${key}: energy unit cannot convert to ${canonical}.`);
    return undefined;
  }
  const grams = toGrams(unit, value);
  const converted = fromGrams(canonical, grams);
  return round3(converted);
}

function findNutrient(
  entries: UsdaNutrientEntry[],
  candidates: ReadonlyArray<number | string>
): UsdaNutrientEntry | undefined {
  for (const candidate of candidates) {
    const match = typeof candidate === 'number'
      ? entries.find((entry) => entryNumber(entry) === String(candidate))
      : entries.find((entry) => entryName(entry) === String(candidate).toLowerCase());
    if (match) return match;
  }
  return undefined;
}

function nutrientValue(
  key: NutrientKey,
  canonical: 'kcal' | 'g' | 'mg' | 'ug',
  entries: UsdaNutrientEntry[],
  candidates: ReadonlyArray<number | string>,
  warnings: string[]
): number | undefined {
  const match = findNutrient(entries, candidates);
  if (!match) return undefined;
  const amount = entryAmount(match);
  if (amount === undefined) return undefined;
  return convertToCanonical(key, canonical, entryUnit(match), amount, warnings);
}

/** Calories need dedicated handling: Foundation foods often only carry Atwater energy entries, and kJ must convert to kcal. */
function energyValue(entries: UsdaNutrientEntry[]): number | undefined {
  for (const number of ENERGY_NUMBERS) {
    const match = entries.find((entry) => entryNumber(entry) === number);
    if (!match) continue;
    const amount = entryAmount(match);
    if (amount === undefined) continue;
    const unit = normalizeUnit(entryUnit(match));
    if (unit === 'kcal') return round3(amount);
    if (unit === 'kj') return round3(amount / KJ_PER_KCAL);
  }
  const named = entries.filter((entry) => {
    const name = entryName(entry);
    return name === 'energy' || name === 'energy (atwater general factors)' || name === 'energy (atwater specific factors)';
  });
  for (const preferred of ['kcal', 'kj'] as const) {
    const match = named.find((entry) => normalizeUnit(entryUnit(entry)) === preferred);
    const amount = match ? entryAmount(match) : undefined;
    if (amount === undefined) continue;
    return preferred === 'kcal' ? round3(amount) : round3(amount / KJ_PER_KCAL);
  }
  return undefined;
}

function isPlaceholderMeasure(value: string | undefined): boolean {
  return !value || PLACEHOLDER_MEASURES.has(value.trim().toLowerCase());
}

function usableModifier(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || /^\d+(\.\d+)?$/.test(trimmed)) return undefined;
  return trimmed;
}

function portionLabel(portion: any): string | undefined {
  const description = typeof portion?.portionDescription === 'string' ? portion.portionDescription.trim() : '';
  if (description && !isPlaceholderMeasure(description)) return description;
  const amount = finite(portion?.amount);
  const modifier = usableModifier(portion?.modifier);
  const measure = portion?.measureUnit;
  const measureName = typeof measure?.name === 'string' && measure.name.trim() ? measure.name.trim()
    : typeof measure?.abbreviation === 'string' && measure.abbreviation.trim() ? measure.abbreviation.trim()
    : undefined;
  const hasMeasure = !isPlaceholderMeasure(measureName);
  const hasModifier = Boolean(modifier);
  if (!hasMeasure && !hasModifier) return undefined;
  const count = amount !== undefined && amount > 0 ? amount : 1;
  const countText = Number.isInteger(count) ? String(count) : String(Math.round(count * 100) / 100);
  const descriptor = hasMeasure && hasModifier
    ? `${measureName}, ${modifier}`
    : hasMeasure ? measureName! : modifier!;
  return `${countText} ${descriptor}`.replace(/\s+/g, ' ').trim();
}

/** Extracts usable household portions from a USDA food detail response. */
export function usdaFoodPortions(response: any): UsdaPortion[] {
  const portions = Array.isArray(response?.foodPortions) ? response.foodPortions : [];
  const seen = new Set<string>();
  const result: UsdaPortion[] = [];
  for (const portion of portions) {
    const gramWeight = finite(portion?.gramWeight);
    if (gramWeight === undefined || gramWeight <= 0) continue;
    const label = portionLabel(portion);
    if (!label) continue;
    const text = `${label} (${Math.round(gramWeight * 100) / 100} g)`.slice(0, 120);
    if (seen.has(text)) continue;
    seen.add(text);
    const amount = finite(portion?.amount);
    result.push({ text, gramWeight, amount: amount !== undefined && amount > 0 ? amount : 1 });
  }
  return result;
}

function usdaDataType(value: unknown): UsdaDataType | undefined {
  return value === 'Foundation' || value === 'SR Legacy' || value === 'Branded' ? value : undefined;
}

function foodCategoryText(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') {
    const description = (value as { description?: unknown }).description;
    if (typeof description === 'string' && description.trim()) return description.trim();
  }
  return undefined;
}

/**
 * Normalizes a USDA FoodData Central food detail response (Foundation or SR Legacy)
 * into per-100 g values keyed by the app nutrient registry, plus household portions.
 * Returns undefined when the food carries no mappable nutrients.
 */
export function normalizeUsdaGenericFood(response: any): UsdaGenericFood | undefined {
  if (!response || typeof response !== 'object') return undefined;
  const fdcId = finite(response.fdcId);
  const dataType = usdaDataType(response.dataType);
  if (fdcId === undefined || !dataType || !SEARCH_DATA_TYPES.has(dataType)) return undefined;
  const name = typeof response.description === 'string' ? response.description.trim().slice(0, 120) : '';
  if (!name) return undefined;

  const warnings: string[] = [];
  const entries = nutrientEntries(response);
  const per100g: Partial<Record<NutrientKey, number>> = {};

  const calories = energyValue(entries);
  if (calories !== undefined) per100g.calories = calories;

  for (const entry of NUTRIENT_REGISTRY) {
    if (entry.key === 'calories') continue;
    const value = nutrientValue(entry.key, entry.unit, entries, entry.usda, warnings);
    if (value !== undefined) per100g[entry.key] = value;
  }

  if (!Object.keys(per100g).length) return undefined;

  const foodCategory = foodCategoryText(response.foodCategory);
  return {
    fdcId,
    name,
    dataType,
    ...(foodCategory ? { foodCategory } : {}),
    categoryHint: mapUsdaCategory(foodCategory),
    per100g,
    portions: usdaFoodPortions(response),
    warnings
  };
}

/** Finds a non-deleted catalog food already sourced from the same USDA record. */
export function findUsdaCatalogDuplicate(
  foods: readonly CatalogFood[],
  fdcId: number
): CatalogFood | undefined {
  const sourceId = String(fdcId);
  return foods.find((food) => !food.deletedAt
    && food.nutrition?.source === 'usda'
    && food.nutrition.sourceId === sourceId);
}

/** Scales per-100 g values to a chosen gram weight, rounded to 3 decimals. */
export function scaleUsdaPer100g(
  per100g: Partial<Record<NutrientKey, number>>,
  gramWeight: number
): Partial<Record<NutrientKey, number>> {
  const factor = gramWeight / 100;
  const result: Partial<Record<NutrientKey, number>> = {};
  for (const [key, value] of Object.entries(per100g) as [NutrientKey, number][]) {
    if (Number.isFinite(value) && value >= 0) result[key] = round3(value * factor);
  }
  return result;
}
