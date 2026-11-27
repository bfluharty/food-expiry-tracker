export type BarcodeFormat = 'EAN-8' | 'EAN-13' | 'UPC-A' | 'UPC-E';

export function canonicalBarcode(input: string): string | undefined {
  if (!/^\d+$/.test(input) || ![8, 12, 13, 14].includes(input.length)) return undefined;
  if (!validCheckDigit(input)) return undefined;

  if (input.length === 8) {
    if (input.startsWith('0') || input.startsWith('1')) {
      const upcA = expandUpcE(input);
      return upcA ? `0${upcA}` : input;
    }
    return input;
  }
  if (input.length === 12) return `0${input}`;
  if (input.length === 14) {
    return input.startsWith('0') ? input.slice(1) : input;
  }
  return input;
}

export function validCheckDigit(input: string): boolean {
  if (!/^\d+$/.test(input) || ![8, 12, 13, 14].includes(input.length)) return false;
  if (input.length === 8 && (input.startsWith('0') || input.startsWith('1'))) {
    const expanded = expandUpcE(input);
    if (!expanded) return false;
    const check = Number(input[7]);
    return calculateUpcCheck(expanded) === check;
  }
  const digits = [...input].map(Number);
  const check = digits.pop();
  if (check === undefined) return false;
  const sum = digits.reverse().reduce((total, digit, index) => {
    const weight = index % 2 === 0 ? 3 : 1;
    return total + digit * weight;
  }, 0);
  return (10 - (sum % 10)) % 10 === check;
}

export function expandUpcE(input: string): string | undefined {
  if (!/^[01]\d{7}$/.test(input)) return undefined;
  const ns = input[0];
  const data = input.slice(1, 7);
  const d1 = data[0];
  const d2 = data[1];
  const d3 = data[2];
  const d4 = data[3];
  const d5 = data[4];
  const d6 = data[5];
  let upcA11: string;
  if (d6 === '0' || d6 === '1' || d6 === '2') {
    upcA11 = `${ns}${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  } else if (d6 === '3') {
    upcA11 = `${ns}${d1}${d2}${d3}00000${d4}${d5}`;
  } else if (d6 === '4') {
    upcA11 = `${ns}${d1}${d2}${d3}${d4}00000${d5}`;
  } else {
    upcA11 = `${ns}${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  }
  return upcA11.length === 11 ? `${upcA11}${calculateUpcCheck(upcA11)}` : undefined;
}

function calculateUpcCheck(value: string): number {
  const digits = [...value].map(Number);
  const sum = digits.reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10;
}

export function barcodeVariants(canonical: string): string[] {
  const values = new Set<string>([canonical]);
  if (/^\d{13}$/.test(canonical) && canonical.startsWith('0')) values.add(canonical.slice(1));
  if (/^\d{12}$/.test(canonical)) values.add(`0${canonical}`);
  if (/^\d{13}$/.test(canonical)) values.add(`0${canonical}`);
  if (/^\d{8}$/.test(canonical) && (canonical.startsWith('0') || canonical.startsWith('1'))) values.add(canonical);
  return [...values];
}

export function compareBarcode(left: string, right: string): boolean {
  const strip = (value: string) => value.replace(/^0+(?=\d)/, '');
  return strip(left) === strip(right);
}
