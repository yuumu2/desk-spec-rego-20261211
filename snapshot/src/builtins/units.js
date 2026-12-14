// L080-units: units.parse, units.parse_bytes. Its row is in DESIGN.md "Leaves".
//
// Everything below was measured against the real OPA v1.23.0 binary, never guessed:
//
// - Both functions first delete every '"' character of the operand (the public
//   units.parse_bytes("\"100TIB\"") case), and units.parse_bytes then lowercases the
//   whole string (Go's strings.ToLower, rune by rune). A ' ' (U+0020 only — a tab or
//   newline does not count) anywhere is the error `spaces not allowed in resource
//   strings`. Every error is an eval_builtin_error whose text carries the builtin's
//   name twice, as OPA's own wrapping produces it: `units.parse: units.parse: ...`.
// - The amount is the longest prefix the scanner consumes: digits, '.', '+' and '-'
//   anywhere, and an 'e'/'E' only when a digit or a sign follows it (so "1e3e5" and
//   "1e+K" leave malformed amounts that fail to parse, "1ee3" leaves the suffix
//   "ee3", and "1e.3" leaves the suffix "e.3"). The rest is the suffix. An empty
//   amount is `no amount provided` / `no byte amount provided`.
// - While scanning, every consumed exponent field whose value reaches 1,000,000 is
//   `exponent too large` (even "0e1000000", even with a bad suffix or a malformed
//   amount). After the amount parses, its value — rounded to a 64-bit-mantissa
//   binary float, Go's big.Float at precision 64 — must keep its binary exponent
//   (mantissa in [0.5, 1)) inside [-100000, 100000], else `exponent too large` too:
//   9.99e30102 passes, 1e30103 fails, 5e-30104 fails, 6e-30104 passes, and a value
//   just under 2^100000 that the rounding carries up to 2^100000 fails. This check
//   fires ahead of the suffix check whenever the amount itself parses; a malformed
//   amount reports the suffix first ("1.5.2XYZ" is a unit error, "1.5.2K" is
//   `could not parse amount to a number` / `could not parse byte amount to a
//   number`).
// - units.parse suffixes: "" is 1, "m" is a milli (see below), a single letter is a
//   power of 1000 (k/K, M, g/G, t/T, p/P, e/E — only m/M differ by case), and a
//   letter plus 'i'/'I' is a power of 1024 (Ki, Mi, Gi, Ti, Pi, Ei, any case). An
//   unrecognized suffix is reported as its first byte followed by the rest
//   lowercased byte-wise ("KB" -> "Kb", "KiB" -> "Kib", "XYZ" -> "Xyz"), with
//   non-ASCII bytes mangled the way Go's byte slicing mangles them (a UTF-8 lead
//   byte separated from its continuations reads as U+FFFD per byte).
// - units.parse_bytes suffixes (of the lowercased string): "", a letter, a letter
//   plus 'b' (powers of 1000), a letter plus 'i' or 'ib' (powers of 1024), for
//   k/m/g/t/p/e. An unrecognized suffix is reported as it stands.
// - units.parse computes exactly (arbitrary-precision decimal): the amount times
//   the multiplier, printed as an integer when the value is one, else with exactly
//   ten digits after the point, rounded half away from zero (big.Rat.FloatString(10)
//   style: "0.00000000005" -> "0.0000000001", "1000m" -> "1.0000000000"). The one
//   exception is the milli multiplier, which is the float64 nearest 0.001 taken as
//   its exact dyadic value (1152921504606847/2^60), so "1e30m" is
//   1000000000000000020816681711.7216851329, not 10^27.
// - units.parse_bytes computes in big.Float precision 64 throughout: the amount
//   is rounded to a 64-bit mantissa, multiplied by the (exact) multiplier and
//   rounded again, and the result is truncated toward zero to an integer
//   ("1.9" -> 1, "-1.9" -> -1, "0.9999999999999999999999999KiB" -> 1024, and the
//   30-digit integer 999999999999999999999999999999 -> 1000000000000000000024696061952).
// - Neither name is in the evaluator's SIMPLE_BUILTINS stopgap, so registration
//   alone is reached — no core file is touched. The operand must be a string
//   (eval_type_error via operandOf); in non-strict mode a failed parse leaves the
//   call undefined, as usual.

import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

/** Throws the eval_builtin_error of `name` whose text OPA doubles: `name: name: detail`. */
function fail(name, detail) {
  throw builtinError(name, `${name}: ${detail}`);
}

const isDigit = (c) => c >= '0' && c <= '9';
const asciiLower = (c) => (c >= 'A' && c <= 'Z' ? c.toLowerCase() : c);

