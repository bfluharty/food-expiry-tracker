import { NUTRIENT_REGISTRY, type NutrientKey, type NutritionData } from '@food-expiry/core';

export interface NutritionLabelScan {
  nutrition: NutritionData;
  extracted: NutrientKey[];
  servingSizeFound: boolean;
}

const aliases: Partial<Record<NutrientKey, string[]>> = {
  calories: ['calories', 'energy'],
  totalFat: ['total fat', 'total fats'],
  saturatedFat: ['saturated fat', 'sat fat'],
  transFat: ['trans fat'],
  polyunsaturatedFat: ['polyunsaturated fat', 'polyunsaturated'],
  monounsaturatedFat: ['monounsaturated fat', 'monounsaturated'],
  totalCarbs: ['total carbohydrate', 'total carbohydrates', 'carbohydrate', 'carbohydrates', 'carbs'],
  fiber: ['dietary fiber', 'total dietary fiber'],
  totalSugars: ['total sugars', 'sugars'],
  addedSugars: ['includes added sugars', 'added sugars', 'added sugar'],
  sugarAlcohol: ['sugar alcohol', 'sugar alcohols', 'polyols'],
  vitaminA: ['vitamin a', 'retinol'],
  vitaminC: ['vitamin c', 'ascorbic acid'],
  vitaminD: ['vitamin d', 'cholecalciferol'],
  vitaminE: ['vitamin e', 'tocopherol'],
  vitaminK: ['vitamin k', 'phylloquinone'],
  thiamin: ['thiamin', 'thiamine', 'vitamin b1'],
  riboflavin: ['riboflavin', 'vitamin b2'],
  niacin: ['niacin', 'vitamin b3'],
  pantothenicAcid: ['pantothenic acid', 'vitamin b5'],
  vitaminB6: ['vitamin b6', 'pyridoxine'],
  biotin: ['biotin', 'vitamin b7'],
  folate: ['folate', 'folic acid'],
  vitaminB12: ['vitamin b12', 'cobalamin'],
  calcium: ['calcium'],
  phosphorus: ['phosphorus'],
  iodine: ['iodine'],
  magnesium: ['magnesium'],
  zinc: ['zinc'],
  selenium: ['selenium'],
  copper: ['copper'],
  manganese: ['manganese'],
  chromium: ['chromium'],
  molybdenum: ['molybdenum'],
  potassium: ['potassium'],
  chloride: ['chloride'],
  caffeine: ['caffeine'],
  alcohol: ['alcohol'],
  omega3: ['omega-3 fatty acids', 'omega 3 fatty acids', 'omega-3', 'omega 3']
};

const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parseNumber(value: string): number | undefined {
  const cleaned = value.replace(/\s/g, '').replace(/^</, '');
  const normalized = /^\d{1,3}(,\d{3})+$/.test(cleaned)
    ? cleaned.replace(/,/g, '')
    : cleaned.replace(',', '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function unitToCanonical(value: number, foundUnit: string, canonicalUnit: string): number | undefined {
  const rawUnit = foundUnit.toLowerCase().replace(/[µμ]/g, 'u');
  const unit = rawUnit === 'mcg' ? 'ug' : rawUnit;
  if (!unit || unit === canonicalUnit) return value;
  const canonical = canonicalUnit.toLowerCase();
  if (canonical === 'ug' && unit === 'mg') return value * 1000;
  if (canonical === 'mg' && unit === 'ug') return value / 1000;
  if (canonical === 'g' && unit === 'mg') return value / 1000;
  if (canonical === 'mg' && unit === 'g') return value * 1000;
  if (canonical === 'kcal' && unit === 'cal') return value;
  if (canonical === 'kcal' && unit === 'kj') return value / 4.184;
  if (canonical === 'kcal' && unit === 'kcal') return value;
  return undefined;
}

function extractNutrientValue(lines: string[], key: NutrientKey, label: string): number | undefined {
  const names = [...(aliases[key] ?? []), label]
    .sort((first, second) => second.length - first.length);
  const numberPattern = '(<?\\s*\\d+(?:[.,]\\d+)?|[.,]\\d+)';
  const unitPattern = '(kcal|kj|cal|mcg|µg|μg|ug|mg|g)?';
  if (key === 'addedSugars') {
    const included = new RegExp(`\\bincludes\\s+${numberPattern}\\s*${unitPattern}\\s+added sugars?\\b`, 'i');
    for (const line of lines) {
      const match = line.match(included);
      if (!match) continue;
      const value = parseNumber(match[1]);
      const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.key === key);
      const converted = value === undefined || !entry
        ? undefined
        : unitToCanonical(value, match[2] ?? '', entry.unit);
      if (converted !== undefined) return converted;
      if (value !== undefined && !match[2]) return value;
    }
  }
  for (const name of names) {
    const matcher = new RegExp(`(?:^|\\b)${escapeRegex(name).replace(/\s+/g, '\\s*')}\\b\\s*[:：]?\\s*${numberPattern}(?![\\d.,])\\s*${unitPattern}(?!\\s*%)`, 'i');
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (key === 'totalSugars' && /\badded sugars?\b/i.test(line) && !/\btotal sugars?\b/i.test(line)) continue;
      if (key === 'alcohol' && /\bsugar alcohols?\b/i.test(line)) continue;
      if (!matcher.test(line)) continue;
      const match = line.match(matcher);
      if (!match) continue;
      const value = parseNumber(match[1]);
      if (value === undefined) continue;
      const entry = NUTRIENT_REGISTRY.find((candidate) => candidate.key === key);
      if (!entry) continue;
      const converted = unitToCanonical(value, match[2] ?? '', entry.unit);
      if (converted !== undefined) return converted;
      if (!match[2]) return value;
    }
  }
  return undefined;
}

