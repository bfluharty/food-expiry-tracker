import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LambdaFunctionURLEvent } from 'aws-lambda';

vi.mock('../services/aws/src/shared/sync-auth.js', () => ({
  getSyncSecret: vi.fn(async () => 'test-secret'),
  constantTimeEqual: (expected: string, actual: string) => expected === actual
}));
vi.mock('../services/aws/src/shared/lookup-config.js', () => ({
  getUsdaApiKey: vi.fn(async () => 'usda-key')
}));

import { handler, usdaFoodDetails, usdaSearchFoods } from '../services/aws/src/lookup/handler.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const fixture = (name: string) => JSON.parse(
  readFileSync(join(process.cwd(), 'tests', 'fixtures', 'usda', name), 'utf8')
);

interface RouteResult { statusCode: number; body: string }
const call = async (evt: LambdaFunctionURLEvent): Promise<RouteResult> =>
  (await handler(evt)) as RouteResult;

function event(path: string, body: unknown, apiKey = 'test-secret'): LambdaFunctionURLEvent {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
    requestContext: {
      accountId: '123', apiId: 'api', domainName: 'example.com', domainPrefix: 'example',
      http: { method: 'POST', path, protocol: 'HTTP/1.1', sourceIp: '127.0.0.1', userAgent: 'test' },
      requestId: 'id', routeKey: '$default', stage: '$default', time: '', timeEpoch: 0
    },
    body: JSON.stringify(body),
    isBase64Encoded: false
  } as LambdaFunctionURLEvent;
}

describe('USDA lookup routes', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('rejects a bad API key', async () => {
    const result = await call(event('/usda/search', { query: 'banana' }, 'wrong'));
    expect(result.statusCode).toBe(401);
  });

  it('rejects invalid search input', async () => {
    expect((await call(event('/usda/search', { query: 'a' }))).statusCode).toBe(400);
    expect((await call(event('/usda/search', { query: 'x'.repeat(101) }))).statusCode).toBe(400);
    expect((await call(event('/usda/search', { query: 'banana', page: 0 }))).statusCode).toBe(400);
    expect((await call(event('/usda/food', { fdcId: -1 }))).statusCode).toBe(400);
    expect((await call(event('/usda/food', {}))).statusCode).toBe(400);
  });

  it('searches Foundation and SR Legacy and ranks Foundation first', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      expect(String(input)).toContain('api.nal.usda.gov/fdc/v1/foods/search');
      return new Response(JSON.stringify({
        totalHits: 51,
        currentPage: 1,
        foods: [
          { fdcId: 2, description: 'SR food', dataType: 'SR Legacy', foodCategory: 'Fruits and Fruit Juices' },
          { fdcId: 1, description: 'Foundation food', dataType: 'Foundation', foodCategory: 'Vegetables and Vegetable Products' }
        ]
      }), { status: 200 });
    }) as typeof fetch;
    const result = await usdaSearchFoods('banana', 1, 'usda-key', fetchImpl);
    expect(result.status).toBe('ok');
    expect(result.total).toBe(51);
    expect(result.hasMore).toBe(true);
    expect(result.results.map((food) => food.fdcId)).toEqual([1, 2]);
    expect(result.results[0]).toMatchObject({ dataType: 'Foundation', category: 'Vegetables and Vegetable Products' });
  });

  it('returns ok with empty results when nothing matches', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ totalHits: 0, foods: [] }), { status: 200 })) as typeof fetch;
    const result = await usdaSearchFoods('zzzz', 1, 'usda-key', fetchImpl);
    expect(result.results).toEqual([]);
    expect(result.hasMore).toBe(false);
  });

  it('maps a 429 to a retryable rate_limited error through the handler', async () => {
    vi.stubGlobal('fetch', (async () => new Response('', { status: 429 })) as typeof fetch);
    const result = await call(event('/usda/search', { query: 'banana' }));
    expect(result.statusCode).toBe(429);
    expect(JSON.parse(result.body)).toEqual({ status: 'error', retryable: true, reason: 'rate_limited' });
  });

  it('maps an abort to a retryable timeout error', async () => {
    vi.stubGlobal('fetch', (async () => {
      const error = new Error('aborted');
      error.name = 'AbortError';
      throw error;
    }) as typeof fetch);
    const result = await call(event('/usda/search', { query: 'banana' }));
    expect(result.statusCode).toBe(504);
    expect(JSON.parse(result.body)).toMatchObject({ retryable: true, reason: 'timeout' });
  });

  it('does not log the search query text', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', (async () => new Response(JSON.stringify({ totalHits: 1, foods: [] }), { status: 200 })) as typeof fetch);
    await call(event('/usda/search', { query: 'secretbananaquery' }));
    expect(JSON.stringify(spy.mock.calls)).not.toContain('secretbananaquery');
  });

  it('returns normalized food details for a Foundation food', async () => {
    const detail = fixture('foundation-potato.json');
    const fetchImpl = (async (input: string | URL | Request) => {
      expect(String(input)).toContain('/fdc/v1/food/2346403');
      return new Response(JSON.stringify(detail), { status: 200 });
    }) as typeof fetch;
    const food = await usdaFoodDetails(2346403, 'usda-key', fetchImpl);
    expect(food).toBeDefined();
    expect(food!.fdcId).toBe(2346403);
    expect(food!.dataType).toBe('Foundation');
    expect(food!.per100g.calories).toBeCloseTo(73.474, 2);
    expect(food!.categoryHint).toBe('Veggie');
  });

  it('rejects Branded and missing foods', async () => {
    const branded = { ...fixture('foundation-potato.json'), dataType: 'Branded' };
    const fetchImpl = (async () => new Response(JSON.stringify(branded), { status: 200 })) as typeof fetch;
    await expect(usdaFoodDetails(1, 'usda-key', fetchImpl)).resolves.toBeUndefined();

    const missing = (async () => new Response('', { status: 404 })) as typeof fetch;
    await expect(usdaFoodDetails(1, 'usda-key', missing)).resolves.toBeUndefined();

    vi.stubGlobal('fetch', missing);
    const result = await call(event('/usda/food', { fdcId: 1 }));
    expect(result.statusCode).toBe(404);
    expect(JSON.parse(result.body)).toMatchObject({ status: 'error', retryable: false, reason: 'not_found' });
  });

  it('still serves the barcode route unchanged', async () => {
    vi.stubGlobal('fetch', (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.nal.usda.gov')) return new Response(JSON.stringify({ foods: [] }), { status: 200 });
      return new Response(JSON.stringify({ status: 0 }), { status: 200 });
    }) as typeof fetch);
    const result = await call(event('/', { barcode: '036000291452' }));
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body).status).toBe('not_found');
  });
});
