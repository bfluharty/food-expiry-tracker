import { isValidIsoDate, todayInTimezone } from './dates.js';
import { nutrientClass } from './nutrient-class.js';
import { NUTRIENT_KEYS } from './nutrients.js';
import type { CatalogFood, LogEntry, NutritionSyncRequest, Profile } from './types.js';
import { nutritionValidationError } from './nutrition-validation.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const validId = (value: unknown) => typeof value === 'string' && uuid.test(value);
const validNumbers = (value: unknown): value is Record<string, number> => typeof value === 'object' && value !== null && Object.entries(value).every(([key, number]) => NUTRIENT_KEYS.includes(key as typeof NUTRIENT_KEYS[number]) && typeof number === 'number' && Number.isFinite(number) && number >= 0);
const sizeOk = (value: unknown) => JSON.stringify(value).length <= 4096;

function profileError(value: unknown): string | undefined {
  const profile = value as Profile;
  if (!value || typeof value !== 'object' || !validId(profile.id)) return 'must have a UUID id';
  if (typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 60) return 'must have a 1–60 character name';
  if (!profile.targets || !validNumbers(profile.targets) || Object.keys(profile.targets).some((key) => !['target', 'limit'].includes(nutrientClass[key as keyof typeof nutrientClass] ?? ''))) return 'has invalid targets';
  if (Object.values(profile.targets).some((value) => typeof value !== 'number' || value > 1_000_000)) return 'has invalid targets';
  if (!Array.isArray(profile.monitored) || profile.monitored.some((key) => nutrientClass[key] !== 'monitor')) return 'has invalid monitored nutrients';
  if (!timestamp(profile.createdAt) || !timestamp(profile.updatedAt) || (profile.archivedAt && !timestamp(profile.archivedAt)) || (profile.deletedAt && !timestamp(profile.deletedAt))) return 'has invalid timestamps';
  return sizeOk(profile) ? undefined : 'exceeds 4 KB';
}
function foodError(value: unknown): string | undefined {
  const food = value as CatalogFood;
  if (!value || typeof value !== 'object' || !validId(food.id) || typeof food.name !== 'string' || !food.name.trim() || food.name.length > 120) return 'must have a UUID and non-empty name';
  if (!timestamp(food.createdAt) || !timestamp(food.updatedAt)) return 'has invalid timestamps';
  const error = nutritionValidationError(food.nutrition); if (error) return error;
  return sizeOk(food) ? undefined : 'exceeds 4 KB';
}
function logError(value: unknown): string | undefined {
  const log = value as LogEntry;
  if (!value || typeof value !== 'object' || !validId(log.id) || !validId(log.profileId) || !validId(log.foodId)) return 'must have UUID ids';
  if (typeof log.foodName !== 'string' || !log.foodName.trim() || log.foodName.length > 120) return 'has invalid food name';
  if (typeof log.date !== 'string' || !isValidIsoDate(log.date) || log.date > todayInTimezone()) return 'has invalid date';
  if (typeof log.servings !== 'number' || !Number.isFinite(log.servings) || log.servings <= 0 || log.servings > 100 || Math.round(log.servings * 100) !== log.servings * 100) return 'has invalid servings';
  if (!validNumbers(log.totals) || !timestamp(log.loggedAt) || !timestamp(log.updatedAt) || (log.deletedAt && !timestamp(log.deletedAt))) return 'has invalid totals or timestamps';
  return sizeOk(log) ? undefined : 'exceeds 4 KB';
}

export function nutritionSyncRequestError(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return 'Request must be an object.';
  const request = value as NutritionSyncRequest;
  if (!request.cursors || !request.changes || !Array.isArray(request.pullLogsFor)) return 'Request must include cursors, changes, and pullLogsFor.';
  const groups: [string, unknown[], (value: unknown) => string | undefined][] = [['profile', request.changes.profiles, profileError], ['food', request.changes.foods, foodError], ['log', request.changes.logs, logError]];
  for (const [label, records, check] of groups) {
    if (!Array.isArray(records) || records.length > 100) return `${label} changes must contain at most 100 records.`;
    for (const record of records) { const error = check(record); if (error) return `Invalid ${label}: ${error}.`; }
  }
  if (request.pullLogsFor.some((id) => !validId(id))) return 'pullLogsFor must contain UUIDs.';
  if (request.purgeProfileIds !== undefined && (!Array.isArray(request.purgeProfileIds) || request.purgeProfileIds.some((id) => !validId(id)))) return 'purgeProfileIds must contain UUIDs.';
  return undefined;
}

export function isNutritionSyncRequest(value: unknown): value is NutritionSyncRequest { return nutritionSyncRequestError(value) === undefined; }
