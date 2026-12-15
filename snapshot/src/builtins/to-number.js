// L041-to-number: to_number, format_int. Its row is in DESIGN.md "Leaves".
//
// Both builtins were measured against the real OPA v1.23.0 binary
// (topdown/casts.go builtinToNumber, topdown/strings.go builtinFormatInt):
//
// - to_number(x): a number is returned as itself, text and all; true
//   is 1, false is 0, null is 0. A string is read the way Go's
//   strconv.ParseFloat(s, 64) reads it, but the number OPA returns
//   keeps the string's text verbatim ("-42.0" -> -42.0, "1e3" -> 1e3,
//   "1.500" -> 1.500 — visible through json.marshal, which prints the
//   stored text). A string ParseFloat cannot read at all is the
//   eval_builtin_error `to_number: strconv.ParseFloat: parsing
//   "<s>": invalid syntax`; one whose value overflows a float64
//   ("1e400") is the same error ending `value out of range` (an
//   underflow such as "1e-400" is NOT an error — the text is kept).
//   A string that parses to a NaN or an infinity ("nan", "inf",
//   "-Infinity", any case) is the eval_type_error `to_number:
//   operand 1 must be valid number string but got string`. Any
//   other type is the eval_type_error `to_number: operand 1 must be
//   one of {null, boolean, number, string} but got <type>`.
//   ParseFloat also accepts a few spellings that are not JSON
//   number texts ("+42", "01", "1.", ".5", "1_000", hex floats such
//   as "0x10p2"); OPA stores those verbatim too, in a form its own
//   JSON marshalling rejects, so no converted case can carry them —
//   here they return the exact value in canonical JSON number text
//   ("+42" -> 42, "01" -> 1, "1_000" -> 1000, "0x10p2" -> 64).
// - format_int(x, base) renders the integer part of x (truncated
//   toward zero) in base 2, 8, 10 or 16, digits lowercase, a leading
//   "-" for negatives, "0" for a zero result (never "-0"). How the
//   integer part is taken depends on the operand's text: a pure
//   integer text is exact at any size (18446744073709551617 and
//   2^128+1 render digit-for-digit), while a text with a fraction
//   or an exponent goes through OPA's precision-64 float first (the
//   same parseFloat as L038/L039), so format_int(1e30, 10) is
//   1000000000000000000024696061952 (the float's exact integer),
//   format_int(18446744073709551617.0, 10) is 18446744073709551616,
//   and format_int(0.999999999999999999999999999999, 10) is 1.
//   Operand checks run in position order: operand 1 must be a
//   number, operand 2 must be a number, and only then must operand
//   2's text be one of the integer texts 2, 8, 10, 16 — 16.0 and
//   1.6e1 are both refused with the eval_type_error `format_int:
//   operand 2 must be one of {2, 8, 10, 16}`.
//
// In non-strict mode any of these errors leaves the call undefined;
// that split is the evaluator's, not this file's. Neither name is in
// the evaluator's SIMPLE_BUILTINS stopgap at 45fe1dd, and
// src/modules.js already imports this file, so registration alone is
// reached and no core file is touched.

import { isNumberText, num } from '../core/number.js';
import { builtinError, operandEnumError, operandError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isBoolean, isNumber, isString } from '../core/value.js';
import { parseFloat } from './arith/bigfloat.js';

const BASES = [2n, 8n, 10n, 16n];
const INTEGER_TEXT = /^-?[0-9]+$/;
// The largest float64, doubled at the top: a parsed magnitude at or above
// 2^1024 - 2^970 rounds to an infinity, which ParseFloat reports as a range error.
const FLOAT64_RANGE_LIMIT = (1n << 1024n) - (1n << 970n);

/** Go's %q quoting of `s`, as ParseFloat's error messages carry it (JSON quoting agrees on ordinary strings). */
const goQuote = (s) => JSON.stringify(s);

const syntaxError = (name, s) => builtinError(name, `strconv.ParseFloat: parsing ${goQuote(s)}: invalid syntax`);
const rangeError = (name, s) => builtinError(name, `strconv.ParseFloat: parsing ${goQuote(s)}: value out of range`);

/**
 * Whether every underscore in `s` sits where Go's float-literal syntax allows one: between two digits
 * of the literal (hex digits inside a hex mantissa), or right after a 0x prefix.
 */
function underscoresOk(s) {
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '_') continue;
    const prev = s[i - 1] ?? '';
    const next = s[i + 1] ?? '';
    if (/[0-9a-fA-F]/.test(prev) && /[0-9a-fA-F]/.test(next)) continue;
    if ((prev === 'x' || prev === 'X') && /[0-9a-fA-F]/.test(next)) continue;
    return false;
  }
  return true;
}

