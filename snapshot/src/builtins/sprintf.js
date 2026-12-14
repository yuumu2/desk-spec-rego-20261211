// L061-sprintf: sprintf: Go's fmt verbs, flags, width and precision over Rego values. Its row is in DESIGN.md
// "Leaves".
//
// OPA v1.23.0's sprintf (topdown's builtinSprintf) converts each element of the argument array to a Go value and
// then calls Go's fmt.Sprintf with the format string untouched; this leaf reproduces both steps exactly, as
// measured against the real binary (see outcomes/L061-sprintf.md for the measured points):
//
//   - a Rego string stays a Go string;
//   - a Rego number whose text is plain digits becomes a Go int64 when it fits in int64, else a *big.Int; any
//     other number text goes through strconv.ParseFloat — a finite result is a float64 (an underflow to zero
//     included), an overflow (which ParseFloat reports with an infinite result) falls back to the number's text
//     as a Go string (`2e308`, `1e400`);
//   - every other value (boolean, null, array, object, set) becomes a Go string holding the value's Rego text
//     (core/text.js textOf: `true`, `null`, `[1, "a"]`, `{"a": 1}`, `{1, 2}`, `set()`).
//
// The formatting below is Go's fmt (fmt/print.go) for exactly those four Go types — int64, *big.Int (which
// formats itself through its own Format method, so it accepts %s and %+v where an int64 is a bad verb, and
// answers %!verb(big.Int=…) for verbs it does not implement), float64 and string — plus fmt's own error texts:
// %!verb(type=value), %!verb(MISSING), %!verb(BADINDEX), %!(NOVERB), %!(BADWIDTH), %!(BADPREC) and the trailing
// %!(EXTRA type=value, …) (where a big.Int names its type *big.Int). A `*` width or precision must come from an
// int64 argument of magnitude at most 1,000,000, and a negative `*` precision is a BADPREC; fmt's argument
// indexing (%[n], *[n] in the verb's position) follows Go's argNumber rules, and once any explicit index is used
// the EXTRA trailer is suppressed.
//
// Floats are formatted from the double's exact value: %e/%f/%g with an explicit precision round the exact binary
// value (ties to even, as Go's strconv does), the shortest forms (%v, %g without precision) use the same digits
// JavaScript's shortest text for the double carries, and %x is Go's hex-float form over the exact mantissa bits.

import { defineBuiltin } from '../core/registry.js';
import { operandTypeError } from '../core/operands.js';
import { quote, textOf } from '../core/text.js';
import { isArray, isNumber, isString } from '../core/value.js';

// ---------------------------------------------------------------------------
// Conversion of a Rego value to the Go value fmt.Sprintf would receive.
// A converted value is { t: 'i', v: bigint } (int64), { t: 'b', v: bigint } (*big.Int),
// { t: 'f', v: number } (float64) or { t: 's', v: string } (string).
// ---------------------------------------------------------------------------

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

function convert(value) {
  if (isString(value)) return { t: 's', v: value };
  if (isNumber(value)) {
    const text = value.text;
    if (/^-?[0-9]+$/.test(text)) {
      const bi = BigInt(text);
      return bi >= INT64_MIN && bi <= INT64_MAX ? { t: 'i', v: bi } : { t: 'b', v: bi };
    }
    const f = Number(text);
    if (Number.isFinite(f)) return { t: 'f', v: f };
    return { t: 's', v: text };
  }
  return { t: 's', v: textOf(value) };
}

const TYPE_NAMES = { i: 'int64', f: 'float64', s: 'string', b: 'big.Int' };

// ---------------------------------------------------------------------------
// Small helpers: runes, UTF-8 bytes, padding.
// ---------------------------------------------------------------------------

const runesOf = (s) => [...s];
const runeLen = (s) => [...s].length;
const utf8 = new TextEncoder();

// Go's pad: spaces, or zeroes when the zero flag is set and the value is not left-justified. The count is in
// runes. Zero padding of a composite body (sign, prefix) is the caller's business; padZeroWhole pads the whole
// body (fmt's padString, used for strings, characters and byte hex).
function pad(body, st, zeroWhole = false) {
  if (!st.widPresent) return body;
  const missing = st.wid - runeLen(body);
  if (missing <= 0) return body;
  if (st.minus) return body + ' '.repeat(missing);
  if (st.zero && zeroWhole) return '0'.repeat(missing) + body;
  return ' '.repeat(missing) + body;
}