// ---------------------------------------------------------------------------
// Go's strings.ToLower, as units.parse_bytes applies it to the whole operand:
// rune by rune, a rune whose lower case is not a single rune stays as it is.

function lowerGoString(s) {
  let out = '';
  for (const ch of s) {
    if (ch >= 'A' && ch <= 'Z') {
      out += ch.toLowerCase();
    } else if (ch.codePointAt(0) < 0x80) {
      out += ch;
    } else {
      const lowered = ch.toLowerCase();
      out += [...lowered].length === 1 ? lowered : ch;
    }
  }
  return out;
}

/** The UTF-8 bytes of `s` (input strings are clean Unicode; see core/json.js). */
function utf8Bytes(s) {
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    const cp = s.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

/**
 * One rune from `bytes` at `i`, Go's utf8.DecodeRune: [codePoint, size]; an invalid
 * encoding is [0xFFFD, 1] — a bad lead byte, a missing or out-of-range continuation
 * (the second byte's range narrows for E0/ED/F0/F4), or a truncated sequence.
 */
function decodeRune(bytes, i) {
  const b0 = bytes[i];
  if (b0 < 0x80) return [b0, 1];
  let lo = 0x80;
  let hi = 0xbf;
  let size = 0;
  if (b0 >= 0xc2 && b0 < 0xe0) size = 2;
  else if (b0 === 0xe0) { size = 3; lo = 0xa0; }
  else if (b0 > 0xe0 && b0 < 0xed) size = 3;
  else if (b0 === 0xed) { size = 3; hi = 0x9f; }
  else if (b0 > 0xed && b0 < 0xf0) size = 3;
  else if (b0 === 0xf0) { size = 4; lo = 0x90; }
  else if (b0 > 0xf0 && b0 < 0xf4) size = 4;
  else if (b0 === 0xf4) { size = 4; hi = 0x8f; }
  else return [0xfffd, 1];
  if (i + size > bytes.length) return [0xfffd, 1];
  const b1 = bytes[i + 1];
  if (b1 < lo || b1 > hi) return [0xfffd, 1];
  for (let j = 2; j < size; j += 1) {
    const bj = bytes[i + j];
    if (bj < 0x80 || bj > 0xbf) return [0xfffd, 1];
  }
  let cp = size === 2 ? b0 & 0x1f : size === 3 ? b0 & 0x0f : b0 & 0x07;
  for (let j = 1; j < size; j += 1) cp = (cp << 6) | (bytes[i + j] & 0x3f);
  return [cp, size];
}

function pushUtf8(out, cp) {
  if (cp < 0x80) out.push(cp);
  else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
  else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
}

/** Go's strings.ToLower over a byte string: runes lowercased, an invalid byte becomes U+FFFD. */
function lowerGoBytes(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length;) {
    const [cp, size] = decodeRune(bytes, i);
    i += size;
    if (cp < 0x80) {
      out.push(cp >= 0x41 && cp <= 0x5a ? cp + 0x20 : cp);
    } else if (cp === 0xfffd && size === 1 && bytes[i - 1] >= 0x80) {
      pushUtf8(out, 0xfffd);
    } else {
      const ch = String.fromCodePoint(cp);
      const lowered = ch.toLowerCase();
      pushUtf8(out, [...lowered].length === 1 ? lowered.codePointAt(0) : cp);
    }
  }
  return out;
}

/** Decodes UTF-8 bytes to a string, one U+FFFD per invalid byte (the way Go's JSON encoding shows them). */
function utf8DecodeReplace(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const [cp, size] = decodeRune(bytes, i);
    if (cp === 0xfffd && size === 1 && bytes[i] >= 0x80) {
      out += '�';
      i += 1;
    } else {
      out += String.fromCodePoint(cp);
      i += size;
    }
  }
  return out;
}

/**
 * How units.parse names an unrecognized suffix: its first byte as it stands, the
 * remaining bytes lowercased (Go's `suffix[:1] + strings.ToLower(suffix[1:])`).
 */
function displayUnit(suffix) {
  const bytes = utf8Bytes(suffix);
  if (bytes.length === 0) return '';
  return utf8DecodeReplace([bytes[0], ...lowerGoBytes(bytes.slice(1))]);
}

// ---------------------------------------------------------------------------
// The amount scanner and the exact decimal amount.
//
// An exact decimal is {neg, coeff, exp10}: value = (neg ? -1 : 1) x coeff x 10^exp10,
// coeff a non-negative BigInt. A fraction is {neg, num, den} with num >= 0, den > 0.

/**
 * Splits `s` into the amount candidate and the suffix. Digits, '.', '+' and '-'
 * are consumed anywhere; an 'e'/'E' is consumed only when a digit or a sign
 * follows it, and the digits of each consumed exponent are collected in `fields`.
 */
