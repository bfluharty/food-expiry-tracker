import { isValidIsoDate, todayInTimezone } from './dates.js';
import { canonicalBarcode } from './barcode.js';
import { foodIdForKey } from './catalog.js';
import { NUTRIENT_KEYS } from './nutrients.js';
import { CUISINES, LOG_MEALS, PLAN_SLOTS, RECIPE_TYPES, type CatalogFood, type Cuisine, type LogEntry, type LogMeal, type NutritionSyncRequest, type PlanEntry, type PlanEntryKind, type PlanSlot, type Profile, type Recipe, type RecipeType } from './types.js';
import { BASE_METRIC_KEYS, baseMetricDefinition, isBaseMetricKey } from './base.js';
import { instructionsError } from './instructions.js';
import { nutritionValidationError } from './nutrition-validation.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const timestamp = (value: unknown) => typeof value === 'string' && Number.isFinite(Date.parse(value));
const validId = (value: unknown) => typeof value === 'string' && uuid.test(value);
const validNumbers = (value: unknown): value is Record<string, number> => typeof value === 'object' && value !== null && Object.entries(value).every(([key, number]) => NUTRIENT_KEYS.includes(key as typeof NUTRIENT_KEYS[number]) && typeof number === 'number' && Number.isFinite(number) && number >= 0);
const validBaseNumbers = (value: unknown): value is Record<string, number> => typeof value === 'object' && value !== null && Object.entries(value).every(([key, number]) => BASE_METRIC_KEYS.includes(key as (typeof BASE_METRIC_KEYS)[number]) && typeof number === 'number' && Number.isFinite(number) && number >= 0 && number <= 1_000_000);
const sizeOk = (value: unknown) => JSON.stringify(value).length <= 4096;
const recipeSizeOk = (value: unknown) => JSON.stringify(value).length <= 16384;

