import { catalogFoodFromItem, catalogFoodIdKey, catalogFoodShouldUpsert, naturalKey, newItem, recomputeLogEntriesForFoods, recomputeLogEntriesForRecipes, totalsFor } from '@food-expiry/core';
import type { CatalogFood, FoodCategory, FoodItem, FoodItemInput, ItemRepository, LogEntry, NutritionData, PlanEntry, ProductCacheRecord, Profile, Recipe } from '@food-expiry/core';

type StoredFoodItem = FoodItem & { _naturalKey: string };
const DATABASE_NAME = 'food-expiry';
const DATABASE_VERSION = 6;
// Mirrors PLAN_RETENTION_MONTHS on the server; 0 keeps full local history.
const PLAN_RETENTION_MONTHS = 0;
let databasePromise: Promise<IDBDatabase> | undefined;

export class DuplicateNaturalKeyError extends Error {
  constructor(readonly existing: FoodItem) {
    super(`An item with the same name, category, and expiration date already exists.`);
    this.name = 'DuplicateNaturalKeyError';
  }
}

export class IndexedDbItemRepository implements ItemRepository {
  async listProfiles(includeArchived = false): Promise<Profile[]> {
    const tx = (await openDatabase()).transaction('profiles', 'readonly');
    const rows = await request(tx.objectStore('profiles').getAll()) as Profile[];
    await transactionDone(tx);
    return rows.filter((profile) => !profile.deletedAt && (includeArchived || !profile.archivedAt)).sort((a, b) => a.name.localeCompare(b.name));
  }

  async saveProfile(profile: Profile): Promise<void> {
    const tx = (await openDatabase()).transaction('profiles', 'readwrite');
    tx.objectStore('profiles').put({ ...profile, syncPending: true });
    await transactionDone(tx);
  }
  async pendingProfiles(): Promise<Profile[]> { const tx = (await openDatabase()).transaction('profiles', 'readonly'); const rows = await request(tx.objectStore('profiles').getAll()) as Profile[]; await transactionDone(tx); return rows.filter((row) => row.syncPending); }
  async applyRemoteProfile(profile: Profile): Promise<void> { const current = await this.getProfile(profile.id); if (current?.syncPending && current.updatedAt > profile.updatedAt) return; const tx = (await openDatabase()).transaction('profiles', 'readwrite'); tx.objectStore('profiles').put({ ...profile, syncPending: false }); await transactionDone(tx); }

  async getProfile(id: string): Promise<Profile | undefined> {
    const tx = (await openDatabase()).transaction('profiles', 'readonly');
    const profile = await request(tx.objectStore('profiles').get(id)) as Profile | undefined;
    await transactionDone(tx); return profile;
  }

  async listFoods(search = ''): Promise<CatalogFood[]> {
    const tx = (await openDatabase()).transaction('foods', 'readonly');
    const foods = await request(tx.objectStore('foods').getAll()) as CatalogFood[];
    await transactionDone(tx);
    const needle = search.trim().toLowerCase();
    return foods.filter((food) => !needle || food.name.toLowerCase().includes(needle)).sort((a, b) => a.name.localeCompare(b.name));
  }
  async listAllFoods(): Promise<CatalogFood[]> { return this.listFoods(); }

  async saveFoods(foods: CatalogFood[], pending = true): Promise<void> {
    if (!foods.length) return;
    const tx = (await openDatabase()).transaction(['foods', 'logEntries', 'recipes'], 'readwrite');
    const store = tx.objectStore('foods');
    for (const food of foods) {
      const idKey = catalogFoodIdKey(food);
      store.put({ ...food, ...(idKey ? { idKey } : {}), syncPending: pending });
    }
    await this.refreshLogEntries(tx, foods);
    await transactionDone(tx);
  }

  async saveFood(food: CatalogFood, pending = true): Promise<void> {
    await this.saveFoods([food], pending);
  }

