// L094-duration: time.parse_duration_ns (Go's time.ParseDuration). Its row is in DESIGN.md "Leaves".
//
// The builtin is OPA v1.23.0's parseExtendedDuration, measured against the
// real binary (~/workspace/opa_dl) and read in OPA's source
// (v1/topdown/time.go). It has two paths:
//
//   - If the text contains no 'd', 'w' or 'y' anywhere, it is exactly Go
//     1.27's time.ParseDuration (units ns, us, µs (U+00B5), μs (U+03BC),
//     ms, s, m, h), errors and all.
//   - Otherwise the text is parsed by OPA's PEG grammar (an optional sign,
//     then segments of Digits [0-9.]+ and a Unit "ms"/"us"/"µs"/"ns" or a
//     single letter a-z — note: no μs there). A segment in an extended unit
//     is rewritten to hours: its Digits go through strconv.ParseFloat,
//     multiply by 24 (d), 168 (w) or 8760 (y) in float64, and print with
//     strconv.FormatFloat 'f' -1 (so "0.3d" becomes "7.199999999999999h"
//     and parses to 25919999999999, one nanosecond under the exact value).
//     Segments in standard units pass through unchanged. The rewritten
//     text then goes through Go's ParseDuration. A PEG failure, or a
//     Digits text ParseFloat rejects, is `time: invalid duration %q`;
//     a Go error on the rewritten text keeps its wording up to the last
//     space and is re-quoted against the original text with %q.
//
// Go's ParseDuration itself: an optional sign, then components of a decimal
// number and a unit, or exactly "0" after the sign. A component is an
// integer part (possibly empty), an optional fraction ('.' then digits,
// possibly empty) and a unit — at least one digit on some side of the point
// is required ('.5s' and '1.s' pass, '.s' does not). The unit is the longest
// run of characters that are neither digits nor '.', so "1h-30m" reports
// the unit "h-". Errors are all eval_builtin_error, in Go's words, with the
// text and unit quoted by Go time's own quote(): printable ASCII as-is
// ('"' and '\' escaped), every other character as its UTF-8 bytes in \xNN
// form:
//   time: invalid duration "<text>"
//   time: missing unit in duration "<text>"
//   time: unknown unit "<unit>" in duration "<text>"
// Overflow is "invalid duration", checked in Go's order: a component's
// integer part may not pass 2^63 (checked digit by digit, before the unit
// is read); once the unit is known the integer part may not exceed
// 2^63/unit; after the fraction is added the component may not pass 2^63;
// the running total may not pass 2^63; and at the end a positive total of
// exactly 2^63 is out of range (a negative one is the int64 minimum). The
// fraction is Go's float64 computation, not exact arithmetic: the digits
// are accumulated as an integer f with a float64 decimal scale
// (accumulation freezes once the next digit would pass 2^63, the remaining
// digits are dropped), and the contribution is
// trunc(float64(f) * (float64(unit) / scale)) — so
// "0.999999999999999999999999999s" is a full second and "1.999999999ns"
// is 2. A non-string operand is the usual eval_type_error. In non-strict
// mode any of these errors leaves the call undefined — the evaluator's
// split; a missing operand is undefined in both modes.

import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const NAME = 'time.parse_duration_ns';
const MAX_MAG = 2n ** 63n; // Go's 1<<63, the magnitude limit while parsing
const FRAC_PRE = 922337203685477580n; // Go leadingFraction's (1<<63-1)/10
const GO_UNITS = new Map([
  ['ns', 1n],
  ['us', 1000n],
  ['µs', 1000n],
  ['μs', 1000n],
  ['ms', 1000000n],
  ['s', 1000000000n],
  ['m', 60000000000n],
  ['h', 3600000000000n],
]);
const EXT_COEFF = new Map([['d', 24], ['w', 168], ['y', 8760]]);

const isDigit = (ch) => ch >= '0' && ch <= '9';

const utf8 = new TextEncoder();