// Padding of a signed/prefixed body: zeroes go after the sign and the base prefix, spaces before everything.
// With a base prefix and the zero flag, fmt's integer layout counts only the sign and the digits against the
// width, so the finished body is longer than the width by the prefix's length (%#08x of 255 is '0x000000ff').
function padNumber(sign, prefix, digits, st) {
  const body = sign + prefix + digits;
  if (!st.widPresent) return body;
  if (st.minus) {
    const missing = st.wid - body.length;
    return missing > 0 ? body + ' '.repeat(missing) : body;
  }
  if (st.zero && !st.precPresent && prefix !== '') {
    const missing = st.wid - sign.length - digits.length;
    return missing > 0 ? sign + prefix + '0'.repeat(missing) + digits : body;
  }
  const missing = st.wid - body.length;
  if (missing <= 0) return body;
  if (st.zero && !st.precPresent) return sign + prefix + '0'.repeat(missing) + digits;
  return ' '.repeat(missing) + body;
}

// ---------------------------------------------------------------------------
// Go quoting (strconv.Quote / QuoteToASCII / QuoteRune), for %q, %#v and %#q.
// core/text.js quote() is already strconv.Quote; the ASCII variant and the rune form live here.
// ---------------------------------------------------------------------------

const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u;
const SHORT_ESCAPES = { 7: '\\a', 8: '\\b', 9: '\\t', 10: '\\n', 11: '\\v', 12: '\\f', 13: '\\r' };
const hexN = (n, w) => n.toString(16).padStart(w, '0');

function escapeRune(cp, ch, asciiOnly, quoteChar) {
  if (cp === 0x22 && quoteChar !== 0x27) return '\\"';
  if (cp === 0x27 && quoteChar === 0x27) return "\\'";
  if (cp === 0x5c) return '\\\\';
  if (SHORT_ESCAPES[cp] !== undefined) return SHORT_ESCAPES[cp];
  if (cp === 0x20 || (cp > 0x20 && cp < 0x7f)) return ch;
  if (!asciiOnly && PRINTABLE.test(ch)) return ch;
  if (cp < 0x80) return `\\x${hexN(cp, 2)}`;
  if (cp < 0x800) return asciiOnly || !PRINTABLE.test(ch) ? `\\u${hexN(cp, 4)}` : ch;
  if (cp > 0xffff) return asciiOnly || !PRINTABLE.test(ch) ? `\\U${hexN(cp, 8)}` : ch;
  return asciiOnly || !PRINTABLE.test(ch) ? `\\u${hexN(cp, 4)}` : ch;
}

function quoteAscii(s) {
  let out = '"';
  for (const ch of s) out += escapeRune(ch.codePointAt(0), ch, true, 0x22);
  return `${out}"`;
}

// strconv.CanBackquote: no backquote, no carriage return, no control character other than \t, no DEL.
function canBackquote(s) {
  for (const ch of s) {
    const cp = ch.codePointAt(0);
    if (ch === '`' || ch === '\r' || cp === 0x7f) return false;
    if (cp < 0x20 && ch !== '\t') return false;
  }
  return true;
}

function quoteString(s, st) {
  if (st.sharp && canBackquote(s)) return `\`${s}\``;
  return st.plus ? quoteAscii(s) : quote(s);
}

// strconv.QuoteRune for an int64 argument of %q; an out-of-range or surrogate value quotes U+FFFD.
function quoteRuneArg(v, st) {
  let cp = v >= 0n && v <= 0x10ffffn ? Number(v) : 0xfffd;
  if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
  const ch = String.fromCodePoint(cp);
  return `'${escapeRune(cp, ch, st.plus, 0x27)}'`;
}

// ---------------------------------------------------------------------------
// Integers (int64 and *big.Int share fmt's integer layout; big.Int's own Format differs only in which verbs
// it accepts and in its sign treatment of %v, both handled by the callers).
// ---------------------------------------------------------------------------

function integerDigits(mag, base, upper) {
  const d = mag.toString(base);
  return upper ? d.toUpperCase() : d;
}

// The body of an integer in base 2/8/10/16, with sign, base prefix and precision applied, padded per st.
// verb is the effective verb ('d', 'b', 'o', 'O', 'x', 'X', or 'v' meaning 'd').
function formatInteger(mag, neg, verb, st, plusApplies) {
  const base = verb === 'b' ? 2 : verb === 'o' || verb === 'O' ? 8 : verb === 'x' || verb === 'X' ? 16 : 10;
  const upper = verb === 'X';
  let digits = integerDigits(mag, base, upper);
  if (st.precPresent) {
    if (mag === 0n && st.prec === 0) digits = '';
    else digits = digits.padStart(st.prec, '0');
  }
  let prefix = '';
  if (st.sharp) {
    if (base === 16 && digits !== '') prefix = upper ? '0X' : '0x';
    else if (base === 8 && digits !== '' && digits[0] !== '0') digits = `0${digits}`;
  }
  if (verb === 'O' && digits !== '') prefix = '0o';
  // A zero value at precision zero has no digits at all, and fmt drops its sign with them.
  const sign = digits === '' ? '' : neg ? '-' : plusApplies && st.plus ? '+' : st.space ? ' ' : '';
  return padNumber(sign, prefix, digits, st);
}