function profileError(value: unknown): string | undefined {
  const profile = value as Profile;
  if (!value || typeof value !== 'object' || !validId(profile.id)) return 'must have a UUID id';
  if (typeof profile.name !== 'string' || !profile.name.trim() || profile.name.length > 60) return 'must have a 1–60 character name';
  if (!profile.targets || !validNumbers(profile.targets)) return 'has invalid targets';
  if (Object.values(profile.targets).some((value) => typeof value !== 'number' || value > 1_000_000)) return 'has invalid targets';
  if (!Array.isArray(profile.monitored) || profile.monitored.some((key) => !NUTRIENT_KEYS.includes(key as (typeof NUTRIENT_KEYS)[number]))) return 'has invalid monitored nutrients';
  if (profile.tracking !== undefined) {
    if (typeof profile.tracking !== 'object' || profile.tracking === null || Array.isArray(profile.tracking)) return 'has invalid tracking';
    if (Object.entries(profile.tracking).some(([key, value]) => !NUTRIENT_KEYS.includes(key as (typeof NUTRIENT_KEYS)[number]) || !['target', 'limit', 'monitor'].includes(value as string))) return 'has invalid tracking';
  }
  if (profile.baseTargets !== undefined && !validBaseNumbers(profile.baseTargets)) return 'has invalid base targets';
  if (profile.baseTracking !== undefined) {
    if (typeof profile.baseTracking !== 'object' || profile.baseTracking === null || Array.isArray(profile.baseTracking)) return 'has invalid base tracking';
    if (Object.entries(profile.baseTracking).some(([key, value]) => !BASE_METRIC_KEYS.includes(key as (typeof BASE_METRIC_KEYS)[number]) || !['off', 'target', 'limit', 'monitor'].includes(value as string))) return 'has invalid base tracking';
  }
  if (!timestamp(profile.createdAt) || !timestamp(profile.updatedAt) || (profile.archivedAt && !timestamp(profile.archivedAt)) || (profile.deletedAt && !timestamp(profile.deletedAt))) return 'has invalid timestamps';
  return sizeOk(profile) ? undefined : 'exceeds 4 KB';
}
function foodError(value: unknown): string | undefined {
  const food = value as CatalogFood;
  if (!value || typeof value !== 'object' || !validId(food.id) || typeof food.name !== 'string' || !food.name.trim() || food.name.length > 120) return 'must have a UUID and non-empty name';
  if (food.idKey !== undefined && (typeof food.idKey !== 'string' || !food.idKey || food.idKey.length > 200)) return 'has invalid idKey';
  if (typeof food.idKey === 'string' && foodIdForKey(food.idKey) !== food.id) return 'has an id that does not match idKey';
  if (food.barcode !== undefined && (typeof food.barcode !== 'string' || canonicalBarcode(food.barcode) !== food.barcode)) return 'must have a canonical barcode';
  if (typeof food.idKey === 'string') {
    if (!food.idKey.startsWith('bc:') && !food.idKey.startsWith('nm:')) return 'has invalid idKey';
    if (food.idKey.startsWith('bc:') && food.barcode !== food.idKey.slice(3)) return 'has an idKey that does not match barcode';
    if (food.idKey.startsWith('nm:') && food.barcode !== undefined) return 'has an idKey that does not match barcode';
  }
  if (!timestamp(food.createdAt) || !timestamp(food.updatedAt) || (food.deletedAt && !timestamp(food.deletedAt))) return 'has invalid timestamps';
  const error = nutritionValidationError(food.nutrition); if (error) return error;
  return sizeOk(food) ? undefined : 'exceeds 4 KB';
}
function logError(value: unknown): string | undefined {
  const log = value as LogEntry;
  if (!value || typeof value !== 'object' || !validId(log.id) || !validId(log.profileId)) return 'must have UUID ids';
  // Exactly one of foodId, recipeId, or baseMetric must be present.
  const hasFoodId = log.foodId !== undefined;
  const hasRecipeId = log.recipeId !== undefined;
  const hasBaseMetric = log.baseMetric !== undefined;
  if (Number([hasFoodId, hasRecipeId, hasBaseMetric].filter(Boolean).length) !== 1) return 'must have exactly one of foodId, recipeId, or baseMetric';
  if (hasFoodId && !validId(log.foodId)) return 'must have UUID ids';
  if (hasRecipeId && !validId(log.recipeId)) return 'must have UUID ids';
  if (hasBaseMetric) {
    if (!isBaseMetricKey(log.baseMetric)) return 'has invalid baseMetric';
    const maxAmount = baseMetricDefinition(log.baseMetric).maxAmount;
    if (typeof log.baseAmount !== 'number' || !Number.isFinite(log.baseAmount) || log.baseAmount <= 0 || log.baseAmount > maxAmount || Number(log.baseAmount.toFixed(2)) !== log.baseAmount) return 'has invalid baseAmount';
    if (log.totals && typeof log.totals === 'object' && Object.keys(log.totals).length > 0) return 'base logs cannot have nutrient totals';
  } else if (log.baseAmount !== undefined) {
    return 'has invalid baseAmount';
  }
  if (typeof log.foodName !== 'string' || !log.foodName.trim() || log.foodName.length > 120) return 'has invalid food name';
  if (log.meal !== undefined && !LOG_MEALS.includes(log.meal as LogMeal)) return 'has invalid meal';
  if (typeof log.date !== 'string' || !isValidIsoDate(log.date) || log.date > todayInTimezone()) return 'has invalid date';
  if (typeof log.servings !== 'number' || !Number.isFinite(log.servings) || log.servings <= 0 || log.servings > 100 || Number(log.servings.toFixed(5)) !== log.servings) return 'has invalid servings';
  if (!validNumbers(log.totals) || !timestamp(log.loggedAt) || !timestamp(log.updatedAt) || (log.deletedAt && !timestamp(log.deletedAt))) return 'has invalid totals or timestamps';
  if (log.partial !== undefined) {
    if (!Array.isArray(log.partial) || log.partial.some((key) => !NUTRIENT_KEYS.includes(key as (typeof NUTRIENT_KEYS)[number]))) return 'has invalid partial keys';
  }
  return sizeOk(log) ? undefined : 'exceeds 4 KB';
}
function recipeError(value: unknown): string | undefined {
  const recipe = value as Recipe;
  if (!value || typeof value !== 'object' || !validId(recipe.id)) return 'must have a UUID id';
  if (typeof recipe.name !== 'string' || !recipe.name.trim() || recipe.name.length > 80) return 'must have a 1–80 character name';
  if (typeof recipe.servings !== 'number' || !Number.isFinite(recipe.servings) || recipe.servings <= 0 || recipe.servings > 100 || Number(recipe.servings.toFixed(5)) !== recipe.servings) return 'has invalid servings';
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length < 1 || recipe.ingredients.length > 30) return 'must have 1–30 ingredients';
  const foodIds = new Set<string>();
  for (const ingredient of recipe.ingredients) {
    if (!ingredient || typeof ingredient !== 'object') return 'has invalid ingredient';
    const hasFoodId = ingredient.foodId !== undefined;
    const hasRecipeId = ingredient.recipeId !== undefined;
    if (hasFoodId === hasRecipeId) return 'has ingredient with invalid foodId or recipeId';
    const ingredientId = (hasFoodId ? ingredient.foodId : ingredient.recipeId) as string;
    if (!validId(ingredientId)) return 'has ingredient with invalid foodId or recipeId';
    if (foodIds.has(ingredientId)) return 'has repeated ingredient id';
    foodIds.add(ingredientId);
    if (typeof ingredient.servings !== 'number' || !Number.isFinite(ingredient.servings) || ingredient.servings <= 0 || ingredient.servings > 1000 || Number(ingredient.servings.toFixed(5)) !== ingredient.servings) return 'has ingredient with invalid servings';
  }
  if (!timestamp(recipe.createdAt) || !timestamp(recipe.updatedAt) || (recipe.deletedAt && !timestamp(recipe.deletedAt))) return 'has invalid timestamps';
  if (recipe.cuisine !== undefined && !CUISINES.includes(recipe.cuisine as Cuisine)) return 'has invalid cuisine';
  if (recipe.type !== undefined && !RECIPE_TYPES.includes(recipe.type as RecipeType)) return 'has invalid type';
  if (recipe.instructions !== undefined) {
    if (typeof recipe.instructions !== 'string') return 'has invalid instructions';
    const instructionProblem = instructionsError(recipe.instructions);
    if (instructionProblem) return instructionProblem;
  }
  return recipeSizeOk(recipe) ? undefined : 'exceeds 16 KB';
}