function scan(s) {
  const fields = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (isDigit(c) || c === '.' || c === '+' || c === '-') {
      i += 1;
    } else if (c === 'e' || c === 'E') {
      const next = s[i + 1];
      if (next === undefined || !(isDigit(next) || next === '+' || next === '-')) break;
      let j = i + 1;
      if (s[j] === '+' || s[j] === '-') j += 1;
      const start = j;
      while (j < s.length && isDigit(s[j])) j += 1;
      if (j > start) fields.push(s.slice(start, j));
      i = j;
    } else {
      break;
    }
  }
  return { candidate: s.slice(0, i), suffix: s.slice(i), fields };
}

const AMOUNT = /^([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?$/;

/** The exact decimal of a scanned candidate, or null when it is not a decimal number. */
function parseAmount(candidate) {
  const m = AMOUNT.exec(candidate);
  if (m === null) return null;
  const intDigits = m[2] ?? '';
  const fracDigits = m[3] ?? m[4] ?? '';
  const coeff = BigInt((intDigits + fracDigits) || '0');
  let exp10 = -BigInt(fracDigits.length);
  if (m[5] !== undefined) {
    const field = m[5];
    const sign = field.startsWith('-') ? -1n : 1n;
    const digits = field.replace(/^[+-]/, '').replace(/^0+/, '');
    exp10 += sign * BigInt(digits === '' ? '0' : digits);
  }
  return { neg: m[1] === '-', coeff, exp10 };
}

/** An exact decimal as a fraction {neg, num, den}. */
function fractionOf({ neg, coeff, exp10 }) {
  if (exp10 >= 0n) return { neg, num: coeff * 10n ** exp10, den: 1n };
  return { neg, num: coeff, den: 10n ** (-exp10) };
}

// ---------------------------------------------------------------------------
// A 64-bit-mantissa binary float (Go's big.Float at precision 64), as in
// L038-arith: {neg, mant, exp2} with value = mant x 2^exp2, mant in [2^63, 2^64);
// a zero float has mant 0.

const bitLength = (x) => x.toString(2).length;

// floor(log2(num/den)) for positive BigInts num, den.
function floorLog2(num, den) {
  const d = bitLength(num) - bitLength(den);
  if (d >= 0) return num < (den << BigInt(d)) ? d - 1 : d;
  return (num << BigInt(-d)) < den ? d - 1 : d;
}

/** The 64-bit-mantissa float nearest the exact value (neg ? -1 : 1) x num/den, ties to even. */
function roundToFloat(neg, num, den) {
  if (num === 0n) return { neg, mant: 0n, exp2: 0n };
  let e = floorLog2(num, den);
  const shift = e - 63;
  let dividend;
  let divisor;
  if (shift >= 0) {
    dividend = num;
    divisor = den << BigInt(shift);
  } else {
    dividend = num << BigInt(-shift);
    divisor = den;
  }
  let q = dividend / divisor;
  const r = dividend % divisor;
  const twice = r * 2n;
  if (twice > divisor || (twice === divisor && (q & 1n) === 1n)) q += 1n;
  if (q === (1n << 64n)) {
    q >>= 1n;
    e += 1;
  }
  return { neg, mant: q, exp2: BigInt(e - 63) };
}

/**
 * The `exponent too large` bound on an amount: its precision-64 float's binary
 * exponent (mantissa in [0.5, 1), so exp2 + 64) must lie in [-100000, 100000].
 */
function checkExponentBound(name, amount) {
  const { num, den } = fractionOf(amount);
  const f = roundToFloat(amount.neg, num, den);
  if (f.mant === 0n) return;
  const exp = f.exp2 + 64n;
  if (exp > 100000n || exp < -100000n) fail(name, 'exponent too large');
}

// ---------------------------------------------------------------------------
// Suffixes. The power index of a letter: k = 1, m = 2, g = 3, t = 4, p = 5, e = 6
// (powers of 1000 for a decimal suffix, of 1024 for a binary one).

const POWER_INDEX = { k: 1, m: 2, g: 3, t: 4, p: 5, e: 6 };

/** units.parse's multiplier for `suffix`: {int} an exact integer, {milli}, or null. */
function parseMultiplier(suffix) {
  if (suffix === '') return { int: 1n };
  if (suffix === 'm') return { milli: true };
  if (suffix.length === 1) {
    const idx = POWER_INDEX[asciiLower(suffix)];
    return idx === undefined ? null : { int: 1000n ** BigInt(idx) };
  }
  if (suffix.length === 2 && (suffix[1] === 'i' || suffix[1] === 'I')) {
    const idx = POWER_INDEX[asciiLower(suffix[0])];
    return idx === undefined ? null : { int: 1024n ** BigInt(idx) };
  }
  return null;
}

/** units.parse_bytes' multiplier for the (already lowercased) `suffix`: a BigInt or null. */
function parseBytesMultiplier(suffix) {
  const idx = POWER_INDEX[suffix[0]];
  if (idx === undefined) return suffix === '' ? 1n : null;
  if (suffix.length === 1) return 1000n ** BigInt(idx);
  if (suffix.length === 2 && suffix[1] === 'b') return 1000n ** BigInt(idx);
  if (suffix.length === 2 && suffix[1] === 'i') return 1024n ** BigInt(idx);
  if (suffix.length === 3 && suffix[1] === 'i' && suffix[2] === 'b') return 1024n ** BigInt(idx);
  return null;
}

// The float64 nearest 0.001 as its exact dyadic value, the milli multiplier.
const MILLI_NUM = 1152921504606847n;
const MILLI_DEN = 1152921504606846976n; // 2^60

/**
 * units.parse's result text: an integer when the value is one, else the value
 * with exactly ten digits after the point, rounded half away from zero.
 */
function formatParsed({ neg, num, den }) {
  if (num === 0n) return '0';
  const sign = neg ? '-' : '';
  if (num % den === 0n) return sign + (num / den).toString();
  const scaled = num * 10000000000n;
  let q = scaled / den;
  const r = scaled % den;
  if (r * 2n >= den) q += 1n;
  const digits = q.toString().padStart(11, '0');
  return `${sign}${digits.slice(0, -10)}.${digits.slice(-10)}`;
}

/** units.parse_bytes' result: the precision-64 product, truncated toward zero. */
function bytesValue(amount, multiplier) {
  const { num, den } = fractionOf(amount);
  const f = roundToFloat(amount.neg, num, den);
  if (f.mant === 0n) return 0n;
  const product = f.exp2 >= 0n
    ? roundToFloat(f.neg, (f.mant * multiplier) << f.exp2, 1n)
    : roundToFloat(f.neg, f.mant * multiplier, 1n << (-f.exp2));
  if (product.mant === 0n) return 0n;
  const magnitude = product.exp2 >= 0n
    ? product.mant << product.exp2
    : product.mant >> (-product.exp2);
  return product.neg ? -magnitude : magnitude;
}

/**
 * The shared front half of both builtins: quote removal, the byte variant's
 * lowercasing, the spaces check, the scan, and every error in OPA's order —
 * a raw exponent field of 1,000,000 or more first, then the amount's exponent
 * bound (when the amount parses), then the suffix, then the amount's grammar.
 * Returns {amount, suffix}.
 */
function frontHalf(name, raw, isBytes) {
  let s = raw.replaceAll('"', '');
  if (isBytes) s = lowerGoString(s);
  if (s.includes(' ')) fail(name, 'spaces not allowed in resource strings');
  const { candidate, suffix, fields } = scan(s);
  if (candidate === '') fail(name, isBytes ? 'no byte amount provided' : 'no amount provided');
  for (const field of fields) {
    if (field.replace(/^0+/, '').length > 6) fail(name, 'exponent too large');
  }
  const amount = parseAmount(candidate);
  if (amount !== null && amount.coeff !== 0n) checkExponentBound(name, amount);
  return { amount, suffix };
}

function unitsParse(raw) {
  const name = 'units.parse';
  const s = operandOf(name, 1, raw, 'string');
  const { amount, suffix } = frontHalf(name, s, false);
  const mult = parseMultiplier(suffix);
  if (mult === null) fail(name, `unit ${displayUnit(suffix)} not recognized`);
  if (amount === null) fail(name, 'could not parse amount to a number');
  const f = fractionOf(amount);
  if (mult.milli === true) {
    return num(formatParsed({ neg: f.neg, num: f.num * MILLI_NUM, den: f.den * MILLI_DEN }));
  }
  return num(formatParsed({ neg: f.neg, num: f.num * mult.int, den: f.den }));
}

function unitsParseBytes(raw) {
  const name = 'units.parse_bytes';
  const s = operandOf(name, 1, raw, 'string');
  const { amount, suffix } = frontHalf(name, s, true);
  const mult = parseBytesMultiplier(suffix);
  if (mult === null) fail(name, `byte unit ${suffix} not recognized`);
  if (amount === null) fail(name, 'could not parse byte amount to a number');
  return num(bytesValue(amount, mult));
}

defineBuiltin('units.parse', { fn: ([s]) => unitsParse(s) });
defineBuiltin('units.parse_bytes', { fn: ([s]) => unitsParseBytes(s) });
