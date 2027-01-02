import type { NutrientClass } from './nutrient-class.js';

export const FOOD_CATEGORIES = ['Drink', 'Fruit', 'Grain', 'Meal', 'Meat/Beans', 'Medicine', 'Nuts/Seeds', 'Snack', 'Veggie', 'Vitamin', 'Misc'] as const;
export type FoodCategory = typeof FOOD_CATEGORIES[number];

export interface FoodItemInput {
  id?: string;
  name: string;
  category: FoodCategory;
  expirationDate: string;
  calories: number;
  quantity: number;
  notifyWindow?: number;
  createdAt?: string;
  updatedAt?: string;
  barcode?: string;
  nutrition?: NutritionData;
  nutritionPending?: boolean;
}

export type NutrientKey =
  | 'calories' | 'protein' | 'totalFat' | 'saturatedFat' | 'transFat'
  | 'polyunsaturatedFat' | 'monounsaturatedFat' | 'cholesterol' | 'totalCarbs'
  | 'fiber' | 'totalSugars' | 'addedSugars' | 'sugarAlcohol' | 'sodium'
  | 'vitaminA' | 'vitaminC' | 'vitaminD' | 'vitaminE' | 'vitaminK'
  | 'thiamin' | 'riboflavin' | 'niacin' | 'pantothenicAcid' | 'vitaminB6'
  | 'biotin' | 'folate' | 'vitaminB12' | 'choline' | 'calcium' | 'iron'
  | 'phosphorus' | 'iodine' | 'magnesium' | 'zinc' | 'selenium'
  | 'copper' | 'manganese' | 'chromium' | 'molybdenum' | 'potassium'
  | 'chloride' | 'caffeine' | 'alcohol' | 'omega3';

export interface NutritionData {
  v: 1;
  source: 'usda' | 'off' | 'manual';
  sourceId?: string;
  dataType?: 'Foundation' | 'SR Legacy' | 'Branded';
  fetchedAt: string;
  serving: { amount: number; unit: 'g' | 'ml' | 'other'; gramWeight?: number; text?: string };
  servingsPerContainer?: number;
  servingsBasis?: 'label' | 'computed' | 'user';
  netWeight?: { amount: number; unit: 'g' | 'ml' };
  perServing: Partial<Record<NutrientKey, number>>;
  edited?: NutrientKey[];
}

export interface ProductCacheRecord {
  barcode: string;
  nutrition: NutritionData;
  name: string;
  categoryHint?: FoodCategory;
  cachedAt: string;
  lastUsedAt: string;
}

export interface FoodItem extends Required<Omit<FoodItemInput, 'notifyWindow' | 'barcode' | 'nutrition' | 'nutritionPending'>> {
  notifyWindow?: number;
  deletedAt?: string;
  serverUpdatedAt?: string;
  syncPending?: boolean;
  possibleDuplicate?: boolean;
  expiresAt?: number;
  expirationPk?: 'ITEM';
  expirationSk?: string;
  barcode?: string;
  nutrition?: NutritionData;
  nutritionPending?: boolean;
}

export interface CsvError {
  line: number;
  message: string;
}

export interface CsvValidationResult {
  items: FoodItemInput[];
  errors: CsvError[];
}

export interface ItemRepository {
  list(includeDeleted?: boolean): Promise<FoodItem[]>;
  get(id: string): Promise<FoodItem | undefined>;
  findByNaturalKey(item: Pick<FoodItemInput, 'name' | 'category' | 'expirationDate'>): Promise<FoodItem | undefined>;
  upsertByNaturalKey(item: FoodItemInput): Promise<FoodItem>;
  create(item: FoodItemInput): Promise<FoodItem>;
  update(id: string, item: FoodItemInput): Promise<FoodItem>;
  delete(id: string): Promise<void>;
  bulkUpsert(items: FoodItemInput[]): Promise<FoodItem[]>;
}

export interface SyncRequest {
  cursor?: string;
  changes: FoodItem[];
}