function parseServing(lines: string[]): {
  amount: number;
  unit: NutritionData['serving']['unit'];
  text: string;
} | undefined {
  const line = lines.find((candidate) => /\bserving\s+size\b/i.test(candidate));
  if (!line) return undefined;
  const description = line.replace(/^.*?\bserving\s+size\b\s*[:：]?\s*/i, '').trim();
  if (!description) return undefined;
  const weight = description.match(/\(\s*(\d+(?:[.,]\d+)?)\s*(kg|g|mg|mcg|µg|μg|ug|ml|l)\s*\)/i);
  if (weight) {
    const amount = parseNumber(weight[1]);
    if (amount === undefined) return undefined;
    const unit = weight[2].toLowerCase().replace(/[µμ]/g, 'u');
    if (unit === 'kg') return { amount: amount * 1000, unit: 'g', text: description };
    if (unit === 'mg') return { amount: amount / 1000, unit: 'g', text: description };
    if (unit === 'mcg' || unit === 'ug') return { amount: amount / 1_000_000, unit: 'g', text: description };
    if (unit === 'l') return { amount: amount * 1000, unit: 'ml', text: description };
    return { amount, unit: unit === 'ml' ? 'ml' : 'g', text: description };
  }
  const count = description.match(/^(\d+(?:[.,]\d+)?)/);
  const amount = count ? parseNumber(count[1]) : undefined;
  return amount !== undefined ? { amount, unit: 'other', text: description } : undefined;
}

function parseServingsPerContainer(text: string): number | undefined {
  const patterns = [
    /\b(\d+(?:[.,]\d+)?)\s+servings?\s+(?:per|\/)\s+(?:container|package|pack|bottle|box)\b/i,
    /\b(?:servings?\s+(?:per|\/)\s+(?:container|package|pack|bottle|box))\s*[:：]?\s*(\d+(?:[.,]\d+)?)/i
  ];
  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return parseNumber(match[1]);
  }
  return undefined;
}

export function parseNutritionLabelText(text: string): NutritionLabelScan {
  const lines = text
    .replace(/[\u00a0|]/g, ' ')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const perServing: NutritionData['perServing'] = {};
  const extracted: NutrientKey[] = [];
  for (const entry of NUTRIENT_REGISTRY) {
    const value = extractNutrientValue(lines, entry.key, entry.label);
    if (value === undefined) continue;
    perServing[entry.key] = value;
    extracted.push(entry.key);
  }
  const serving = parseServing(lines);
  const servingsPerContainer = parseServingsPerContainer(lines.join(' '));
  return {
    nutrition: {
      v: 1,
      source: 'manual',
      fetchedAt: new Date().toISOString(),
      serving: serving
        ? { amount: serving.amount, unit: serving.unit, text: serving.text }
        : { amount: 1, unit: 'other' },
      ...(servingsPerContainer ? { servingsPerContainer, servingsBasis: 'label' } : {}),
      perServing
    },
    extracted,
    servingSizeFound: Boolean(serving)
  };
}

export async function recognizeNutritionLabel(
  image: File,
  onProgress: (progress: number) => void
): Promise<NutritionLabelScan> {
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker('eng', 1, {
    logger: (message) => {
      if (typeof message.progress === 'number') onProgress(message.progress);
    }
  });
  try {
    const { data } = await worker.recognize(image);
    const result = parseNutritionLabelText(data.text);
    if (!result.extracted.length) {
      throw new Error('No nutrition values were recognized. Try a clearer, well-lit photo of the label.');
    }
    return result;
  } finally {
    await worker.terminate();
  }
}