// %c: the character of the code point, U+FFFD when the value is not a valid code point.
function formatChar(v, st) {
  const ok = v >= 0n && v <= 0x10ffffn && !(v >= 0xd800n && v <= 0xdfffn);
  const ch = ok ? String.fromCodePoint(Number(v)) : '\ufffd';
  return pad(ch, st, true);
}

// %U: 'U+' and the value as an unsigned 64-bit integer in hex, at least four digits; with '#', the quoted
// character follows when the value is a printable code point.
function formatUnicode(v, st) {
  const mag = BigInt.asUintN(64, v);
  let digits = mag.toString(16).toUpperCase();
  digits = digits.padStart(st.precPresent ? Math.max(4, st.prec) : 4, '0');
  let body = `U+${digits}`;
  if (st.sharp && v >= 0n && v <= 0x10ffffn && !(v >= 0xd800n && v <= 0xdfffn)) {
    const ch = String.fromCodePoint(Number(v));
    if (PRINTABLE.test(ch) || ch === ' ') body += ` '${ch}'`;
  }
  if (!st.widPresent) return body;
  const missing = st.wid - runeLen(body);
  if (missing <= 0) return body;
  return st.minus ? body + ' '.repeat(missing) : ' '.repeat(missing) + body;
}

// ---------------------------------------------------------------------------
// Floats. A decimal is { digits, dp }: value = int(digits) * 10^(dp - digits.length), digits with no trailing
// zero. doubleExact reads the double's exact value; doubleShortest reads the digits of JavaScript's shortest
// round-trip text, which are Go's shortest digits too.
// ---------------------------------------------------------------------------

const floatView = new DataView(new ArrayBuffer(8));

function splitDouble(f) {
  floatView.setFloat64(0, f);
  const hi = floatView.getUint32(0);
  const lo = floatView.getUint32(4);
  const expBits = (hi >>> 20) & 0x7ff;
  let m = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e;
  if (expBits === 0) e = -1074;
  else {
    m |= 1n << 52n;
    e = expBits - 1075;
  }
  return { m, e };
}

function decimalOfDigits(digits, dp) {
  const trimmed = digits.replace(/0+$/, '');
  return trimmed === '' ? { digits: '0', dp: 1 } : { digits: trimmed, dp };
}

function doubleExact(f) {
  if (f === 0) return { digits: '0', dp: 1 };
  const { m, e } = splitDouble(f);
  if (e >= 0) {
    const digits = (m << BigInt(e)).toString();
    return decimalOfDigits(digits, digits.length);
  }
  const digits = (m * 5n ** BigInt(-e)).toString();
  return decimalOfDigits(digits, digits.length + e);
}

function doubleShortest(f) {
  const s = String(Math.abs(f));
  let mant = s;
  let exp = 0;
  const ei = s.indexOf('e');
  if (ei >= 0) {
    mant = s.slice(0, ei);
    exp = parseInt(s.slice(ei + 1), 10);
  }
  const di = mant.indexOf('.');
  let digits;
  let dp;
  if (di >= 0) {
    digits = mant.slice(0, di) + mant.slice(di + 1);
    dp = di + exp;
  } else {
    digits = mant;
    dp = mant.length + exp;
  }
  const lead = digits.match(/^0*/)[0].length;
  digits = digits.slice(lead);
  return decimalOfDigits(digits, dp - lead);
}

// Round { digits, dp } to `keep` significant digits, ties to even over the exact digits.
function roundSig({ digits, dp }, keep) {
  if (keep <= 0) {
    // Rounding to no significant digit: the value goes to zero unless its first digit is past the tie point.
    if (digits === '0') return { digits: '0', dp: 1 };
    const first = digits[0];
    const up = first > '5' || (first === '5' && /[1-9]/.test(digits.slice(1)));
    return up ? { digits: '1', dp: dp - digits.length + 1 + (keep === 0 ? 0 : 0) } : { digits: '0', dp: 1 };
  }
  if (digits.length <= keep) return { digits, dp };
  const kept = digits.slice(0, keep);
  const rest = digits.slice(keep);
  let up;
  if (rest[0] > '5') up = true;
  else if (rest[0] < '5') up = false;
  else if (/[1-9]/.test(rest.slice(1))) up = true;
  else up = (kept.charCodeAt(keep - 1) - 48) % 2 === 1;
  if (!up) return { digits: kept, dp };
  const arr = kept.split('');
  let i = arr.length - 1;
  while (i >= 0 && arr[i] === '9') {
    arr[i] = '0';
    i -= 1;
  }
  if (i < 0) return { digits: '1', dp: dp + 1 };
  arr[i] = String.fromCharCode(arr[i].charCodeAt(0) + 1);
  return { digits: arr.join(''), dp };
}

