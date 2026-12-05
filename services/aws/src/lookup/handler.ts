import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from 'aws-lambda';
import { barcodeVariants, canonicalBarcode, compareBarcode } from '../../../../packages/core/src/barcode.js';
import { normalizeOffProduct, normalizeUsdaFood, nutritionCompleteness } from '../../../../packages/core/src/nutrition-normalize.js';
import type { NutritionCandidate } from '../../../../packages/core/src/nutrition-normalize.js';
import { normalizeUsdaGenericFood } from '../../../../packages/core/src/usda-generic.js';
import { constantTimeEqual, getSyncSecret } from '../shared/sync-auth.js';
import { getUsdaApiKey } from '../shared/lookup-config.js';

type SourceStatus = 'hit' | 'miss' | 'error';
type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface LookupSourceResult {
  status: SourceStatus;
  candidate?: NutritionCandidate;
  warnings: string[];
}

export async function lookupBarcode(
  inputBarcode: string,
  usdaApiKey: string | undefined,
  fetchImpl: FetchLike = fetch
): Promise<{
  status: 'found' | 'not_found' | 'error';
  barcode: string;
  candidate?: NutritionCandidate;
  sources: { usda: SourceStatus; off: SourceStatus };
  warnings: string[];
}> {
  const barcode = canonicalBarcode(inputBarcode);
  if (!barcode) throw new LookupError(400, 'Invalid barcode.');
  const [usda, off] = await Promise.all([
    lookupUsda(barcode, usdaApiKey, fetchImpl),
    lookupOff(barcode, fetchImpl)
  ]);

  const candidates = [usda.candidate ? { candidate: usda.candidate, source: usda, sourceName: 'usda' } : undefined,
    off.candidate ? { candidate: off.candidate, source: off, sourceName: 'off' } : undefined]
    .filter((entry): entry is { candidate: NutritionCandidate; source: LookupSourceResult; sourceName: 'usda' | 'off' } => Boolean(entry));
  const strong = candidates.filter((entry) => !isWeakCandidate(entry.candidate));
  const usable = strong.length > 0 ? strong : candidates;
  usable.sort((first, second) => {
    const difference = nutritionCompleteness(second.candidate) - nutritionCompleteness(first.candidate);
    if (difference !== 0) return difference;
    return first.sourceName === 'usda' ? -1 : second.sourceName === 'usda' ? 1 : 0;
  });
  const winner = usable[0];
  if (winner) {
    return {
      status: 'found',
      barcode,
      candidate: winner.candidate,
      sources: { usda: usda.status, off: off.status },
      warnings: [...usda.warnings, ...off.warnings]
    };
  }
  if (usda.status === 'error' || off.status === 'error') {
    return {
      status: 'error',
      barcode,
      sources: { usda: usda.status, off: off.status },
      warnings: [...usda.warnings, ...off.warnings]
    };
  }
  return {
    status: 'not_found',
    barcode,
    sources: { usda: usda.status, off: off.status },
    warnings: [...usda.warnings, ...off.warnings]
  };
}

