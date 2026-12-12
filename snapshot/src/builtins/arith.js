// L038-arith: Arithmetic: `+ - * / %` and unary minus, exact over arbitrary-precision numbers, set difference, the
// text of a result. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0 (v1/topdown/arithmetic.go) runs each operation in the narrowest representation that holds the
// operands exactly: an integer of any size (big.Int), then a big.Float. The integer path is exact for
// + - * and %, and for / when the divisor divides the dividend (a zero dividend goes to the float path, whose
// quotient may be -0). Everything else converts each operand with big.Float SetString into a fresh zero
// big.Float — a binary float with a 64-bit mantissa, round-to-nearest-even — computes there, rounds the exact
// result to 64 bits again, and converts back with FloatToNumber: the shortest decimal text that parses back
// to the same float, rendered 'f' for an integer-valued result and 'g' otherwise. This file reproduces that
// machinery with BigInt: no JavaScript double is ever used, since a double's 53 bits print different digits.
//
// minus is also set difference, with OPA's builtinMinus operand errors; unary minus arrives from the parser
// as a call of minus with arguments (0, x). Registering the table entries alone would never be reached while
// the evaluator's stopgap answers these names, so this module also retires the five names from
// SIMPLE_BUILTINS, the L015-compare pattern: from then on the evaluator's builtin-table path calls the
// functions below.

import { decimalOf, num } from '../core/number.js';
import { builtinError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber, isSet, setOf } from '../core/value.js';
import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';

for (const name of ['plus', 'minus', 'mul', 'div', 'rem']) SIMPLE_BUILTINS.delete(name);

// ---------------------------------------------------------------------------
// The exact integer path

/** The exact BigInt of a RegoNumber, or null when it is not an integer (no digit cap, unlike core's toBigInt). */
function toBigIntExact(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return 0n;
  const zeros = d.exp - BigInt(d.digits.length);
  if (zeros < 0n) return null;
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** zeros;
}

// ---------------------------------------------------------------------------
// A 64-bit-mantissa binary float: value = (neg ? -1 : 1) x mant x 2^exp2, with mant in [2^63, 2^64);
// a zero float has mant 0 and keeps its sign (big.Float has a signed zero, and 0 / -1 is -0).

const TWO63 = 1n << 63n;
const TWO64 = 1n << 64n;

const bitLength = (x) => x.toString(2).length;

// floor(log2(num/den)) for positive BigInts num, den.
function floorLog2(num, den) {
  const d = bitLength(num) - bitLength(den);
  if (d >= 0) return num < (den << BigInt(d)) ? d - 1 : d;
  return (num << BigInt(-d)) < den ? d - 1 : d;
}

/** The 64-bit-mantissa float nearest the exact value neg x num/den (num, den positive), ties to even. */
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
  if (q === TWO64) {
    q >>= 1n;
    e += 1;
  }
  return { neg, mant: q, exp2: BigInt(e - 63) };
}

/** big.Float SetString of a RegoNumber's text: the exact decimal, rounded to a 64-bit mantissa. */
function parseFloat(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return { neg: n.text.startsWith('-'), mant: 0n, exp2: 0n };
  const digits = BigInt(d.digits);
  const e10 = d.exp - BigInt(d.digits.length);
  if (e10 >= 0n) return roundToFloat(d.sign < 0, digits * 10n ** e10, 1n);
  return roundToFloat(d.sign < 0, digits, 10n ** (-e10));
}

/** A float's exact value as {neg, num, den} with num, den positive. */
function floatFraction(f) {
  if (f.exp2 >= 0n) return { neg: f.neg, num: f.mant << f.exp2, den: 1n };
  return { neg: f.neg, num: f.mant, den: 1n << (-f.exp2) };
}

function addFloats(a, b, subtract) {
  const bb = subtract ? { ...b, neg: !b.neg } : b;
  const fa = floatFraction(a);
  const fb = floatFraction(bb);
  const left = (fa.neg ? -fa.num : fa.num) * fb.den;
  const right = (fb.neg ? -fb.num : fb.num) * fa.den;
  const sum = left + right;
  if (sum === 0n) {
    // An exact zero is +0, except -0 + -0 (and so -0 - +0), which stays -0.
    const bothZero = a.mant === 0n && b.mant === 0n;
    return { neg: bothZero && fa.neg && fb.neg, mant: 0n, exp2: 0n };
  }
  return roundToFloat(sum < 0n, sum < 0n ? -sum : sum, fa.den * fb.den);
}

