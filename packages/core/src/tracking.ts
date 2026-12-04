import type { CatalogFood, LogEntry, NutrientKey, Profile } from './types.js';
import { effectiveClass } from './nutrient-class.js';

export function dayTotals(entries: readonly LogEntry[]): Partial<Record<NutrientKey, number>> {
  const totals: Partial<Record<NutrientKey, number>> = {};
  for (const entry of entries) if (!entry.deletedAt) for (const [key, value] of Object.entries(entry.totals) as [NutrientKey, number][]) {
    totals[key] = (totals[key] ?? 0) + value;
  }
  return totals;
}

export function dataCoverage(entries: readonly LogEntry[], key: NutrientKey): { reported: number; total: number } {
  const active = entries.filter((entry) => !entry.deletedAt);
  return { reported: active.filter((entry) => entry.totals[key] !== undefined).length, total: active.length };
}

export type TrackingStatus = 'in_progress' | 'met' | 'over' | 'ok' | 'near' | 'neutral' | 'untracked';
export function status(profile: Profile, key: NutrientKey, consumed: number | undefined): TrackingStatus {
  const kind = effectiveClass(profile, key);
  if (kind === 'monitor') return 'neutral';
  const goal = profile.targets[key];
  if (goal === undefined || consumed === undefined || !kind) return 'untracked';
  const ratio = goal === 0 ? (consumed > 0 ? Infinity : 0) : consumed / goal;
  if (kind === 'limit') return ratio <= .8 ? 'ok' : ratio <= 1 ? 'near' : 'over';
  if (key === 'calories' && ratio > 1.1) return 'over';
  return ratio >= 1 ? 'met' : 'in_progress';
}

export function averages(days: readonly (readonly LogEntry[])[]): { totals: Partial<Record<NutrientKey, number>>; included: number; total: number } {
  const logged = days.filter((entries) => entries.some((entry) => !entry.deletedAt));
  const sums = logged.reduce((result, entries) => {
    for (const [key, value] of Object.entries(dayTotals(entries)) as [NutrientKey, number][]) result[key] = (result[key] ?? 0) + value;
    return result;
  }, {} as Partial<Record<NutrientKey, number>>);
  for (const key of Object.keys(sums) as NutrientKey[]) sums[key] = sums[key]! / logged.length;
  return { totals: sums, included: logged.length, total: days.length };
}

export function logTotals(food: CatalogFood, servings: number): Partial<Record<NutrientKey, number>> {
  return Object.fromEntries(Object.entries(food.nutrition.perServing).map(([key, value]) => [key, Math.round(value * servings * 1000) / 1000])) as Partial<Record<NutrientKey, number>>;
}

export function scaleEntryTotals(entry: LogEntry, servings: number): Partial<Record<NutrientKey, number>> {
  return Object.fromEntries(Object.entries(entry.totals).map(([key, value]) => [key, Math.round(value * servings / entry.servings * 1000) / 1000])) as Partial<Record<NutrientKey, number>>;
}
