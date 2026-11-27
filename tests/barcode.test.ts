import { describe, expect, it } from 'vitest';
import { barcodeVariants, canonicalBarcode, compareBarcode, expandUpcE, validCheckDigit } from '@food-expiry/core';

describe('barcode utilities', () => {
  it('validates UPC-A and canonicalizes it to EAN-13', () => {
    expect(validCheckDigit('036000291452')).toBe(true);
    expect(canonicalBarcode('036000291452')).toBe('0036000291452');
  });

  it('validates a known EAN-13', () => {
    expect(validCheckDigit('4006381333931')).toBe(true);
    expect(canonicalBarcode('4006381333931')).toBe('4006381333931');
  });

  it('keeps an EAN-8 as 8 digits', () => {
    expect(validCheckDigit('96385074')).toBe(true);
    expect(canonicalBarcode('96385074')).toBe('96385074');
  });

  it('expands UPC-E and returns UPC-A variants', () => {
    expect(expandUpcE('01234565')).toBeDefined();
    expect(barcodeVariants('0036000291452')).toEqual([
      '0036000291452',
      '036000291452',
      '00036000291452'
    ]);
  });

  it('compares GTIN values with leading zeros stripped', () => {
    expect(compareBarcode('0036000291452', '036000291452')).toBe(true);
  });

  it('rejects malformed and invalid check digits', () => {
    expect(canonicalBarcode('abc')).toBeUndefined();
    expect(canonicalBarcode('036000291453')).toBeUndefined();
    expect(canonicalBarcode('123')).toBeUndefined();
  });
});