export async function handler(event: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> {
  const method = event.requestContext.http.method;
  if (method === 'OPTIONS') return lookupResponse(204, '');
  const isUsdaRoute = event.rawPath === '/usda/search' || event.rawPath === '/usda/food';
  if (method !== 'POST' || (event.rawPath !== '/' && event.rawPath !== '/lookup' && !isUsdaRoute)) {
    return lookupResponse(404, { error: 'Not found' });
  }

  try {
    const secret = await getSyncSecret();
    const suppliedSecret = getHeader(event, 'x-api-key');
    if (!secret || !suppliedSecret || !constantTimeEqual(secret, suppliedSecret)) {
      return lookupResponse(401, { error: 'Unauthorized' });
    }
    const body = event.isBase64Encoded
      ? Buffer.from(event.body ?? '', 'base64').toString('utf8')
      : event.body ?? '';
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return lookupResponse(400, { error: 'Request body must be valid JSON.' });
    }
    if (isUsdaRoute) {
      const usdaApiKey = await getUsdaApiKey();
      return await handleUsdaRoute(event.rawPath, parsed, usdaApiKey);
    }
    if (typeof parsed !== 'object' || parsed === null
      || typeof (parsed as { barcode?: unknown }).barcode !== 'string') {
      return lookupResponse(400, { error: 'Request must contain a barcode string.' });
    }
    const barcode = (parsed as { barcode: string }).barcode;
    if (!canonicalBarcode(barcode)) return lookupResponse(400, { error: 'Invalid barcode.' });
    const usdaApiKey = await getUsdaApiKey();
    const result = await lookupBarcode(barcode, usdaApiKey);
    return lookupResponse(200, result);
  } catch (error) {
    if (error instanceof LookupError) return lookupResponse(error.status, { error: error.message });
    console.error('Failed to look up barcode', error);
    return lookupResponse(500, { error: 'Internal server error' });
  }
}

async function handleUsdaRoute(
  path: string,
  parsed: unknown,
  usdaApiKey: string | undefined
): Promise<LambdaFunctionURLResult> {
  if (!usdaApiKey) {
    return lookupResponse(500, { status: 'error', retryable: true, reason: 'upstream' });
  }
  try {
    if (path === '/usda/search') return await usdaSearchRoute(parsed, usdaApiKey);
    return await usdaFoodRoute(parsed, usdaApiKey);
  } catch (error) {
    if (error instanceof UsdaUpstreamError) {
      const status = error.reason === 'rate_limited' ? 429 : error.reason === 'timeout' ? 504 : 502;
      console.warn('USDA route upstream failure', { path, reason: error.reason });
      return lookupResponse(status, { status: 'error', retryable: true, reason: error.reason });
    }
    if (error instanceof LookupError) return lookupResponse(error.status, { error: error.message });
    throw error;
  }
}

export interface UsdaSearchResult {
  status: 'ok';
  page: number;
  total: number;
  hasMore: boolean;
  results: Array<{ fdcId: number; description: string; dataType: string; category?: string }>;
}

export async function usdaSearchFoods(
  query: string,
  page: number,
  usdaApiKey: string,
  fetchImpl: FetchLike = fetch
): Promise<UsdaSearchResult> {
  const started = Date.now();
  const response = await usdaFetch('https://api.nal.usda.gov/fdc/v1/foods/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query,
      dataType: ['Foundation', 'SR Legacy'],
      pageSize: 25,
      pageNumber: page
    })
  }, usdaApiKey, fetchImpl);
  const body = await response.json() as {
    totalHits?: number;
    currentPage?: number;
    foods?: Array<{ fdcId?: number; description?: string; dataType?: string; foodCategory?: unknown }>;
  };
  const foods = body.foods ?? [];
  const results = foods
    .filter((food): food is { fdcId: number; description: string; dataType: string; foodCategory?: unknown } =>
      typeof food.fdcId === 'number' && typeof food.description === 'string' && typeof food.dataType === 'string')
    .map((food) => ({
      fdcId: food.fdcId,
      description: food.description,
      dataType: food.dataType,
      ...(typeof food.foodCategory === 'string' && food.foodCategory.trim() ? { category: food.foodCategory.trim() } : {})
    }));
  // Foundation results rank ahead of SR Legacy within the page, preserving upstream order otherwise.
  results.sort((first, second) => (first.dataType === 'Foundation' ? 0 : 1) - (second.dataType === 'Foundation' ? 0 : 1));
  const total = typeof body.totalHits === 'number' ? body.totalHits : results.length;
  const currentPage = typeof body.currentPage === 'number' ? body.currentPage : page;
  console.log('USDA search', { page, resultCount: results.length, total, elapsedMs: Date.now() - started });
  return { status: 'ok', page: currentPage, total, hasMore: currentPage * 25 < total, results };
}