function mulFloats(a, b) {
  const neg = a.neg !== b.neg;
  if (a.mant === 0n || b.mant === 0n) return { neg, mant: 0n, exp2: 0n };
  const fa = floatFraction(a);
  const fb = floatFraction(b);
  return roundToFloat(neg, fa.num * fb.num, fa.den * fb.den);
}

function divFloats(a, b) {
  const neg = a.neg !== b.neg;
  if (a.mant === 0n) return { neg, mant: 0n, exp2: 0n };
  const fa = floatFraction(a);
  const fb = floatFraction(b);
  return roundToFloat(neg, fa.num * fb.den, fa.den * fb.num);
}

/** Whether a float's value is an integer (big.Float IsInt). */
function floatIsInt(f) {
  if (f.mant === 0n || f.exp2 >= 0n) return true;
  const t = -f.exp2;
  if (t >= 64n) return false;
  return (f.mant & ((1n << t) - 1n)) === 0n;
}

// ---------------------------------------------------------------------------
// FloatToNumber: the shortest decimal text that parses back to the same float.

// floor(log10(num/den)) for positive BigInts num, den, as a BigInt.
function decimalExponent(num, den) {
  let e = BigInt(num.toString().length - den.toString().length);
  const cmpPow10 = (p) => {
    if (p >= 0n) {
      const r = den * 10n ** p;
      return num < r ? -1 : num > r ? 1 : 0;
    }
    const l = num * 10n ** (-p);
    return l < den ? -1 : l > den ? 1 : 0;
  };
  while (cmpPow10(e) < 0) e -= 1n;
  while (cmpPow10(e + 1n) >= 0) e += 1n;
  return e;
}

/**
 * The shortest digits of a nonzero float: {digits, exp} with value = digits[0].digits[1...] x 10^exp, digits
 * free of trailing zeros, such that the decimal parses (nearest-even, 64-bit mantissa) back to the float.
 * The decimals that parse to a value are the open interval between the midpoints to its neighbours — the
 * spacing below a power of two is half the spacing above it — with an endpoint included iff the mantissa
 * is even. Of the shortest candidates the closest stands; a tie goes to an even last digit.
 */
function shortestDigits(f) {
  const { num, den } = floatFraction(f);
  const spacingAbove = f.exp2 >= 0n ? { n: 1n << f.exp2, d: 1n } : { n: 1n, d: 1n << (-f.exp2) };
  const spacingBelow = f.mant === TWO63 ? { n: spacingAbove.n, d: spacingAbove.d * 2n } : spacingAbove;
  // low = v - spacingBelow/2, high = v + spacingAbove/2, as fractions ln/ld and hn/hd.
  const ln = num * spacingBelow.d * 2n - spacingBelow.n * den;
  const ld = den * spacingBelow.d * 2n;
  const hn = num * spacingAbove.d * 2n + spacingAbove.n * den;
  const hd = den * spacingAbove.d * 2n;
  const inclusive = (f.mant & 1n) === 0n;
  const inInterval = (cn, cd) => {
    const lo = cn * ld - ln * cd;
    if (lo < 0n || (lo === 0n && !inclusive)) return false;
    const hi = cn * hd - hn * cd;
    if (hi > 0n || (hi === 0n && !inclusive)) return false;
    return true;
  };
  const exp = decimalExponent(num, den);
  for (let len = 1; len <= 30; len += 1) {
    const unitExp = exp - BigInt(len) + 1n;
    const unitN = unitExp >= 0n ? 10n ** unitExp : 1n;
    const unitD = unitExp >= 0n ? 1n : 10n ** (-unitExp);
    const d0 = (num * unitD) / (den * unitN);
    const found = [];
    for (const d of [d0, d0 + 1n]) {
      if (inInterval(d * unitN, unitD)) found.push(d);
    }
    if (found.length === 0) continue;
    let chosen = found[0];
    if (found.length === 2) {
      // |c - v| for the two candidates, compared cross-multiplied over the common denominator den x unitD.
      const dist = (d) => {
        const diff = d * unitN * den - num * unitD;
        return diff < 0n ? -diff : diff;
      };
      const dLow = dist(found[0]);
      const dHigh = dist(found[1]);
      if (dHigh < dLow) chosen = found[1];
      else if (dHigh === dLow && (found[1] & 1n) === 0n) chosen = found[1];
    }
    let digits = chosen.toString();
    const firstExp = unitExp + BigInt(digits.length) - 1n;
    digits = digits.replace(/0+$/, '') || '0';
    return { digits, exp: firstExp };
  }
  throw new Error('spec-rego: internal: no shortest text for a float');
}

