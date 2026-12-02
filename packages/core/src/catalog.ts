import { canonicalBarcode } from './barcode.js';
import type { CatalogFood, FoodItem } from './types.js';

/** Stable UUID-shaped FNV-1a hashes.  The protocol needs deterministic identity, not cryptographic secrecy. */
function hash(value: string, seed: number): string {
  let h = seed >>> 0;
  for (let index = 0; index < value.length; index += 1) { h ^= value.charCodeAt(index); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function catalogIdKeyFor(item: { name: string; category?: string; barcode?: string }): string | undefined {
  const barcode = item.barcode ? canonicalBarcode(item.barcode) : undefined;
  if (barcode) return `bc:${barcode}`;
  if (!item.category) return undefined;
  return `nm:${item.name.trim().toLowerCase()}|${item.category.trim().toLowerCase()}`;
}

export function foodIdForKey(key: string): string {
  const raw = `${hash(key, 0x811c9dc5)}${hash(key, 0x9e3779b9)}${hash(key, 0x85ebca6b)}${hash(key, 0xc2b2ae35)}`;
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-5${raw.slice(13, 16)}-${((parseInt(raw[16]!, 16) & 3) | 8).toString(16)}${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}

export function foodIdFor(item: Pick<FoodItem, 'name' | 'category' | 'barcode'>): string {
  const key = catalogIdKeyFor(item);
  if (!key) throw new Error('Catalog food identity requires a category or valid barcode.');
  return foodIdForKey(key);
}

export function catalogFoodIdKey(food: CatalogFood): string | undefined {
  if (food.idKey) return food.idKey;
  const key = catalogIdKeyFor(food);
  return key && foodIdForKey(key) === food.id ? key : undefined;
}

export function catalogEligible(item: FoodItem): boolean {
  return !item.deletedAt && item.category !== 'Medicine' && Boolean(item.nutrition && Object.keys(item.nutrition.perServing).length);
}
export function catalogFoodFromItem(item: FoodItem, now = new Date().toISOString()): CatalogFood | undefined {
  if (!catalogEligible(item) || !item.nutrition) return undefined;
  const idKey = catalogIdKeyFor(item);
  if (!idKey) return undefined;
  const barcode = item.barcode ? canonicalBarcode(item.barcode) : undefined;
  return { id: foodIdForKey(idKey), idKey, name: item.name, category: item.category, ...(barcode ? { barcode } : {}), nutrition: item.nutrition, createdAt: now, updatedAt: now };
}

export function catalogFoodShouldUpsert(existing: CatalogFood | undefined, incoming: CatalogFood): boolean {
  if (!existing) return true;
  const comparable = ({ id, idKey, name, category, barcode, nutrition }: CatalogFood) => ({ id, idKey, name, category, barcode, nutrition });
  return JSON.stringify(comparable(existing)) !== JSON.stringify(comparable(incoming));
}
