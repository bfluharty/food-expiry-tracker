import { describe, expect, it } from 'vitest';
import { lookupBarcode, type LookupSourceResult } from '../services/aws/src/lookup/handler.js';

describe('Lookup Lambda', () => {
  it('returns an OFF hit and USDA miss', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.nal.usda.gov')) {
        return new Response(JSON.stringify({ foods: [] }), { status: 200 });
      }
      if (url.includes('openfoodfacts.org')) {
        return new Response(JSON.stringify({
          status: 1,
          product: {
            code: '0036000291452',
            product_name: 'Whole Grain Crackers',
            categories_tags: ['en:cereals', 'en:crackers'],
            serving_quantity: 30,
            serving_quantity_unit: 'g',
            nutriments: {
              'energy-kcal_serving': 120,
              'proteins_serving': 0.004
            }
          }
        }), { status: 200 });
      }
      return new Response('', { status: 404 });
    }) as typeof fetch;

    const result = await lookupBarcode('036000291452', 'test-key', fetchImpl);
    expect(result.status).toBe('found');
    expect(result.candidate?.nutrition.source).toBe('off');
    expect(result.sources).toEqual({ usda: 'miss', off: 'hit' });
  });

  it('returns not found only when every source misses', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ foods: [] }), { status: 200 })) as typeof fetch;
    const result = await lookupBarcode('036000291452', 'test-key', fetchImpl);
    expect(result.status).toBe('not_found');
  });

  it('returns retryable error when one source errors and another misses', async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('api.nal.usda.gov')) return new Response('', { status: 429 });
      return new Response(JSON.stringify({ status: 0 }), { status: 200 });
    }) as typeof fetch;
    const result = await lookupBarcode('036000291452', 'test-key', fetchImpl);
    expect(result.status).toBe('error');
    expect(result.sources.usda).toBe('error');
  });

  it('rejects malformed barcode input', async () => {
    await expect(lookupBarcode('123', 'test-key')).rejects.toThrow('Invalid barcode');
  });

  it('exports source status shape for result contracts', () => {
    const source: LookupSourceResult = { status: 'hit', warnings: [] };
    expect(source.status).toBe('hit');
  });
});