async function usdaSearchRoute(parsed: unknown, usdaApiKey: string): Promise<LambdaFunctionURLResult> {
  const input = parsed as { query?: unknown; page?: unknown };
  const query = typeof input?.query === 'string' ? input.query.trim() : '';
  if (query.length < 2 || query.length > 100) {
    return lookupResponse(400, { error: 'Query must be 2 to 100 characters.' });
  }
  const page = input?.page === undefined ? 1 : input.page;
  if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 20) {
    return lookupResponse(400, { error: 'Page must be an integer between 1 and 20.' });
  }
  const result = await usdaSearchFoods(query, page, usdaApiKey);
  return lookupResponse(200, result);
}

export async function usdaFoodDetails(
  fdcId: number,
  usdaApiKey: string,
  fetchImpl: FetchLike = fetch
): Promise<ReturnType<typeof normalizeUsdaGenericFood>> {
  const url = new URL(`https://api.nal.usda.gov/fdc/v1/food/${fdcId}`);
  url.searchParams.set('api_key', usdaApiKey);
  url.searchParams.set('format', 'full');
  const response = await usdaFetch(url.toString(), { method: 'GET' }, usdaApiKey, fetchImpl);
  if (response.status === 404) return undefined;
  return normalizeUsdaGenericFood(await response.json());
}

async function usdaFoodRoute(parsed: unknown, usdaApiKey: string): Promise<LambdaFunctionURLResult> {
  const fdcId = (parsed as { fdcId?: unknown })?.fdcId;
  if (typeof fdcId !== 'number' || !Number.isInteger(fdcId) || fdcId <= 0) {
    return lookupResponse(400, { error: 'fdcId must be a positive integer.' });
  }
  const food = await usdaFoodDetails(fdcId, usdaApiKey);
  if (!food) {
    return lookupResponse(404, { status: 'error', retryable: false, reason: 'not_found' });
  }
  console.log('USDA food detail', { fdcId, nutrientCount: Object.keys(food.per100g).length, portionCount: food.portions.length });
  return lookupResponse(200, {
    status: 'found',
    food: {
      fdcId: food.fdcId,
      name: food.name,
      dataType: food.dataType,
      categoryHint: food.categoryHint,
      per100g: food.per100g,
      portions: food.portions,
      warnings: food.warnings
    }
  });
}

class UsdaUpstreamError extends Error {
  constructor(readonly reason: 'rate_limited' | 'upstream' | 'timeout') {
    super(`USDA upstream ${reason}`);
  }
}

async function usdaFetch(
  url: string,
  init: RequestInit,
  apiKey: string,
  fetchImpl: FetchLike
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const target = typeof url === 'string' && url.includes('api.nal.usda.gov') && !url.includes('api_key=')
      ? `${url}${url.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(apiKey)}`
      : url;
    const response = await fetchImpl(target, { ...init, signal: controller.signal });
    if (response.status === 429) throw new UsdaUpstreamError('rate_limited');
    if (response.status >= 500) throw new UsdaUpstreamError('upstream');
    return response;
  } catch (error) {
    if (error instanceof UsdaUpstreamError) throw error;
    if (error instanceof Error && error.name === 'AbortError') throw new UsdaUpstreamError('timeout');
    throw new UsdaUpstreamError('upstream');
  } finally {
    clearTimeout(timeout);
  }
}