// The digits in 'f' style: plain decimal, zero-padded, a point only when a fraction part remains.
function fStyle(digits, exp) {
  const len = digits.length;
  if (exp >= BigInt(len) - 1n) return digits + '0'.repeat(Number(exp) - len + 1);
  if (exp >= 0n) {
    const cut = Number(exp) + 1;
    return `${digits.slice(0, cut)}.${digits.slice(cut)}`;
  }
  return `0.${'0'.repeat(Number(-exp) - 1)}${digits}`;
}

/** FloatToNumber(f): 'f' text for an integer-valued float, 'g' text otherwise. */
function floatText(f) {
  if (f.mant === 0n) return f.neg ? '-0' : '0';
  const { digits, exp } = shortestDigits(f);
  let body;
  if (!floatIsInt(f) && (exp < -4n || exp >= 6n)) {
    const mantissa = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
    const sign = exp < 0n ? '-' : '+';
    const magnitude = (exp < 0n ? -exp : exp).toString().padStart(2, '0');
    body = `${mantissa}e${sign}${magnitude}`;
  } else {
    body = fStyle(digits, exp);
  }
  return f.neg ? `-${body}` : body;
}

// ---------------------------------------------------------------------------
// The operations

/** The number `a <op> b` for op one of plus/minus/mul/div/rem; a and b are RegoNumbers. */
function numericOp(op, a, b) {
  const ai = toBigIntExact(a);
  const bi = toBigIntExact(b);
  if (ai !== null && bi !== null) {
    if (op === 'plus') return num(ai + bi);
    if (op === 'minus') return num(ai - bi);
    if (op === 'mul') return num(ai * bi);
    if (op === 'rem') {
      if (bi === 0n) throw builtinError('rem', 'modulo by zero');
      return num(ai % bi);
    }
    // div: an exact quotient only for a nonzero dividend the divisor divides; else the float path.
    if (bi === 0n) throw builtinError('div', 'divide by zero');
    if (ai !== 0n && ai % bi === 0n) return num(ai / bi);
  } else if (op === 'rem') {
    throw builtinError('rem', 'modulo on floating-point number');
  }
  const fa = parseFloat(a);
  const fb = parseFloat(b);
  if (op === 'plus') return num(floatText(addFloats(fa, fb, false)));
  if (op === 'minus') return num(floatText(addFloats(fa, fb, true)));
  if (op === 'mul') return num(floatText(mulFloats(fa, fb)));
  if (fb.mant === 0n) throw builtinError('div', 'divide by zero');
  return num(floatText(divFloats(fa, fb)));
}

function numberOperands(name, a, b) {
  if (!isNumber(a)) throw operandTypeError(name, 1, a, 'number');
  if (!isNumber(b)) throw operandTypeError(name, 2, b, 'number');
}

// add(a, b): the RegoNumber a + b.
export function add(a, b) {
  numberOperands('plus', a, b);
  return numericOp('plus', a, b);
}

// subtract(a, b): the RegoNumber a - b, or the set difference of two sets.
export function subtract(a, b) {
  if (isNumber(a) && isNumber(b)) return numericOp('minus', a, b);
  if (isSet(a) && isSet(b)) return setOf(a.values().filter((v) => !b.has(v)));
  if (!isNumber(a) && !isSet(a)) throw operandTypeError('minus', 1, a, 'number', 'set');
  if (isNumber(b)) throw operandTypeError('minus', 2, b, 'set');
  throw operandTypeError('minus', 2, b, 'number');
}

// multiply(a, b): the RegoNumber a * b.
export function multiply(a, b) {
  numberOperands('mul', a, b);
  return numericOp('mul', a, b);
}

// divide(a, b): the RegoNumber a / b; throws div's errors.
export function divide(a, b) {
  numberOperands('div', a, b);
  return numericOp('div', a, b);
}

defineBuiltin('plus', { fn: ([a, b]) => add(a, b) });
defineBuiltin('minus', { fn: ([a, b]) => subtract(a, b) });
defineBuiltin('mul', { fn: ([a, b]) => multiply(a, b) });
defineBuiltin('div', { fn: ([a, b]) => divide(a, b) });
defineBuiltin('rem', {
  fn: ([a, b]) => {
    numberOperands('rem', a, b);
    return numericOp('rem', a, b);
  },
});
