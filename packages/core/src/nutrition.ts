import type { FoodItem, NutrientKey, NutritionData } from './types.js';

export type NutritionState = 'ineligible' | 'none' | 'pending' | 'incomplete' | 'complete';

export function totalsFor(item: FoodItem): Partial<Record<NutrientKey, number>> | null {
  const servings = item.nutrition?.servingsPerContainer;
  if (!item.nutrition || !servings || servings <= 0) return null;
  const totals: Partial<Record<NutrientKey, number>> = {};
  for (const [key, value] of Object.entries(item.nutrition.perServing) as [NutrientKey, number][]) {
    if (Number.isFinite(value) && value >= 0) totals[key] = value * servings;
  }
  return totals;
}

export function nutritionState(item: FoodItem): NutritionState {
  if (item.category === 'Medicine') return 'ineligible';
  if (item.nutritionPending) return 'pending';
  if (!item.nutrition) return 'none';
  return totalsFor(item) ? 'complete' : 'incomplete';
}

export interface PantryTotals {
  totals: Partial<Record<NutrientKey, number>>;
  covered: number;
  eligible: number;
}

export function pantryTotals(items: FoodItem[]): PantryTotals {
  const active = items.filter((item) => !item.deletedAt);
  const eligible = active.filter((item) => item.category !== 'Medicine');
  const totals: Partial<Record<NutrientKey, number>> = {};
  let covered = 0;
  for (const item of eligible) {
    const itemTotals = totalsFor(item);
    if (!itemTotals) continue;
    covered += 1;
    for (const [key, value] of Object.entries(itemTotals) as [NutrientKey, number][]) {
      totals[key] = (totals[key] ?? 0) + value * item.quantity;
    }
  }
  return { totals, covered, eligible: eligible.length };
}

export function coverage(items: FoodItem[]): { covered: number; eligible: number } {
  const result = pantryTotals(items);
  return { covered: result.covered, eligible: result.eligible };
}

export function servingAmountLabel(serving: NutritionData['serving']): string | undefined {
  if (serving.unit === 'other') return undefined;
  return `${serving.amount} ${serving.unit}`;
}

export function formatNutrientValue(key: NutrientKey, value: number): string {
  if (key === 'calories') return String(Math.round(value));
  if (Math.abs(value) < 1) return value.toFixed(2);
  return value.toFixed(1);
}