export interface SyncResponse {
  changes: FoodItem[];
  cursor: string;
}

/** A household-wide food retained independently from pantry inventory. */
export interface CatalogFood {
  id: string;
  idKey?: string;
  name: string;
  category?: string;
  barcode?: string;
  nutrition: NutritionData;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  serverUpdatedAt?: string;
  syncPending?: boolean;
}

export type BaseMetricKey = 'waterOz' | 'creatineG';
export type BaseMetricClass = 'off' | 'target' | 'limit' | 'monitor';

export interface BaseMetricQuickOption {
  label: string;
  amount: number;
}

export interface BaseMetricDefinition {
  key: BaseMetricKey;
  label: string;
  unit: 'oz' | 'g';
  defaultTarget: number;
  maxAmount: number;
  quickOptions: readonly BaseMetricQuickOption[];
}

export interface Profile {
  id: string;
  name: string;
  targets: Partial<Record<NutrientKey, number>>;
  monitored: NutrientKey[];
  tracking?: Partial<Record<NutrientKey, NutrientClass>>;
  baseTargets?: Partial<Record<BaseMetricKey, number>>;
  baseTracking?: Partial<Record<BaseMetricKey, BaseMetricClass>>;
  archivedAt?: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  serverUpdatedAt?: string;
  syncPending?: boolean;
}

export const LOG_MEALS = ['breakfast', 'lunch', 'dinner', 'snack', 'supplement'] as const;
export type LogMeal = typeof LOG_MEALS[number];
export const LOG_MEAL_LABELS: Record<LogMeal, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack',
  supplement: 'Supplements'
};

export interface LogEntry {
  id: string;
  profileId: string;
  date: string;
  foodId?: string;
  recipeId?: string;
  foodName: string;
  servings: number;
  meal?: LogMeal;
  totals: Partial<Record<NutrientKey, number>>;
  partial?: NutrientKey[];
  baseMetric?: BaseMetricKey;
  baseAmount?: number;
  loggedAt: string;
  updatedAt: string;
  deletedAt?: string;
  serverUpdatedAt?: string;
  syncPending?: boolean;
}

export interface RecipeIngredient {
  foodId?: string;
  recipeId?: string;
  servings: number;
}

export const CUISINES = ['American', 'Italian', 'Asian', 'Mexican', 'Mediterranean', 'Misc'] as const;
export type Cuisine = typeof CUISINES[number];

export const RECIPE_TYPES = ['Breakfast', 'Entree', 'Side', 'Snack', 'Dessert', 'Drink', 'Sauce/Condiment'] as const;
export type RecipeType = typeof RECIPE_TYPES[number];

export interface Recipe {
  id: string;
  name: string;
  servings: number;
  ingredients: RecipeIngredient[];
  instructions?: string;
  cuisine?: Cuisine;
  type?: RecipeType;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  serverUpdatedAt?: string;
  syncPending?: boolean;
}

export const PLAN_SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const;
export type PlanSlot = typeof PLAN_SLOTS[number];
export const PLAN_SLOT_LABELS: Record<PlanSlot, string> = {
  breakfast: 'Breakfast',
  lunch: 'Lunch',
  dinner: 'Dinner',
  snack: 'Snack'
};

export type PlanEntryKind = 'recipe' | 'food' | 'note';

export interface PlanEntry {
  id: string;
  date: string;
  slot: PlanSlot;
  kind: PlanEntryKind;
  recipeId?: string;
  foodId?: string;
  name?: string;
  note?: string;
  servings?: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string;
  serverUpdatedAt?: string;
  syncPending?: boolean;
}

export interface NutritionSyncRequest {
  cursors: { profiles?: string; foods?: string; logs?: Record<string, string>; recipes?: string; planEntries?: string };
  changes: { profiles: Profile[]; foods: CatalogFood[]; logs: LogEntry[]; recipes: Recipe[]; planEntries?: PlanEntry[] };
  pullLogsFor: string[];
  purgeProfileIds?: string[];
}