async function lookupUsda(
  barcode: string,
  apiKey: string | undefined,
  fetchImpl: FetchLike
): Promise<LookupSourceResult> {
  if (!apiKey) return { status: 'error', warnings: ['USDA API key is not configured.'] };
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    for (const variant of barcodeVariants(barcode)) {
      const searchUrl = new URL('https://api.nal.usda.gov/fdc/v1/foods/search');
      searchUrl.searchParams.set('api_key', apiKey);
      searchUrl.searchParams.set('query', variant);
      searchUrl.searchParams.set('pageSize', '50');
      searchUrl.searchParams.set('dataType', 'Branded');
      const search = await fetchImpl(searchUrl, { signal: controller.signal });
      if (search.status === 429) return { status: 'error', warnings: ['USDA rate limit was reached.'] };
      if (!search.ok) return { status: 'error', warnings: [`USDA search failed with ${search.status}.`] };
      const searchBody = await search.json() as { foods?: Array<{ fdcId?: number; gtinUpc?: string }> };
      const match = (searchBody.foods ?? []).find((food) =>
        typeof food.gtinUpc === 'string' && compareBarcode(food.gtinUpc, barcode));
      if (!match?.fdcId) continue;
      const detailUrl = new URL(`https://api.nal.usda.gov/fdc/v1/food/${match.fdcId}`);
      detailUrl.searchParams.set('api_key', apiKey);
      detailUrl.searchParams.set('format', 'full');
      const detail = await fetchImpl(detailUrl, { signal: controller.signal });
      if (detail.status === 429) return { status: 'error', warnings: ['USDA rate limit was reached.'] };
      if (!detail.ok) return { status: 'error', warnings: [`USDA detail failed with ${detail.status}.`] };
      const normalized = normalizeUsdaFood(await detail.json(), barcode);
      return normalized.candidate
        ? { status: 'hit', candidate: normalized.candidate, warnings: normalized.warnings }
        : { status: 'miss', warnings: normalized.warnings };
    }
    return { status: 'miss', warnings: [] };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { status: 'error', warnings: ['USDA lookup timed out.'] };
    }
    return { status: 'error', warnings: ['USDA lookup failed.'] };
  } finally {
    clearTimeout(timeout);
  }
}

async function lookupOff(
  barcode: string,
  fetchImpl: FetchLike
): Promise<LookupSourceResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    for (const variant of barcodeVariants(barcode)) {
      const url = new URL(`https://world.openfoodfacts.org/api/v2/product/${variant}.json`);
      url.searchParams.set('fields', [
        'code', 'product_name', 'brands', 'categories', 'categories_tags', 'quantity',
        'product_quantity', 'product_quantity_unit', 'serving_size', 'serving_quantity',
        'serving_quantity_unit', 'nutriments'
      ].join(','));
      const response = await fetchImpl(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'FoodExpiryTracker/1.0' }
      });
      if (response.status === 404) continue;
      if (response.status === 429) return { status: 'error', warnings: ['Open Food Facts rate limit was reached.'] };
      if (!response.ok) return { status: 'error', warnings: [`Open Food Facts failed with ${response.status}.`] };
      const body = await response.json() as { status?: number; product?: unknown };
      if (body.status !== 1 || !body.product) continue;
      const normalized = normalizeOffProduct(body.product, barcode);
      return normalized.candidate
        ? { status: 'hit', candidate: normalized.candidate, warnings: normalized.warnings }
        : { status: 'miss', warnings: normalized.warnings };
    }
    return { status: 'miss', warnings: [] };
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      return { status: 'error', warnings: ['Open Food Facts lookup timed out.'] };
    }
    return { status: 'error', warnings: ['Open Food Facts lookup failed.'] };
  } finally {
    clearTimeout(timeout);
  }
}

function isWeakCandidate(candidate: NutritionCandidate): boolean {
  return candidate.nutrition.perServing.calories === undefined
    || candidate.nutrition.serving.amount <= 0
    || (!candidate.nutrition.serving.text && candidate.nutrition.serving.amount === 100);
}

function getHeader(event: LambdaFunctionURLEvent, name: string): string | undefined {
  const entry = Object.entries(event.headers).find(([header]) => header.toLowerCase() === name);
  return entry?.[1];
}

function lookupResponse(statusCode: number, body: object | string): LambdaFunctionURLResult {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body)
  };
}

class LookupError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}