/** Go time's quote(): the double-quoted form of `s`, byte-wise \xNN past printable ASCII. */
function byteQuote(s) {
  let out = '"';
  for (const b of utf8.encode(s)) {
    if (b === 0x22) out += '\\"';
    else if (b === 0x5c) out += '\\\\';
    else if (b >= 0x20 && b <= 0x7f) out += String.fromCharCode(b);
    else out += `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return `${out}"`;
}

const STR_ESCAPES = {
  '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t',
  '\x07': '\\a', '\b': '\\b', '\f': '\\f', '\v': '\\v',
};
const STR_PRINT = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;

/** Go's strconv.Quote (the %q verb): the double-quoted Go string literal of `s`. */
function strconvQuote(s) {
  let out = '"';
  for (const ch of s) {
    const esc = STR_ESCAPES[ch];
    if (esc !== undefined) { out += esc; continue; }
    const cp = ch.codePointAt(0);
    if (cp < 0x20 || cp === 0x7f) out += `\\x${cp.toString(16).padStart(2, '0')}`;
    else if (STR_PRINT.test(ch)) out += ch;
    else if (cp < 0x10000) out += `\\u${cp.toString(16).padStart(4, '0')}`;
    else out += `\\U${cp.toString(16).padStart(8, '0')}`;
  }
  return `${out}"`;
}

/** A Go ParseDuration failure: kind is 'invalid', 'missing' or 'unknown' (with the unit). */
class GoDurationError extends Error {
  constructor(kind, unit) {
    super(kind);
    this.kind = kind;
    this.unit = unit;
  }
}

const goInvalid = () => { throw new GoDurationError('invalid'); };

/**
 * Go 1.27's time.ParseDuration over `orig`: the signed nanoseconds as a
 * bigint, or a thrown GoDurationError. Quoting is left to the caller.
 */
function goParseDuration(orig) {
  let s = orig;
  let neg = false;
  if (s !== '' && (s[0] === '-' || s[0] === '+')) {
    neg = s[0] === '-';
    s = s.slice(1);
  }
  // Special case: if all that is left is "0", this is zero.
  if (s === '0') return 0n;
  if (s === '') goInvalid();
  let d = 0n;
  while (s !== '') {
    // The next character must be [0-9.]
    if (s[0] !== '.' && !isDigit(s[0])) goInvalid();
    // Consume [0-9]* (leadingInt); it may not pass 2^63.
    let i = 0;
    while (isDigit(s[i])) i += 1;
    const pre = i > 0;
    const x = pre ? BigInt(s.slice(0, i)) : 0n;
    if (x > MAX_MAG) goInvalid();
    s = s.slice(i);
    // Consume (\.[0-9]*)? (leadingFraction): f and a float64 scale,
    // freezing once the next digit would pass 2^63.
    let f = 0n;
    let scale = 1;
    let post = false;
    if (s[0] === '.') {
      s = s.slice(1);
      let j = 0;
      let frozen = false;
      while (isDigit(s[j])) {
        if (!frozen) {
          if (f > FRAC_PRE) frozen = true;
          else {
            const y = f * 10n + BigInt(s.charCodeAt(j) - 48);
            if (y > MAX_MAG) frozen = true;
            else { f = y; scale *= 10; }
          }
        }
        j += 1;
      }
      post = j > 0;
      s = s.slice(j);
    }
    if (!pre && !post) goInvalid(); // no digits (e.g. ".s")
    // Consume the unit: everything up to the next digit or '.'.
    let k = 0;
    while (k < s.length && s[k] !== '.' && !isDigit(s[k])) k += 1;
    if (k === 0) throw new GoDurationError('missing');
    const u = s.slice(0, k);
    s = s.slice(k);
    const unit = GO_UNITS.get(u);
    if (unit === undefined) throw new GoDurationError('unknown', u);
    if (x > MAX_MAG / unit) goInvalid();
    let v = x * unit;
    if (f !== 0n) {
      v += BigInt(Math.trunc(Number(f) * (Number(unit) / scale)));
      if (v > MAX_MAG) goInvalid();
    }
    d += v;
    if (d > MAX_MAG) goInvalid();
  }
  if (neg) return -d;
  if (d > MAX_MAG - 1n) goInvalid(); // a positive 2^63 does not fit an int64
  return d;
}

/** The Go error text for a failure of goParseDuration over `orig`. */
function goErrorMessage(err, orig) {
  if (err.kind === 'missing') return `time: missing unit in duration ${byteQuote(orig)}`;
  if (err.kind === 'unknown') return `time: unknown unit ${byteQuote(err.unit)} in duration ${byteQuote(orig)}`;
  return `time: invalid duration ${byteQuote(orig)}`;
}

/**
 * OPA's PEG parse of the extended path: {sign, segments:[{digits, unit}]}
 * or null. Grammar: Sign? Segment+ EOF; Segment is Digits [0-9.]+ then a
 * Unit "ms"/"us"/"µs"/"ns" or a single letter a-z.
 */
function pegParse(s) {
  let i = 0;
  let sign = '';
  if (s[i] === '-' || s[i] === '+') { sign = s[i]; i += 1; }
  const segments = [];
  while (i < s.length) {
    let j = i;
    while (j < s.length && (isDigit(s[j]) || s[j] === '.')) j += 1;
    if (j === i) return null;
    const digits = s.slice(i, j);
    let unit = null;
    for (const u of ['ms', 'us', 'µs', 'ns']) {
      if (s.startsWith(u, j)) { unit = u; break; }
    }
    if (unit === null && j < s.length && s[j] >= 'a' && s[j] <= 'z') unit = s[j];
    if (unit === null) return null;
    segments.push({ digits, unit });
    i = j + unit.length;
  }
  return segments.length > 0 ? { sign, segments } : null;
}

/** strconv.FormatFloat(v, 'f', -1, 64) for a finite, non-negative v (or +Inf). */
function formatFloatF(v) {
  if (!Number.isFinite(v)) return '+Inf';
  if (v === 0) return '0';
  const text = String(v); // shortest round-trip, possibly in e-notation
  let mant = text;
  let exp = 0;
  const ei = text.indexOf('e');
  if (ei >= 0) { mant = text.slice(0, ei); exp = Number(text.slice(ei + 1)); }
  const dot = mant.indexOf('.');
  let digits = dot >= 0 ? mant.slice(0, dot) + mant.slice(dot + 1) : mant;
  let point = (dot >= 0 ? dot : mant.length) + exp; // digits[i] has place 10^(point-1-i)
  const lead = /^0*/.exec(digits)[0].length;
  digits = digits.slice(lead);
  point -= lead;
  if (point <= 0) return `0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + '0'.repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}

/**
 * strconv.ParseFloat(digits, 64) for a PEG Digits text ([0-9.]+): the
 * float64 value, or null where Go reports an error (a malformed text, or a
 * magnitude too large to represent — underflow to zero is not an error).
 */
function parseFloatDigits(digits) {
  const v = Number(digits);
  if (Number.isNaN(v) || !Number.isFinite(v)) return null;
  return v;
}

/** OPA's parseExtendedDuration: the signed nanoseconds of `orig`. */
function parseDurationNs(orig) {
  if (!/[dwy]/.test(orig)) {
    try {
      return goParseDuration(orig);
    } catch (err) {
      throw builtinError(NAME, goErrorMessage(err, orig));
    }
  }
  const invalidQ = () => { throw builtinError(NAME, `time: invalid duration ${strconvQuote(orig)}`); };
  const parsed = pegParse(orig);
  if (parsed === null) invalidQ();
  let rewritten = parsed.sign;
  for (const seg of parsed.segments) {
    const coeff = EXT_COEFF.get(seg.unit);
    if (coeff === undefined) {
      rewritten += seg.digits + seg.unit;
    } else {
      const val = parseFloatDigits(seg.digits);
      if (val === null) invalidQ();
      rewritten += `${formatFloatF(val * coeff)}h`;
    }
  }
  try {
    return goParseDuration(rewritten);
  } catch (err) {
    // The Go error's trailing quoted text is replaced by the original:
    // keep the wording up to its last space, then %q of the original.
    if (err.kind === 'missing') {
      throw builtinError(NAME, `time: missing unit in duration ${strconvQuote(orig)}`);
    }
    if (err.kind === 'unknown') {
      throw builtinError(NAME, `time: unknown unit ${byteQuote(err.unit)} in duration ${strconvQuote(orig)}`);
    }
    invalidQ();
  }
  return null; // unreachable
}

defineBuiltin(NAME, {
  fn: ([v]) => {
    operandOf(NAME, 1, v, 'string');
    return num(parseDurationNs(v));
  },
});
