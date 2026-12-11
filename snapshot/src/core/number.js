// Rego numbers (DESIGN.md "Values"). OPA's ast.Number is the number's decimal text, and so is a RegoNumber: `text`
// is a JSON number exactly as it was written or computed (`1`, `1.0`, `1e3`, `-0.5`, an integer of 40 digits), never
// rounded to a double. Two numbers are equal when their values are, whatever their texts: 1, 1.0 and 1e0 are one
// value, one object key and one set element. This file is the exact comparison and the canonical key; the arithmetic,
// and the text a computed number prints as, are the arithmetic leaf's.

import { InternalError } from './errors.js';

const NUMBER_TEXT = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/** A Rego number: `text` is its JSON number text. Construct with num(). */
export class RegoNumber {
  constructor(text) {
    if (!isNumberText(text)) throw new InternalError(`not a JSON number: ${String(text)}`);
    this.text = text;
    Object.freeze(this);
  }
}

/** Whether `text` is a JSON number's text. */
export function isNumberText(text) {
  return typeof text === 'string' && NUMBER_TEXT.test(text);
}

/**
 * The RegoNumber of `x`: a JSON number text kept as it is, a bigint, or a finite JS number (an integer as its digits,
 * any other double as JavaScript's shortest text for it).
 */
export function num(x) {
  if (x instanceof RegoNumber) return x;
  if (typeof x === 'bigint') return new RegoNumber(x.toString());
  if (typeof x === 'number') {
    if (!Number.isFinite(x)) throw new InternalError(`no Rego number for ${x}`);
    return new RegoNumber(Object.is(x, -0) ? '0' : String(x));
  }
  return new RegoNumber(x);
}

const decimals = new WeakMap();

/**
 * The exact value of `n` as {sign, digits, exp}: sign -1, 0 or 1; digits its significant digits with no leading or
 * trailing zero ('' for zero); exp a bigint with value = sign x 0.digits x 10^exp.
 */
export function decimalOf(n) {
  const cached = decimals.get(n);
  if (cached !== undefined) return cached;
  const m = /^(-?)([0-9]+)(?:\.([0-9]+))?(?:[eE]([+-]?[0-9]+))?$/.exec(n.text);
  const frac = m[3] ?? '';
  const all = (m[2] + frac).replace(/^0+/, '');
  const significant = all.replace(/0+$/, '');
  let out;
  if (significant === '') out = Object.freeze({ sign: 0, digits: '', exp: 0n });
  else {
    const trailing = BigInt(all.length - significant.length);
    const exp = BigInt(m[4] ?? '0') - BigInt(frac.length) + trailing + BigInt(significant.length);
    out = Object.freeze({ sign: m[1] === '-' ? -1 : 1, digits: significant, exp });
  }
  decimals.set(n, out);
  return out;
}

function compareMagnitude(a, b) {
  if (a.exp !== b.exp) return a.exp < b.exp ? -1 : 1;
  const len = Math.max(a.digits.length, b.digits.length);
  const x = a.digits.padEnd(len, '0');
  const y = b.digits.padEnd(len, '0');
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

/** -1, 0 or 1 as the value of `a` is below, equal to or above the value of `b`, exactly. */
export function compareNumbers(a, b) {
  if (a.text === b.text) return 0;
  const x = decimalOf(a);
  const y = decimalOf(b);
  if (x.sign !== y.sign) return x.sign < y.sign ? -1 : 1;
  if (x.sign === 0) return 0;
  return x.sign * compareMagnitude(x, y);
}

/** The canonical key of `n`'s value: equal values, and only they, share it. */
export function numberKey(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return '0';
  return `${d.sign < 0 ? '-' : ''}0.${d.digits}e${d.exp}`;
}

/** Whether `n` is an integer (1.0 and 1e3 are). */
export function isInteger(n) {
  const d = decimalOf(n);
  return d.sign === 0 || BigInt(d.digits.length) <= d.exp;
}

/** The largest count of digits toBigInt builds: past it a value is out of this program's integer range. */
export const MAX_INTEGER_DIGITS = 100000;

/** `n` as a bigint when it is an integer of at most MAX_INTEGER_DIGITS digits, else null. */
export function toBigInt(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return 0n;
  const zeros = d.exp - BigInt(d.digits.length);
  if (zeros < 0n || d.exp > BigInt(MAX_INTEGER_DIGITS)) return null;
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** zeros;
}

/** `n` as the nearest double (what Go's strconv.ParseFloat reads it as; an overflow is an infinity). */
export function toFloat(n) {
  return Number(n.text);
}
