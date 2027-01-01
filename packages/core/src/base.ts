import type { BaseMetricClass, BaseMetricDefinition, BaseMetricKey, LogEntry, Profile } from './types.js';
import type { TrackingStatus } from './tracking.js';

export const BASE_METRICS: readonly BaseMetricDefinition[] = [
  {
    key: 'waterOz',
    label: 'Water',
    unit: 'oz',
    defaultTarget: 80,
    maxAmount: 1000,
    quickOptions: [
      { label: 'Cup (8 oz)', amount: 8 },
      { label: 'Glass (12 oz)', amount: 12 },
      { label: 'Water bottle (25 oz)', amount: 25 }
    ]
  },
  {
    key: 'creatineG',
    label: 'Creatine',
    unit: 'g',
    defaultTarget: 5,
    maxAmount: 100,
    quickOptions: [
      { label: '5 g', amount: 5 },
      { label: '10 g', amount: 10 }
    ]
  }
];

export const BASE_METRIC_KEYS: readonly BaseMetricKey[] = BASE_METRICS.map((metric) => metric.key);

export function baseMetricDefinition(key: BaseMetricKey): BaseMetricDefinition {
  return BASE_METRICS.find((metric) => metric.key === key)!;
}

export function isBaseMetricKey(value: unknown): value is BaseMetricKey {
  return typeof value === 'string' && BASE_METRIC_KEYS.includes(value as BaseMetricKey);
}

export function isBaseLogEntry(entry: LogEntry): entry is LogEntry & { baseMetric: BaseMetricKey; baseAmount: number } {
  return entry.baseMetric !== undefined;
}

export function effectiveBaseClass(profile: Pick<Profile, 'baseTracking'> | undefined, key: BaseMetricKey): BaseMetricClass {
  return profile?.baseTracking?.[key] ?? 'target';
}

export function baseTarget(profile: Pick<Profile, 'baseTargets' | 'baseTracking'> | undefined, key: BaseMetricKey): number | undefined {
  const kind = effectiveBaseClass(profile, key);
  if (kind !== 'target' && kind !== 'limit') return undefined;
  return profile?.baseTargets?.[key] ?? baseMetricDefinition(key).defaultTarget;
}

export function baseDayTotals(entries: readonly LogEntry[]): Partial<Record<BaseMetricKey, number>> {
  const totals: Partial<Record<BaseMetricKey, number>> = {};
  for (const entry of entries) {
    if (entry.deletedAt || entry.baseMetric === undefined || entry.baseAmount === undefined) continue;
    totals[entry.baseMetric] = (totals[entry.baseMetric] ?? 0) + entry.baseAmount;
  }
  return totals;
}

export function baseAverages(days: readonly (readonly LogEntry[])[]): { totals: Partial<Record<BaseMetricKey, number>>; included: number; total: number } {
  const logged = days.filter((entries) => entries.some((entry) => !entry.deletedAt));
  const sums: Partial<Record<BaseMetricKey, number>> = {};
  for (const entries of logged) {
    for (const [key, value] of Object.entries(baseDayTotals(entries)) as [BaseMetricKey, number][]) {
      sums[key] = (sums[key] ?? 0) + value;
    }
  }
  for (const key of Object.keys(sums) as BaseMetricKey[]) sums[key] = sums[key]! / logged.length;
  return { totals: sums, included: logged.length, total: days.length };
}

export function baseStatus(profile: Pick<Profile, 'baseTargets' | 'baseTracking'>, key: BaseMetricKey, consumed: number | undefined): TrackingStatus {
  const kind = effectiveBaseClass(profile, key);
  if (kind === 'off') return 'untracked';
  if (kind === 'monitor') return 'neutral';
  const goal = baseTarget(profile, key);
  if (goal === undefined || consumed === undefined) return 'untracked';
  const ratio = goal === 0 ? (consumed > 0 ? Infinity : 0) : consumed / goal;
  if (kind === 'limit') return ratio <= .8 ? 'ok' : ratio <= 1 ? 'near' : 'over';
  return ratio >= 1 ? 'met' : 'in_progress';
}

export function formatBaseAmount(value: number): string {
  return String(Number(value.toFixed(2)));
}