// The unsigned 'f' body of the exact decimal rounded to `prec` fraction digits.
function fmtF(exact, prec, sharp) {
  let r;
  if (exact.digits === '0') r = { digits: '0', dp: 1 };
  else if (exact.dp + prec < 0) r = { digits: '0', dp: 1 };
  else if (exact.dp + prec === 0) {
    // The leading digit sits exactly one place below the last kept place: rounding is over 0.digits.
    const rr = roundSig({ digits: exact.digits, dp: exact.dp + 1 }, 0 + 0) ;
    r = rr.digits === '0' ? { digits: '0', dp: 1 } : { digits: '1', dp: 1 - prec };
  } else r = roundSig(exact, exact.dp + prec);
  const { digits, dp } = r;
  const intPart = dp <= 0 ? '0' : digits.slice(0, dp).padEnd(dp, '0');
  let frac = '';
  for (let i = 0; i < prec; i += 1) {
    const idx = dp + i;
    frac += idx >= 0 && idx < digits.length ? digits[idx] : '0';
  }
  if (prec === 0) return sharp ? `${intPart}.` : intPart;
  return `${intPart}.${frac}`;
}

// The unsigned 'e' body of the exact decimal rounded to prec+1 significant digits.
function fmtE(exact, prec, upper, sharp) {
  const r = exact.digits === '0' ? { digits: '0', dp: 1 } : roundSig(exact, prec + 1);
  const digits = r.digits.padEnd(prec + 1, '0');
  let body = digits[0];
  if (prec > 0) body += `.${digits.slice(1, prec + 1)}`;
  else if (sharp) body += '.';
  const exp = r.digits === '0' && exact.digits === '0' ? 0 : r.dp - 1;
  const es = `${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  return body + (upper ? 'E' : 'e') + es;
}

// The unsigned 'g' body. prec -1 is the shortest form (fmt's %v and a bare %g): the form is 'e' when the
// decimal exponent is below -4 or at least 6. An explicit precision is a count of significant digits (0 means
// 1), trailing zeroes are dropped unless '#', and '#' with no precision keeps six significant digits.
function fmtG(exact, shortest, prec, upper, sharp) {
  let digits;
  let dp;
  let sig;
  if (prec < 0 && !sharp) {
    ({ digits, dp } = shortest);
    sig = 6;
  } else if (prec < 0) {
    // %#g with no precision: the shortest digits, but at least six significant digits in all.
    ({ digits, dp } = shortest);
    sig = Math.max(6, digits.length);
  } else {
    const p = prec === 0 ? 1 : prec;
    const r = exact.digits === '0' ? { digits: '0', dp: 1 } : roundSig(exact, p);
    digits = r.digits;
    dp = r.dp;
    sig = p;
    if (!sharp) digits = digits.replace(/0+$/, '') || '0';
  }
  const exp = digits === '0' ? 0 : dp - 1;
  if (exp < -4 || exp >= sig) {
    // 'e' form with sig-1 fraction digits at most (fewer when trailing zeroes were dropped).
    let frac = digits.slice(1);
    if (sharp) frac = frac.padEnd(sig - 1, '0');
    let body = digits[0];
    if (frac.length > 0) body += `.${frac}`;
    else if (sharp) body += '.';
    const es = `${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
    return body + (upper ? 'E' : 'e') + es;
  }
  const intPart = dp <= 0 ? '0' : digits.slice(0, dp).padEnd(dp, '0');
  let frac = '';
  if (dp < 0) frac = '0'.repeat(-dp) + digits;
  else for (let i = 0; dp + i < digits.length; i += 1) frac += digits[dp + i];
  if (sharp) {
    const want = sig - dp;
    if (want > 0) frac = frac.padEnd(want, '0');
  }
  if (frac.length > 0) return `${intPart}.${frac}`;
  return sharp ? `${intPart}.` : intPart;
}