const PLAN_ENTRY_KINDS: readonly PlanEntryKind[] = ['recipe', 'food', 'note'];
const PLAN_ENTRY_KEYS = new Set(['id', 'date', 'slot', 'kind', 'recipeId', 'foodId', 'name', 'note', 'servings', 'createdAt', 'updatedAt', 'deletedAt', 'serverUpdatedAt', 'syncPending']);

function planEntryError(value: unknown): string | undefined {
  const entry = value as PlanEntry;
  if (!value || typeof value !== 'object' || !validId(entry.id)) return 'must have a UUID id';
  if (typeof entry.date !== 'string' || !isValidIsoDate(entry.date)) return 'has invalid date';
  if (!PLAN_SLOTS.includes(entry.slot as PlanSlot)) return 'has invalid slot';
  if (!PLAN_ENTRY_KINDS.includes(entry.kind as PlanEntryKind)) return 'has invalid kind';
  if (Object.keys(entry).some((key) => !PLAN_ENTRY_KEYS.has(key))) return 'has unexpected fields';
  const nameOk = typeof entry.name === 'string' && entry.name.trim().length > 0 && entry.name.length <= 120;
  const servingsOk = typeof entry.servings === 'number' && Number.isFinite(entry.servings)
    && entry.servings > 0 && entry.servings <= 100 && Number(entry.servings.toFixed(2)) === entry.servings;
  if (entry.kind === 'recipe') {
    if (!validId(entry.recipeId) || entry.foodId !== undefined || entry.note !== undefined) return 'recipe entries need only a recipeId';
    if (!nameOk || !servingsOk) return 'has invalid name or servings';
  } else if (entry.kind === 'food') {
    if (!validId(entry.foodId) || entry.recipeId !== undefined || entry.note !== undefined) return 'food entries need only a foodId';
    if (!nameOk || !servingsOk) return 'has invalid name or servings';
  } else {
    if (entry.recipeId !== undefined || entry.foodId !== undefined || entry.name !== undefined || entry.servings !== undefined) return 'note entries cannot have a recipe, food, name, or servings';
    if (typeof entry.note !== 'string' || !entry.note.trim() || entry.note.length > 120) return 'has invalid note';
  }
  if (!timestamp(entry.createdAt) || !timestamp(entry.updatedAt) || (entry.deletedAt && !timestamp(entry.deletedAt))) return 'has invalid timestamps';
  return sizeOk(entry) ? undefined : 'exceeds 4 KB';
}

export function nutritionSyncRequestError(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return 'Request must be an object.';
  const request = value as NutritionSyncRequest;
  if (!request.cursors || !request.changes || !Array.isArray(request.pullLogsFor)) return 'Request must include cursors, changes, and pullLogsFor.';
  const groups: [string, unknown[], (value: unknown) => string | undefined][] = [
    ['profile', request.changes.profiles, profileError],
    ['food', request.changes.foods, foodError],
    ['log', request.changes.logs, logError],
    ['recipe', request.changes.recipes ?? [], recipeError],
    ['plan entry', request.changes.planEntries ?? [], planEntryError]
  ];
  for (const [label, records, check] of groups) {
    if (!Array.isArray(records) || records.length > 100) return `${label} changes must contain at most 100 records.`;
    for (const record of records) { const error = check(record); if (error) return `Invalid ${label}: ${error}.`; }
  }
  if (request.pullLogsFor.some((id) => !validId(id))) return 'pullLogsFor must contain UUIDs.';
  if (request.purgeProfileIds !== undefined && (!Array.isArray(request.purgeProfileIds) || request.purgeProfileIds.some((id) => !validId(id)))) return 'purgeProfileIds must contain UUIDs.';
  return undefined;
}

export function isNutritionSyncRequest(value: unknown): value is NutritionSyncRequest { return nutritionSyncRequestError(value) === undefined; }