/** The canonical JSON number text of the exact decimal value 0.<digits> x 10^point, with sign `neg`. */
function renderDecimal(neg, digitsRaw, point) {
  const digits = digitsRaw.replace(/0+$/, '');
  if (digits === '') return neg ? '-0' : '0';
  let out;
  if (point > -1000 && point <= digits.length + 1000) {
    if (point <= 0) out = `0.${'0'.repeat(-point)}${digits}`;
    else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
    else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  } else {
    const rest = digits.slice(1);
    out = `${digits[0]}${rest === '' ? '' : `.${rest}`}e${point - 1}`;
  }
  return neg ? `-${out}` : out;
}

/** The canonical text of a non-JSON decimal spelling (already underscore-free, DEC-shaped). */
function canonicalDecimal(sign, intPart, fracPart, expPart) {
  const all = (intPart + fracPart).replace(/^0+/, '');
  if (all === '') return sign === '-' ? '-0' : '0';
  // The value is <all as an integer> x 10^(expPart - fracPart.length), i.e. 0.<all> x 10^point below.
  const point = all.length - fracPart.length + (expPart === undefined ? 0 : Number(expPart));
  return renderDecimal(sign === '-', all, point);
}

/** The canonical text of a hex-float spelling (already underscore-free, HEX-shaped). */
function canonicalHex(sign, mantissa, fracDigits, expPart) {
  const m = BigInt(`0x${mantissa}`);
  if (m === 0n) return sign === '-' ? '-0' : '0';
  const k = BigInt(expPart) - 4n * BigInt(fracDigits);
  if (k >= 0n) return renderDecimal(sign === '-', (m << k).toString(), (m << k).toString().length);
  const scaled = (m * 5n ** -k).toString();
  return renderDecimal(sign === '-', scaled, scaled.length + Number(k));
}

const WORD = /^([+-]?)(?:inf(?:inity)?|nan)$/i;
const HEX = /^([+-]?)0[xX](?:([0-9a-fA-F]+)(?:\.([0-9a-fA-F]*))?|\.([0-9a-fA-F]+))[pP]([+-]?[0-9]+)$/;
const DEC = /^([+-]?)(?:([0-9]+)(?:\.([0-9]*))?|\.([0-9]+))(?:[eE]([+-]?[0-9]+))?$/;

function toNumber(name, [v]) {
  if (isNumber(v)) return v;
  if (isBoolean(v)) return num(v ? 1 : 0);
  if (v === null) return num(0);
  if (!isString(v)) throw operandTypeError(name, 1, v, 'null', 'boolean', 'number', 'string');
  if (WORD.test(v)) throw operandError(name, 1, 'must be valid number string but got string');
  if (!underscoresOk(v)) throw syntaxError(name, v);
  const clean = v.replaceAll('_', '');
  const hex = HEX.exec(clean);
  if (hex !== null) {
    const mantissa = (hex[2] ?? '') + (hex[3] ?? '') + (hex[4] ?? '');
    const fracDigits = (hex[3] ?? hex[4] ?? '').length;
    const m = BigInt(`0x${mantissa}`);
    const k = BigInt(hex[5]) - 4n * BigInt(fracDigits);
    const over = k >= 0n ? (m << k) >= FLOAT64_RANGE_LIMIT : m >= (FLOAT64_RANGE_LIMIT << -k);
    if (over) throw rangeError(name, v);
    return num(canonicalHex(hex[1], mantissa, fracDigits, hex[5]));
  }
  const dec = DEC.exec(clean);
  if (dec === null) throw syntaxError(name, v);
  if (!Number.isFinite(Number(clean))) throw rangeError(name, v);
  if (isNumberText(v)) return num(v);
  const intPart = dec[2] ?? '';
  const fracPart = dec[3] ?? dec[4] ?? '';
  return num(canonicalDecimal(dec[1], intPart, fracPart, dec[5]));
}

function formatInt(name, [v, b]) {
  if (!isNumber(v)) throw operandTypeError(name, 1, v, 'number');
  if (!isNumber(b)) throw operandTypeError(name, 2, b, 'number');
  if (!INTEGER_TEXT.test(b.text) || !BASES.includes(BigInt(b.text))) {
    throw operandEnumError(name, 2, '2', '8', '10', '16');
  }
  const base = Number(b.text);
  let mag;
  let neg = false;
  if (INTEGER_TEXT.test(v.text)) {
    const i = BigInt(v.text);
    neg = i < 0n;
    mag = neg ? -i : i;
  } else {
    const f = parseFloat(v.text);
    if (f.m === 0n) return '0';
    mag = f.e >= 0 ? f.m << BigInt(f.e) : f.m >> BigInt(-f.e);
    neg = f.neg && mag !== 0n;
  }
  if (mag === 0n) return '0';
  return (neg ? '-' : '') + mag.toString(base);
}

defineBuiltin('to_number', { fn: (args) => toNumber('to_number', args) });
defineBuiltin('format_int', { fn: (args) => formatInt('format_int', args) });