// The unsigned hex-float body of Go's %x/%X: 0x<leading>.<fraction>p<exp>, the fraction the exact mantissa
// bits in hex. With no precision the fraction is the shortest exact one; '#' on %x (not %X) raises a short
// fraction to at least four digits.
function fmtXFloat(f, upper, st) {
  const pre = upper ? '0X' : '0x';
  const pe = upper ? 'P' : 'p';
  if (f === 0) {
    let prec = st.precPresent ? st.prec : 0;
    if (!st.precPresent && st.sharp && !upper) prec = 4;
    const frac = prec > 0 ? `.${'0'.repeat(prec)}` : st.sharp && st.precPresent && st.prec === 0 ? '.' : '';
    return `${pre}0${frac}${pe}+00`;
  }
  const { m, e } = splitDouble(Math.abs(f));
  const bl = m.toString(2).length;
  let exp = bl - 1 + e;
  const fracBits = (m - (1n << BigInt(bl - 1))) << BigInt(52 - (bl - 1));
  let fracHex = fracBits.toString(16).padStart(13, '0');
  let lead = '1';
  if (st.precPresent) {
    // Round the significand m (bl bits, the top bit the leading digit) to prec hex fraction digits,
    // ties to even; past 13 digits the exact fraction is only padded with zeroes.
    const fb = bl - 1; // exact fraction bits
    const shift = fb - 4 * st.prec;
    if (shift > 0) {
      const sh = BigInt(shift);
      let q = m >> sh;
      const r = m & ((1n << sh) - 1n);
      const half = 1n << (sh - 1n);
      if (r > half || (r === half && (q & 1n) === 1n)) q += 1n;
      if (q === (1n << BigInt(bl - shift))) {
        q >>= 1n;
        exp += 1;
      }
      const fracInt = q - (1n << BigInt(4 * st.prec));
      fracHex = st.prec === 0 ? '' : fracInt.toString(16).padStart(st.prec, '0');
    } else if (shift < 0) {
      fracHex = (fracBits << BigInt(-shift)).toString(16).padStart(st.prec, '0');
    }
  } else {
    fracHex = fracHex.replace(/0+$/, '');
    if (st.sharp && !upper && fracHex.length < 4) fracHex = fracHex.padEnd(4, '0');
  }
  let body = `${pre}${lead}`;
  if (fracHex.length > 0) body += `.${fracHex}`;
  else if (st.sharp && st.precPresent && st.prec === 0) body += '.';
  const es = `${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  body += pe + es;
  return upper ? body.toUpperCase() : body;
}

// A float with its sign and padding applied. kind is 'e', 'f', 'g' or 'v' (g with the state's precision).
function formatFloat(f, kind, st, plusApplies) {
  const neg = f < 0 || Object.is(f, -0);
  const exact = doubleExact(Math.abs(f));
  const upper = kind === 'E' || kind === 'G';
  const verb = kind.toLowerCase();
  let body;
  if (verb === 'f') body = fmtF(exact, st.precPresent ? st.prec : 6, st.sharp);
  else if (verb === 'e') body = fmtE(exact, st.precPresent ? st.prec : 6, upper, st.sharp);
  else body = fmtG(exact, doubleShortest(Math.abs(f)), st.precPresent ? st.prec : -1, upper, st.sharp);
  const sign = neg ? '-' : plusApplies && st.plus ? '+' : st.space ? ' ' : '';
  if (!st.widPresent) return sign + body;
  const missing = st.wid - (sign + body).length;
  if (missing <= 0) return sign + body;
  if (st.minus) return sign + body + ' '.repeat(missing);
  if (st.zero) return sign + '0'.repeat(missing) + body;
  return ' '.repeat(missing) + sign + body;
}

// ---------------------------------------------------------------------------
// Strings (Go strings, including every converted non-number value).
// ---------------------------------------------------------------------------

function truncateRunes(s, st) {
  if (!st.precPresent) return s;
  const rs = runesOf(s);
  return rs.length <= st.prec ? s : rs.slice(0, st.prec).join('');
}

function formatString(s, verb, st) {
  switch (verb) {
    case 'v': {
      const body = st.sharp ? quote(truncateRunes(s, st)) : truncateRunes(s, st);
      return pad(body, st, true);
    }
    case 's':
      return pad(truncateRunes(s, st), st, true);
    case 'q':
      return pad(quoteString(truncateRunes(s, st), st), st, true);
    case 'x':
    case 'X': {
      let bytes = utf8.encode(s);
      if (st.precPresent) bytes = bytes.slice(0, st.prec);
      const hx = (b) => b.toString(16).padStart(2, '0');
      let body = [...bytes].map(hx).join(st.space ? ' ' : '');
      if (verb === 'X') body = body.toUpperCase();
      if (st.sharp && body !== '') body = (verb === 'X' ? '0X' : '0x') + body;
      return pad(body, st, true);
    }
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// *big.Int, which formats itself: it implements the integer verbs and %s (its decimal text padded as a
// string), and answers every other verb with its own %!verb(big.Int=…) text, unpadded.
// ---------------------------------------------------------------------------

function formatBig(v, verb, st) {
  const neg = v < 0n;
  const mag = neg ? -v : v;
  switch (verb) {
    case 'd':
    case 'b':
    case 'o':
    case 'O':
    case 'x':
    case 'X':
      return formatInteger(mag, neg, verb, st, true);
    case 'v':
      return formatInteger(mag, neg, 'd', st, true);
    case 's': {
      const body = v.toString();
      if (!st.widPresent) return body;
      const missing = st.wid - body.length;
      if (missing <= 0) return body;
      if (st.minus) return body + ' '.repeat(missing);
      if (st.zero) return '0'.repeat(missing) + body;
      return ' '.repeat(missing) + body;
    }
    case 'w': {
      // %w never reaches big.Int's Format (it is not a fmt verb): fmt falls back to a bad verb whose value
      // is the Go-syntax dump of the struct, &{neg [limbs base 2^64, little-endian]}.
      const limbs = [];
      let rest = mag;
      if (rest === 0n) limbs.push('0');
      while (rest > 0n) {
        limbs.push((rest & 0xffffffffffffffffn).toString());
        rest >>= 64n;
      }
      return `%!w(*big.Int=&{${neg} [${limbs.join(' ')}]})`;
    }
    default:
      return `%!${verb}(big.Int=${v.toString()})`;
  }
}

// ---------------------------------------------------------------------------
// One argument under one verb. Returns the formatted text, or null when fmt would call it a bad verb for
// this Go type (the caller then builds the %!verb(type=value) text).
// ---------------------------------------------------------------------------

// Go's %b for a float64: the exact significand as a decimal integer times a power of two (strconv's 'b'),
// precision ignored. Zero's significand is 0 at exponent -1074.
function fmtBFloat(f, st) {
  const neg = f < 0 || Object.is(f, -0);
  let m;
  let e;
  if (f === 0) {
    m = 0n;
    e = -1074;
  } else {
    const parts = splitDouble(Math.abs(f));
    m = parts.m;
    e = parts.e;
  }
  const sign = neg ? '-' : st.plus ? '+' : st.space ? ' ' : '';
  const body = `${m.toString()}p${e < 0 ? '-' : '+'}${Math.abs(e)}`;
  if (!st.widPresent) return sign + body;
  const missing = st.wid - (sign + body).length;
  if (missing <= 0) return sign + body;
  if (st.minus) return sign + body + ' '.repeat(missing);
  if (st.zero) return sign + '0'.repeat(missing) + body;
  return ' '.repeat(missing) + sign + body;
}

function formatValue(arg, verb, st) {
  // %T names the Go type of the converted argument; fmt gives it no padding or flags.
  if (verb === 'T') return arg.t === 'b' ? '*big.Int' : TYPE_NAMES[arg.t];
  switch (arg.t) {
    case 's':
      return formatString(arg.v, verb, st);
    case 'b':
      return formatBig(arg.v, verb, st);
    case 'i': {
      const neg = arg.v < 0n;
      const mag = neg ? -arg.v : arg.v;
      switch (verb) {
        case 'd':
        case 'b':
        case 'o':
        case 'O':
        case 'x':
        case 'X':
          return formatInteger(mag, neg, verb, st, true);
        case 'v':
          // A plain %v of an int64 drops the '+' flag (it is kept as a space); the other flags stand.
          return formatInteger(mag, neg, 'd', { ...st, plus: false }, true);
        case 'c':
          return formatChar(arg.v, st);
        case 'U':
          return formatUnicode(arg.v, st);
        case 'q':
          return pad(quoteRuneArg(arg.v, st), st, true);
        default:
          return null;
      }
    }
    case 'f': {
      switch (verb) {
        case 'e':
        case 'E':
        case 'f':
        case 'g':
        case 'G':
          return formatFloat(arg.v, verb, st, true);
        case 'b':
          return fmtBFloat(arg.v, st);
        case 'v':
          return formatFloat(arg.v, 'g', { ...st, sharp: false }, false);
        case 'x':
        case 'X': {
          const neg = arg.v < 0 || Object.is(arg.v, -0);
          const sign = neg ? '-' : st.plus ? '+' : st.space ? ' ' : '';
          const body = fmtXFloat(Math.abs(arg.v), verb === 'X', st);
          if (!st.widPresent) return sign + body;
          const missing = st.wid - (sign + body).length;
          if (missing <= 0) return sign + body;
          if (st.minus) return sign + body + ' '.repeat(missing);
          if (st.zero) return sign + '0'.repeat(missing) + body;
          return ' '.repeat(missing) + sign + body;
        }
        default:
          return null;
      }
    }
    default:
      return null;
  }
}

// The value inside a %!verb(type=value) text: the argument as %v makes it, but with the directive's own
// flags, width and precision — except that a string is never quoted here and '+' stands for numbers.
function badVerbValue(arg, st) {
  switch (arg.t) {
    case 's':
      return pad(truncateRunes(arg.v, st), st, true);
    case 'i': {
      const neg = arg.v < 0n;
      return formatInteger(neg ? -arg.v : arg.v, neg, 'd', st, true);
    }
    case 'f':
      return formatFloat(arg.v, 'g', st, true);
    default:
      return arg.v.toString();
  }
}

function badVerb(arg, verb, st) {
  return `%!${verb}(${TYPE_NAMES[arg.t]}=${badVerbValue(arg, st)})`;
}

// The %!(EXTRA …) trailer's rendering of one argument: %v with a fresh state.
const FRESH = Object.freeze({
  minus: false, plus: false, space: false, sharp: false, zero: false,
  widPresent: false, wid: 0, precPresent: false, prec: 0,
});

// ---------------------------------------------------------------------------
// The format scan: Go's doPrintf over the format string.
// ---------------------------------------------------------------------------

const MAX_STAR = 1000000;
const isDigit = (c) => c >= '0' && c <= '9';

// Parses "[n]" at format[i] (format[i] === '['). Returns { kind: 'ok', n, next }, { kind: 'bad', next } when a
// closing bracket exists but the contents are not a plain number, or { kind: 'eof' } when there is none.
function parseIndex(format, i) {
  const close = format.indexOf(']', i);
  if (close < 0) return { kind: 'eof' };
  const inner = format.slice(i + 1, close);
  if (!/^[0-9]+$/.test(inner)) return { kind: 'bad', next: close + 1 };
  return { kind: 'ok', n: Number(inner), next: close + 1 };
}

function sprintf(format, args) {
  const converted = args.map(convert);
  const out = [];
  let argNum = 0;
  let reordered = false;
  let i = 0;
  const len = format.length;

  const extraTrailer = () => {
    if (reordered || argNum >= converted.length) return;
    const parts = [];
    for (let k = argNum; k < converted.length; k += 1) {
      const a = converted[k];
      let v;
      if (a.t === 'b') v = a.v.toString();
      else if (a.t === 's') v = a.v;
      else v = formatValue(a, 'v', FRESH);
      parts.push(`${a.t === 'b' ? '*big.Int' : TYPE_NAMES[a.t]}=${v}`);
    }
    out.push(`%!(EXTRA ${parts.join(', ')})`);
  };

  while (i < len) {
    const pct = format.indexOf('%', i);
    if (pct < 0) {
      out.push(format.slice(i));
      i = len;
      break;
    }
    if (pct > i) out.push(format.slice(i, pct));
    i = pct + 1;
    if (i >= len) {
      out.push('%!(NOVERB)');
      i = len;
      break;
    }

    // A leading [n] applies to the first argument this directive consumes (the '*' of a width or precision,
    // else the value itself).
    let lead = null; // { n } | 'bad'
    let hitEof = false;
    if (format[i] === '[') {
      // Any attempted index — valid, malformed or cut off — puts fmt into reordered mode (no EXTRA trailer).
      reordered = true;
      const p = parseIndex(format, i);
      if (p.kind === 'eof') hitEof = true;
      else {
        i = p.next;
        if (p.kind === 'ok') lead = { n: p.n };
        else lead = 'bad';
      }
    }

    const st = {
      minus: false, plus: false, space: false, sharp: false, zero: false,
      widPresent: false, wid: 0, precPresent: false, prec: 0,
    };
    let badIndex = lead === 'bad';
    // Consumes one '*' operand (or a pending bad index) for a width or precision; returns 'ok' or 'bad'
    // (the caller then records BADWIDTH/BADPREC), or 'badindex' when an explicit index names no argument.
    const starArg = () => {
      let pos;
      if (lead !== null && lead !== 'bad') {
        pos = lead.n - 1;
        argNum = lead.n;
        lead = null;
        if (pos < 0 || pos >= converted.length) return 'badindex';
      } else if (lead === 'bad') {
        lead = null;
        return 'badindex';
      } else {
        pos = argNum;
        argNum += 1;
        if (pos >= converted.length) return 'bad';
      }
      const a = converted[pos];
      if (a.t !== 'i') return 'bad';
      return a.v;
    };

    if (!hitEof) {
      // Flags.
      while (i < len) {
        const c = format[i];
        if (c === '-') st.minus = true;
        else if (c === '+') st.plus = true;
        else if (c === ' ') st.space = true;
        else if (c === '#') st.sharp = true;
        else if (c === '0') st.zero = true;
        else break;
        i += 1;
      }
      // Width.
      if (i < len && format[i] === '*') {
        i += 1;
        const w = starArg();
        if (w === 'badindex') badIndex = true;
        else if (w === 'bad' || w > BigInt(MAX_STAR) || w < -BigInt(MAX_STAR)) out.push('%!(BADWIDTH)');
        else {
          st.widPresent = true;
          let wid = Number(w);
          if (wid < 0) {
            st.minus = true;
            wid = -wid;
          }
          st.wid = wid;
        }
      } else {
        let wid = 0;
        let any = false;
        while (i < len && isDigit(format[i])) {
          any = true;
          wid = wid * 10 + (format.charCodeAt(i) - 48);
          if (wid > Number.MAX_SAFE_INTEGER) hitEof = 'overflow';
          i += 1;
        }
        if (any) {
          st.widPresent = true;
          st.wid = wid;
        }
      }
      // Precision.
      if (i < len && format[i] === '.') {
        i += 1;
        st.precPresent = true;
        st.prec = 0;
        if (i < len && format[i] === '*') {
          i += 1;
          const p = starArg();
          if (p === 'badindex') badIndex = true;
          else if (p === 'bad' || p < 0n || p > BigInt(MAX_STAR)) {
            out.push('%!(BADPREC)');
            st.precPresent = false;
          } else st.prec = Number(p);
        } else {
          let prec = 0;
          while (i < len && isDigit(format[i])) {
            prec = prec * 10 + (format.charCodeAt(i) - 48);
            if (prec > Number.MAX_SAFE_INTEGER) hitEof = 'overflow';
            i += 1;
          }
          st.prec = prec;
        }
      }
    }

    if (hitEof === 'overflow') {
      out.push('%!(NOVERB)');
      extraTrailer();
      return out.join('');
    }
    if (hitEof || i >= len) {
      out.push('%!(NOVERB)');
      i = len;
      break;
    }

    // An index in the verb's own position (after any width/precision, including a '*').
    let verbIndex = null;
    if (format[i] === '[') {
      const p = parseIndex(format, i);
      if (p.kind === 'eof') {
        reordered = true;
        out.push('%!(NOVERB)');
        i = len;
        break;
      }
      i = p.next;
      reordered = true;
      if (p.kind === 'ok') verbIndex = { n: p.n };
      else badIndex = true;
      if (i >= len) {
        out.push('%!(NOVERB)');
        i = len;
        break;
      }
    }

    const verb = String.fromCodePoint(format.codePointAt(i));
    i += verb.length;
    if (verb === '%') {
      out.push('%');
      continue;
    }

    // Resolve the value argument.
    let pos;
    if (verbIndex !== null) {
      pos = verbIndex.n - 1;
      argNum = verbIndex.n;
      if (pos < 0 || pos >= converted.length) badIndex = true;
    } else if (lead !== null && lead !== 'bad') {
      pos = lead.n - 1;
      argNum = lead.n;
      if (pos < 0 || pos >= converted.length) badIndex = true;
    } else if (lead === 'bad' || badIndex) {
      badIndex = true;
    } else {
      pos = argNum;
      argNum += 1;
    }
    if (badIndex) {
      out.push(`%!${verb}(BADINDEX)`);
      argNum = 0;
      continue;
    }
    if (pos >= converted.length) {
      out.push(`%!${verb}(MISSING)`);
      continue;
    }
    const arg = converted[pos];
    const body = formatValue(arg, verb, st);
    out.push(body === null ? badVerb(arg, verb, st) : body);
  }

  extraTrailer();
  return out.join('');
}

defineBuiltin('sprintf', {
  fn: ([format, args]) => {
    if (!isString(format)) throw operandTypeError('sprintf', 1, format, 'string');
    if (!isArray(args)) throw operandTypeError('sprintf', 2, args, 'array');
    return sprintf(format, args);
  },
});

/** sprintf(format, args): Go's fmt.Sprintf over the converted arguments, as OPA's builtin computes it. */
export function goSprintf(format, args) {
  return sprintf(format, args);
}