  async refreshLogEntriesForChanges(foods: CatalogFood[], recipes: Recipe[] = []): Promise<void> {
    const changedRecipes = recipes.filter((recipe) => !recipe.deletedAt);
    if (!foods.length && !changedRecipes.length) return;
    const tx = (await openDatabase()).transaction(['foods', 'logEntries', 'recipes'], 'readwrite');
    await this.refreshLogEntries(tx, foods, changedRecipes);
    await transactionDone(tx);
  }

  private async refreshLogEntries(tx: IDBTransaction, changedFoods: CatalogFood[] = [], changedRecipes: Recipe[] = []): Promise<void> {
    const [foods, recipes, entries] = await Promise.all([
      request(tx.objectStore('foods').getAll()) as Promise<CatalogFood[]>,
      request(tx.objectStore('recipes').getAll()) as Promise<Recipe[]>,
      request(tx.objectStore('logEntries').getAll()) as Promise<LogEntry[]>
    ]);
    const foodMap = new Map(foods.map((food) => [food.id, food]));
    for (const food of changedFoods) foodMap.set(food.id, food);
    const recipeMap = new Map(recipes.map((recipe) => [recipe.id, recipe]));
    for (const recipe of changedRecipes) recipeMap.set(recipe.id, recipe);
    const refreshed = [
      ...recomputeLogEntriesForFoods(entries, foodMap, recipeMap, changedFoods),
      ...recomputeLogEntriesForRecipes(entries, foodMap, recipeMap, changedRecipes)
    ];
    const store = tx.objectStore('logEntries');
    for (const entry of refreshed) store.put(entry);
  }

  private async getFood(id: string): Promise<CatalogFood | undefined> {
    const tx = (await openDatabase()).transaction('foods', 'readonly');
    const food = await request(tx.objectStore('foods').get(id)) as CatalogFood | undefined;
    await transactionDone(tx);
    return food;
  }
  async pendingFoods(): Promise<CatalogFood[]> { const tx = (await openDatabase()).transaction('foods', 'readonly'); const rows = await request(tx.objectStore('foods').getAll()) as CatalogFood[]; await transactionDone(tx); return rows.filter((row) => row.syncPending); }
  async applyRemoteFood(food: CatalogFood): Promise<CatalogFood | undefined> {
    const tx = (await openDatabase()).transaction('foods', 'readwrite');
    const current = await request(tx.objectStore('foods').get(food.id)) as CatalogFood | undefined;
    if (current?.syncPending && current.updatedAt > food.updatedAt) {
      await transactionDone(tx);
      return undefined;
    }
    tx.objectStore('foods').put({ ...food, syncPending: false });
    await transactionDone(tx);
    return food;
  }

  async deleteFood(id: string): Promise<void> {
    const tx = (await openDatabase()).transaction('foods', 'readwrite');
    const store = tx.objectStore('foods');
    const food = await request(store.get(id)) as CatalogFood | undefined;
    if (food && !food.deletedAt) {
      const now = new Date().toISOString();
      store.put({ ...food, deletedAt: now, updatedAt: now, syncPending: true });
    }
    await transactionDone(tx);
  }

  async listLogEntries(profileId: string, date?: string): Promise<LogEntry[]> {
    const tx = (await openDatabase()).transaction('logEntries', 'readonly');
    const index = tx.objectStore('logEntries').index('profileDate');
    const entries = date
      ? await request(index.getAll(IDBKeyRange.only([profileId, date]))) as LogEntry[]
      : await request(index.getAll(IDBKeyRange.bound([profileId, ''], [profileId, '\uffff']))) as LogEntry[];
    await transactionDone(tx); return entries;
  }
  async listAllLogEntries(): Promise<LogEntry[]> {
    const tx = (await openDatabase()).transaction('logEntries', 'readonly');
    const entries = await request(tx.objectStore('logEntries').getAll()) as LogEntry[];
    await transactionDone(tx); return entries;
  }
  async purgeProfileLogs(profileId: string): Promise<void> {
    const tx = (await openDatabase()).transaction('logEntries', 'readwrite');
    const store = tx.objectStore('logEntries'); const entries = await request(store.index('profileDate').getAll(IDBKeyRange.bound([profileId, ''], [profileId, '\uffff']))) as LogEntry[];
    for (const entry of entries) store.delete(entry.id);
    await transactionDone(tx);
  }

  async saveLogEntry(entry: LogEntry): Promise<void> {
    const tx = (await openDatabase()).transaction('logEntries', 'readwrite');
    tx.objectStore('logEntries').put({ ...entry, syncPending: true });
    await transactionDone(tx);
  }
  async pendingLogEntries(): Promise<LogEntry[]> { const tx = (await openDatabase()).transaction('logEntries', 'readonly'); const rows = await request(tx.objectStore('logEntries').getAll()) as LogEntry[]; await transactionDone(tx); return rows.filter((row) => row.syncPending); }
  async applyRemoteLogEntry(entry: LogEntry): Promise<void> { const tx = (await openDatabase()).transaction('logEntries', 'readwrite'); const current = await request(tx.objectStore('logEntries').get(entry.id)) as LogEntry | undefined; if (!current?.syncPending || current.updatedAt <= entry.updatedAt) tx.objectStore('logEntries').put({ ...entry, syncPending: false }); await transactionDone(tx); }

  async listRecipes(includeDeleted = false): Promise<Recipe[]> {
    const tx = (await openDatabase()).transaction('recipes', 'readonly');
    const rows = await request(tx.objectStore('recipes').getAll()) as Recipe[];
    await transactionDone(tx);
    return rows.filter((recipe) => includeDeleted || !recipe.deletedAt)
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async getRecipe(id: string): Promise<Recipe | undefined> {
    const tx = (await openDatabase()).transaction('recipes', 'readonly');
    const recipe = await request(tx.objectStore('recipes').get(id)) as Recipe | undefined;
    await transactionDone(tx); return recipe;
  }
  async saveRecipes(recipes: Recipe[], pending = true): Promise<void> {
    if (!recipes.length) return;
    const tx = (await openDatabase()).transaction(['recipes', 'foods', 'logEntries'], 'readwrite');
    const store = tx.objectStore('recipes');
    for (const recipe of recipes) store.put({ ...recipe, syncPending: pending });
    const active = recipes.filter((recipe) => !recipe.deletedAt);
    if (active.length) await this.refreshLogEntries(tx, [], active);
    await transactionDone(tx);
  }

  async saveRecipe(recipe: Recipe): Promise<void> {
    await this.saveRecipes([recipe]);
  }
  async pendingRecipes(): Promise<Recipe[]> { const tx = (await openDatabase()).transaction('recipes', 'readonly'); const rows = await request(tx.objectStore('recipes').getAll()) as Recipe[]; await transactionDone(tx); return rows.filter((row) => row.syncPending); }
  async applyRemoteRecipe(recipe: Recipe): Promise<Recipe | undefined> {
    const tx = (await openDatabase()).transaction('recipes', 'readwrite');
    const current = await request(tx.objectStore('recipes').get(recipe.id)) as Recipe | undefined;
    if (current?.syncPending && current.updatedAt > recipe.updatedAt) {
      await transactionDone(tx);
      return undefined;
    }
    tx.objectStore('recipes').put({ ...recipe, syncPending: false });
    await transactionDone(tx);
    return recipe;
  }
  async listAllRecipes(): Promise<Recipe[]> { return this.listRecipes(true); }

  async listPlanEntries(includeDeleted = false): Promise<PlanEntry[]> {
    const tx = (await openDatabase()).transaction('planEntries', 'readonly');
    const rows = await request(tx.objectStore('planEntries').getAll()) as PlanEntry[];
    await transactionDone(tx);
    const cutoff = planRetentionCutoff();
    return rows
      .filter((entry) => (includeDeleted || !entry.deletedAt) && (!cutoff || entry.date >= cutoff))
      .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  }

  async savePlanEntries(entries: PlanEntry[], pending = true): Promise<void> {
    if (!entries.length) return;
    const tx = (await openDatabase()).transaction('planEntries', 'readwrite');
    const store = tx.objectStore('planEntries');
    for (const entry of entries) store.put({ ...entry, syncPending: pending });
    await transactionDone(tx);
  }

  async savePlanEntry(entry: PlanEntry): Promise<void> {
    await this.savePlanEntries([entry]);
  }

  async pendingPlanEntries(): Promise<PlanEntry[]> {
    const tx = (await openDatabase()).transaction('planEntries', 'readonly');
    const rows = await request(tx.objectStore('planEntries').getAll()) as PlanEntry[];
    await transactionDone(tx);
    return rows.filter((row) => row.syncPending);
  }

  async applyRemotePlanEntry(entry: PlanEntry): Promise<PlanEntry | undefined> {
    const tx = (await openDatabase()).transaction('planEntries', 'readwrite');
    const current = await request(tx.objectStore('planEntries').get(entry.id)) as PlanEntry | undefined;
    if (current?.syncPending && current.updatedAt > entry.updatedAt) {
      await transactionDone(tx);
      return undefined;
    }
    tx.objectStore('planEntries').put({ ...entry, syncPending: false });
    await transactionDone(tx);
    return entry;
  }

  async upsertCatalogFromItem(item: FoodItem): Promise<void> {
    const food = catalogFoodFromItem(item);
    if (!food) return;
    const existing = await this.getFood(food.id);
    const candidate: CatalogFood = { ...food, createdAt: existing?.createdAt ?? food.createdAt, updatedAt: new Date().toISOString(), syncPending: true };
    if (catalogFoodShouldUpsert(existing, candidate)) await this.saveFood(candidate);
  }
  async list(includeDeleted = false): Promise<FoodItem[]> {
    const tx = (await openDatabase()).transaction('items', 'readonly');
    const rows = await request(tx.objectStore('items').getAll()) as StoredFoodItem[];
    await transactionDone(tx);
    return rows.filter((item) => includeDeleted || !item.deletedAt)
      .sort((first, second) => first.expirationDate.localeCompare(second.expirationDate)
        || first.name.localeCompare(second.name));
  }

  async get(id: string): Promise<FoodItem | undefined> {
    const item = await this.getStored(id);
    return item && clean(item);
  }

  private async getStored(id: string): Promise<StoredFoodItem | undefined> {
    const tx = (await openDatabase()).transaction('items', 'readonly');
    const item = await request(tx.objectStore('items').get(id)) as StoredFoodItem | undefined;
    await transactionDone(tx);
    return item;
  }

  async findByNaturalKey(
    item: Pick<FoodItemInput, 'name' | 'category' | 'expirationDate'>
  ): Promise<FoodItem | undefined> {
    const tx = (await openDatabase()).transaction('items', 'readonly');
    const matches = await request(tx.objectStore('items').index('naturalKey').getAll(naturalKey(item))) as
      StoredFoodItem[];
    await transactionDone(tx);
    const row = matches.find((candidate) => !candidate.deletedAt) ?? matches[0];
    return row && clean(row);
  }

  async upsertByNaturalKey(input: FoodItemInput): Promise<FoodItem> {
    const [item] = await this.bulkUpsert([input]);
    if (!item) throw new Error('CSV upsert did not produce an item.');
    return item;
  }

  async create(input: FoodItemInput): Promise<FoodItem> {
    const tx = (await openDatabase()).transaction('items', 'readwrite');
    const collision = await request(tx.objectStore('items').index('naturalKey').get(naturalKey(input))) as
      StoredFoodItem | undefined;
    if (collision && !collision.deletedAt) {
      tx.abort();
      throw new DuplicateNaturalKeyError(clean(collision));
    }
    const item = {
      ...newItem({ ...input, ...(collision ? { id: collision.id, createdAt: collision.createdAt } : {}) }),
      syncPending: true
    };
    tx.objectStore('items').put(store(item));
    await transactionDone(tx);
    await this.upsertCatalogFromItem(item);
    return item;
  }

  async update(id: string, input: FoodItemInput): Promise<FoodItem> {
    const tx = (await openDatabase()).transaction('items', 'readwrite');
    const objectStore = tx.objectStore('items');
    const previous = await request(objectStore.get(id)) as StoredFoodItem | undefined;
    if (!previous || previous.deletedAt) {
      tx.abort();
      throw new Error('The item no longer exists.');
    }
    const collision = await request(objectStore.index('naturalKey').get(naturalKey(input))) as
      StoredFoodItem | undefined;
    if (collision && collision.id !== id && !collision.deletedAt) {
      tx.abort();
      throw new DuplicateNaturalKeyError(clean(collision));
    }
    if (collision && collision.id !== id) {
      objectStore.put({ ...collision, _naturalKey: duplicateNaturalKey(clean(collision)) });
    }
    const item: FoodItem = {
      ...newItem({
        ...input,
        id,
        createdAt: previous.createdAt,
        updatedAt: nextUpdatedAt(previous.updatedAt)
      }),
      syncPending: true
    };
    const key = !collision && previous._naturalKey !== naturalKey(previous)
      && naturalKey(item) === naturalKey(previous)
      ? previous._naturalKey
      : naturalKey(item);
    objectStore.put(store(item, key));
    await transactionDone(tx);
    await this.upsertCatalogFromItem(item);
    return item;
  }

  async delete(id: string): Promise<void> {
    const stored = await this.getStored(id);
    const item = stored && clean(stored);
    if (!item || item.deletedAt) return;
    const updatedAt = nextUpdatedAt(item.updatedAt);
    await this.saveLocal({ ...item, deletedAt: updatedAt, updatedAt, syncPending: true }, stored._naturalKey);
  }

  async restore(item: FoodItem): Promise<void> {
    const stored = await this.getStored(item.id);
    if (!stored) throw new Error('The item no longer exists.');
    const { deletedAt: _deletedAt, ...restored } = item;
    await this.saveLocal(
      { ...restored, updatedAt: nextUpdatedAt(item.updatedAt), syncPending: true },
      stored._naturalKey
    );
  }

  async findLatestByBarcode(barcode: string): Promise<FoodItem | undefined> {
    const tx = (await openDatabase()).transaction('items', 'readonly');
    const matches = await request(tx.objectStore('items').index('barcode').getAll(barcode)) as
      StoredFoodItem[];
    await transactionDone(tx);
    return matches
      .filter((item) => !item.deletedAt && item.nutrition)
      .map(clean)
      .sort((first, second) => (second.updatedAt ?? '').localeCompare(first.updatedAt ?? ''))[0];
  }

  async findByBarcodeAndExpiration(
    barcode: string,
    expirationDate: string
  ): Promise<FoodItem | undefined> {
    const tx = (await openDatabase()).transaction('items', 'readonly');
    const matches = await request(tx.objectStore('items').index('barcode').getAll(barcode)) as
      StoredFoodItem[];
    await transactionDone(tx);
    return matches
      .map(clean)
      .find((item) => !item.deletedAt && item.expirationDate === expirationDate);
  }

  async getProduct(barcode: string): Promise<ProductCacheRecord | undefined> {
    const tx = (await openDatabase()).transaction('products', 'readonly');
    const product = await request(tx.objectStore('products').get(barcode)) as
      ProductCacheRecord | undefined;
    await transactionDone(tx);
    if (!product) return undefined;
    const touched = { ...product, lastUsedAt: new Date().toISOString() };
    await this.cacheProduct(touched);
    return touched;
  }

  async cacheProduct(product: ProductCacheRecord): Promise<void> {
    const tx = (await openDatabase()).transaction('products', 'readwrite');
    tx.objectStore('products').put(product);
    await transactionDone(tx);
  }

  async cacheNutritionCorrection(
    barcode: string,
    nutrition: NutritionData,
    name: string,
    categoryHint?: FoodCategory
  ): Promise<void> {
    const now = new Date().toISOString();
    await this.cacheProduct({
      barcode,
      nutrition,
      name,
      ...(categoryHint ? { categoryHint } : {}),
      cachedAt: now,
      lastUsedAt: now
    });
  }

  async applyNutrition(
    id: string,
    nutrition: NutritionData | undefined,
    clearPending = true
  ): Promise<FoodItem> {
    const tx = (await openDatabase()).transaction('items', 'readwrite');
    const objectStore = tx.objectStore('items');
    const stored = await request(objectStore.get(id)) as StoredFoodItem | undefined;
    if (!stored || stored.deletedAt) throw new Error('The item no longer exists.');
    const item = clean(stored);
    const updatedAt = nextUpdatedAt(item.updatedAt);
    const updated: FoodItem = {
      ...item,
      ...(nutrition ? { nutrition } : {}),
      ...(clearPending ? { nutritionPending: false } : {}),
      updatedAt,
      syncPending: true
    };
    if (nutrition) {
      const computed = totalsFor(updated);
      if (computed?.calories !== undefined) updated.calories = Math.round(computed.calories);
    }
    objectStore.put(store(updated, stored._naturalKey));
    await transactionDone(tx);
    if (nutrition) await this.upsertCatalogFromItem(updated);
    return updated;
  }

  async bulkUpsert(inputs: FoodItemInput[]): Promise<FoodItem[]> {
    const tx = (await openDatabase()).transaction('items', 'readwrite');
    const objectStore = tx.objectStore('items');
    const updated: FoodItem[] = [];
    for (const input of inputs) {
      const matches = await request(objectStore.index('naturalKey').getAll(naturalKey(input))) as
        StoredFoodItem[];
      const existing = matches.find((candidate) => !candidate.deletedAt) ?? matches[0];
      const changed = !existing
        || Boolean(existing.deletedAt)
        || existing.quantity !== input.quantity
        || existing.calories !== input.calories
        || existing.notifyWindow !== input.notifyWindow;
      const item: FoodItem = {
        ...newItem({
          ...input,
          ...(existing ? {
            id: existing.id,
            createdAt: existing.createdAt,
            updatedAt: changed
              ? nextUpdatedAt(existing.updatedAt)
              : input.updatedAt ?? existing.updatedAt
          } : {})
        }),
        syncPending: true
      };
      objectStore.put(store(item));
      updated.push(item);
    }
    await transactionDone(tx);
    for (const item of updated) await this.upsertCatalogFromItem(item);
    return updated;
  }

  async applyRemote(item: FoodItem, sent?: FoodItem): Promise<void> {
    const current = await this.get(item.id);
    if (current?.syncPending && sent && current.updatedAt !== sent.updatedAt) return;
    const tx = (await openDatabase()).transaction('items', 'readwrite');
    const objectStore = tx.objectStore('items');
    const collision = await request(objectStore.index('naturalKey').get(naturalKey(item))) as
      StoredFoodItem | undefined;
    const isDuplicate = Boolean(collision && collision.id !== item.id);
    const key = isDuplicate ? duplicateNaturalKey(item) : naturalKey(item);
    objectStore.put({
      ...item,
      _naturalKey: key,
      syncPending: false,
      ...(isDuplicate ? { possibleDuplicate: true } : {})
    });
    await transactionDone(tx);
    if (!item.deletedAt) {
      const food = catalogFoodFromItem(item);
      if (food) {
        const foodTx = (await openDatabase()).transaction('foods', 'readwrite');
        const store = foodTx.objectStore('foods');
        const existing = await request(store.get(food.id)) as CatalogFood | undefined;
        if (!existing) {
          store.put({
            ...food,
            createdAt: food.createdAt,
            updatedAt: item.updatedAt,
            syncPending: false
          });
        }
        await transactionDone(foodTx);
      }
    }
  }

  private async saveLocal(item: FoodItem, key = naturalKey(item)): Promise<void> {
    const tx = (await openDatabase()).transaction('items', 'readwrite');
    tx.objectStore('items').put(store(item, key));
    await transactionDone(tx);
  }
}

function store(item: FoodItem, key = naturalKey(item)): StoredFoodItem {
  return { ...item, _naturalKey: key };
}

function duplicateNaturalKey(item: FoodItem): string {
  return `${naturalKey(item)}|duplicate|${item.id}`;
}

function clean(item: StoredFoodItem): FoodItem {
  const { _naturalKey: _key, ...foodItem } = item;
  return foodItem;
}

function planRetentionCutoff(): string | undefined {
  if (PLAN_RETENTION_MONTHS <= 0) return undefined;
  const cutoff = new Date();
  cutoff.setMonth(cutoff.getMonth() - PLAN_RETENTION_MONTHS);
  return cutoff.toISOString().slice(0, 10);
}

function nextUpdatedAt(previous?: string): string {
  const timestamp = Date.parse(previous ?? '');
  return new Date(Math.max(Date.now(), Number.isFinite(timestamp) ? timestamp + 1 : 0)).toISOString();
}

function openDatabase(): Promise<IDBDatabase> {
  databasePromise ??= new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    opening.onupgradeneeded = () => {
      const database = opening.result;
      if (!database.objectStoreNames.contains('items')) {
        const items = database.createObjectStore('items', { keyPath: 'id' });
        items.createIndex('expirationDate', 'expirationDate');
        items.createIndex('category', 'category');
        items.createIndex('naturalKey', '_naturalKey', { unique: true });
        items.createIndex('barcode', 'barcode');
      } else {
        const items = opening.transaction?.objectStore('items');
        if (!items) {
          reject(new Error('Unable to migrate local pantry storage.'));
          return;
        }
        if (items.indexNames.contains('naturalKey')) items.deleteIndex('naturalKey');
        if (!items.indexNames.contains('barcode')) items.createIndex('barcode', 'barcode');
        const seenKeys = new Set<string>();
        const cursorRequest = items.openCursor();
        cursorRequest.onsuccess = () => {
          const cursor = cursorRequest.result;
          if (!cursor) {
            items.createIndex('naturalKey', '_naturalKey', { unique: true });
            return;
          }
          const item = cursor.value as StoredFoodItem;
          const key = naturalKey(item);
          item._naturalKey = seenKeys.has(key) ? duplicateNaturalKey(item) : key;
          seenKeys.add(key);
          cursor.update(item);
          cursor.continue();
        };
      }
      if (!database.objectStoreNames.contains('products')) {
        database.createObjectStore('products', { keyPath: 'barcode' });
      }
      if (!database.objectStoreNames.contains('profiles')) database.createObjectStore('profiles', { keyPath: 'id' });
      const needsFoodBackfill = !database.objectStoreNames.contains('foods');
      if (needsFoodBackfill) {
        const foods = database.createObjectStore('foods', { keyPath: 'id' });
        foods.createIndex('name', 'name');
      }
      if (!database.objectStoreNames.contains('logEntries')) {
        const logs = database.createObjectStore('logEntries', { keyPath: 'id' });
        logs.createIndex('profileDate', ['profileId', 'date']);
      }
      if (!database.objectStoreNames.contains('recipes')) {
        const recipes = database.createObjectStore('recipes', { keyPath: 'id' });
        recipes.createIndex('name', 'name');
      }
      if (!database.objectStoreNames.contains('planEntries')) {
        const plans = database.createObjectStore('planEntries', { keyPath: 'id' });
        plans.createIndex('date', 'date');
      }
      if (needsFoodBackfill) {
        const items = opening.transaction?.objectStore('items');
        const foods = opening.transaction?.objectStore('foods');
        if (items && foods) {
          const cursor = items.openCursor();
          cursor.onsuccess = () => {
            const row = cursor.result;
            if (!row) return;
            const item = clean(row.value as StoredFoodItem);
            const food = catalogFoodFromItem(item, item.createdAt);
            if (food) {
              const getExisting = foods.get(food.id);
              getExisting.onsuccess = () => {
                const existing = getExisting.result as CatalogFood | undefined;
                if (!existing || item.updatedAt > existing.updatedAt) {
                  foods.put({ ...food, updatedAt: item.updatedAt, syncPending: true });
                }
              };
            }
            row.continue();
          };
        }
      }
    };
    opening.onsuccess = () => resolve(opening.result);
    opening.onerror = () => reject(opening.error ?? new Error('Unable to open local pantry storage.'));
  });
  return databasePromise;
}

function request<T>(operation: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    operation.onsuccess = () => resolve(operation.result);
    operation.onerror = () => reject(operation.error ?? new Error('Local storage request failed.'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('Local storage transaction was aborted.'));
    transaction.onerror = () => reject(transaction.error ?? new Error('Local storage transaction failed.'));
  });
}
