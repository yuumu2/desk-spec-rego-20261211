// L067-json-unmarshal: json.unmarshal, json.is_valid, Go's messages for a bad text. Its row is in DESIGN.md
// "Leaves".
//
// Both are OPA v1.23.0's builtins (v1/topdown encoding.go), measured case by case against the real binary
// (itself built on Go 1.27's encoding/json in its jsonv2 mode): json.unmarshal reads its operand with a
// streaming decoder (UseNumber) and then asks the decoder for one more token, so a text is one JSON value,
// optionally followed by whitespace and a single `null` token, which is silently dropped. A bad text fails
// with the decoder's own words — `EOF` for an empty text, `unexpected EOF` for a truncated one, and the
// scanner's `invalid character '<c>' <where>` (in the v1 wording the compatibility layer rewrites the
// jsonv2 phrases into), a bad escape as `invalid escape sequence `<seq>` in string`, and a second token as
// `error: invalid character '<token>' after top-level value`. A parsed number keeps its text, but a number
// whose exponent form the AST refuses (ast.NumberChecked: an exact binary exponent beyond 100000, or one
// math/big cannot even scan) fails with `invalid number: number too big` or `invalid number: invalid
// float`. Strings read as Go's decoder reads them: a \u escape of a lone surrogate (or one half of a pair
// that does not complete) becomes U+FFFD, a proper pair combines, and an invalid UTF-8 byte becomes U+FFFD.
// A repeated object key keeps its last value. json.is_valid is Go's json.Valid over the same scanner: a
// non-string operand is simply false, and no number is range-checked.
//
// Errors are eval_builtin_error `<name>: <Go's words>` via the exported unmarshal(name, text); the operand
// check is the usual eval_type_error. In non-strict mode any of these leaves the call undefined, as usual.
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap (checked at cee8630: the stopgap holds
// only the comparison, arithmetic, count and member names), so nothing is retired — registration alone is
// reached.

import { builtinError, operandOf } from '../core/operands.js';
import { RegoNumber } from '../core/number.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, objectOf } from '../core/value.js';

const MAX_DEPTH = 10000;
const MAX_NUMBER_EXP = 100000n;
const BIG_MAX_EXP = 2147483647n; // math/big MaxExp (int32)
const BIG_MIN_EXP = -2147483648n; // math/big MinExp (int32)
const INT64_MAX = 9223372036854775807n;
const INT64_MIN = -9223372036854775808n;

/** A failure of Go's decoder: `message` is the error text exactly as OPA reports it (before the name prefix). */
class GoJsonError extends Error {}

const goFail = (message) => {
  throw new GoJsonError(message);
};

// ---------------------------------------------------------------------------
// Bytes: Go works on the UTF-8 bytes of the string. A lone surrogate in the
// operand is stored by Go as its three-byte encoding, so encode it that way.
// ---------------------------------------------------------------------------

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
  return Uint8Array.from(out);
}

const RUNE_ERROR = 0xfffd;

/**
 * Go's utf8.DecodeRune over b[i..]: [rune, size, ok]. ok=false is a RuneError of size 1 (an invalid byte).
 * `incomplete` is true when the bytes present are a truncated prefix of a valid sequence.
 */
function decodeRune(b, i) {
  const b0 = b[i];
  if (b0 < 0x80) return [b0, 1, true, false];
  const cont = (j) => (j < b.length ? b[j] : -1);
  const isCont = (c) => c >= 0x80 && c <= 0xbf;
  let size;
  let lo2 = 0x80;
  let hi2 = 0xbf;
  if (b0 >= 0xc2 && b0 <= 0xdf) size = 2;
  else if (b0 >= 0xe0 && b0 <= 0xef) {
    size = 3;
    if (b0 === 0xe0) lo2 = 0xa0;
    if (b0 === 0xed) hi2 = 0x9f;
  } else if (b0 >= 0xf0 && b0 <= 0xf4) {
    size = 4;
    if (b0 === 0xf0) lo2 = 0x90;
    if (b0 === 0xf4) hi2 = 0x8f;
  } else return [RUNE_ERROR, 1, false, false];
  const c1 = cont(i + 1);
  if (c1 === -1) return [RUNE_ERROR, 1, false, true];
  if (c1 < lo2 || c1 > hi2) return [RUNE_ERROR, 1, false, false];
  for (let k = 2; k < size; k += 1) {
    const ck = cont(i + k);
    if (ck === -1) return [RUNE_ERROR, 1, false, true];
    if (!isCont(ck)) return [RUNE_ERROR, 1, false, false];
  }
  let rune;
  if (size === 2) rune = ((b0 & 0x1f) << 6) | (c1 & 0x3f);
  else if (size === 3) rune = ((b0 & 0x0f) << 12) | ((c1 & 0x3f) << 6) | (b[i + 2] & 0x3f);
  else rune = ((b0 & 0x07) << 18) | ((c1 & 0x3f) << 12) | ((b[i + 2] & 0x3f) << 6) | (b[i + 3] & 0x3f);
  return [rune, size, true, false];
}

/** The runes of a byte slice, Go-style: an invalid byte is one RuneError rune. */
function* runesOf(b) {
  let i = 0;
  while (i < b.length) {
    const [r, size, ok] = decodeRune(b, i);
    yield ok ? r : RUNE_ERROR;
    i += size;
  }
}

// ---------------------------------------------------------------------------
// Go quoting (strconv.QuoteRune / Quote), as jsonwire's InvalidTextError uses.
// ---------------------------------------------------------------------------

const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u;
const isPrint = (r) => r === 0x20 || (r >= 0x21 && PRINTABLE.test(String.fromCodePoint(r)));
const NAMED_ESCAPES = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r' };
const hex = (n, w) => n.toString(16).padStart(w, '0');

/** strconv.QuoteRune(r), quotes included. */
function quoteRune(r) {
  if (r === 0x27) return `'\\''`;
  if (r === 0x5c) return `'\\\\'`;
  if (isPrint(r)) return `'${String.fromCodePoint(r)}'`;
  if (NAMED_ESCAPES[r] !== undefined) return `'\\${NAMED_ESCAPES[r]}'`;
  if (r < 0x80) return `'\\x${hex(r, 2)}'`;
  if (r < 0x10000) return `'\\u${hex(r, 4)}'`;
  return `'\\U${hex(r, 8)}'`;
}

/** One escaped rune inside a strconv.Quote string (quote byte is `"`). */
function escapeRuneInQuote(r, ok) {
  if (!ok) return null; // handled by caller as \xNN of the raw byte
  if (r === 0x22) return '\\"';
  if (r === 0x5c) return '\\\\';
  if (isPrint(r)) return String.fromCodePoint(r);
  if (NAMED_ESCAPES[r] !== undefined) return `\\${NAMED_ESCAPES[r]}`;
  if (r < 0x80) return `\\x${hex(r, 2)}`;
  if (r < 0x10000) return `\\u${hex(r, 4)}`;
  return `\\U${hex(r, 8)}`;
}

/** strconv.Quote over a byte slice (invalid bytes become \xNN). */
function quoteBytes(b) {
  let out = '"';
  let i = 0;
  while (i < b.length) {
    const [r, size, ok] = decodeRune(b, i);
    if (!ok) {
      out += `\\x${hex(b[i], 2)}`;
      i += 1;
    } else {
      out += escapeRuneInQuote(r, ok);
      i += size;
    }
  }
  return `${out}"`;
}

/** The `what` of an InvalidTextError: one rune quoted, several runes backquoted or strconv-quoted. */
function formatWhat(b) {
  const runes = [...runesOf(b)];
  if (runes.length === 1) {
    const [, , ok] = decodeRune(b, 0);
    if (!ok) return `'\\x${b[0].toString(16)}'`; // jsonwire.QuoteRune: unpadded hex of the byte
    return quoteRune(runes[0]);
  }
  let needEscape = false;
  let i = 0;
  while (i < b.length) {
    const [r, size, ok] = decodeRune(b, i);
    const rune = ok ? r : RUNE_ERROR;
    if (!ok || rune === 0x60 || rune === RUNE_ERROR || rune === 0x20 || (rune < 0x20) || !isPrint(rune)) needEscape = true;
    i += size;
  }
  // Go's unicode.IsSpace also covers \t..\r (caught above), U+0085 and the Unicode spaces.
  if (!needEscape) {
    for (const r of runes) {
      if (r === 0x85 || (r >= 0xa0 && r <= 0xa0) || (r >= 0x1680 && r <= 0x200a) || r === 0x2028 || r === 0x2029 || r === 0x202f || r === 0x205f || r === 0x3000) needEscape = true;
    }
  }
  if (needEscape) return quoteBytes(b);
  return `\`${String.fromCodePoint(...runes)}\``;
}

// ---------------------------------------------------------------------------
// The v1 compatibility layer's rewriting of a jsonv2 syntactic error message.
// ---------------------------------------------------------------------------

const REPLACEMENTS = [
  ['object name', 'object key'],
  ['at start of value', 'looking for beginning of value'],
  ['at start of string', 'looking for beginning of object key string'],
  ['after object value', 'after object key:value pair'],
  ['in number', 'in numeric literal'],
];

function transformMessage(msg) {
  let m = msg;
  const i = m.indexOf(' (expecting');
  if (i >= 0 && !m.includes(' in literal')) m = m.slice(0, i);
  let out = '';
  let j = 0;
  while (j < m.length) {
    const hit = REPLACEMENTS.find(([from]) => m.startsWith(from, j));
    if (hit !== undefined) {
      out += hit[1];
      j += hit[0].length;
    } else {
      out += m[j];
      j += 1;
    }
  }
  return out;
}

/** Throws the GoJsonError of jsonwire's NewInvalidCharacterError at b[pos] with context `where`. */
function invalidChar(b, pos, where) {
  const [, size] = decodeRune(b, pos);
  goFail(transformMessage(`invalid character ${formatWhat(b.subarray(pos, pos + size))} ${where}`));
}

/** Throws the GoJsonError of jsonwire's NewInvalidEscapeSequenceError over the bytes b[from..to). */
function invalidEscape(b, from, to) {
  const what = b.subarray(from, to);
  const label = what.length > 6 ? 'surrogate pair' : 'escape sequence';
  goFail(transformMessage(`invalid ${label} ${formatWhat(what)} in string`));
}

// ---------------------------------------------------------------------------
// The scanner: a port of Go 1.27's jsontext consume* functions over the whole
// text in memory (a fetch from the stream is an unexpected EOF here).
// ---------------------------------------------------------------------------

const isWS = (c) => c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
const isDigit = (c) => c >= 0x30 && c <= 0x39;
const isHex = (c) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

function skipWS(b, pos) {
  let p = pos;
  while (p < b.length && isWS(b[p])) p += 1;
  return p;
}

/** Skips whitespace; reaching the end of the text here is an unexpected EOF (a fetch that finds nothing). */
function skipWSReq(b, pos) {
  const p = skipWS(b, pos);
  if (p >= b.length) goFail('unexpected EOF');
  return p;
}

function hex4At(b, i) {
  let v = 0;
  for (let k = 0; k < 4; k += 1) {
    const c = b[i + k];
    if (!isHex(c)) return -1;
    v = v * 16 + (isDigit(c) ? c - 0x30 : c <= 0x66 ? c - 0x61 + 10 : c - 0x41 + 10);
  }
  return v;
}

/** jsonwire's hasEscapedUTF16Prefix over b[from..] (only used at the very end of the text). */
function hasEscapedPrefix(b, from, lowerHalf) {
  for (let i = 0; from + i < b.length; i += 1) {
    const c = b[from + i];
    if (i === 0 && c !== 0x5c) return false;
    if (i === 1 && c !== 0x75) return false;
    if (i === 2 && lowerHalf && c !== 0x64 && c !== 0x44) return false;
    if (i === 3 && lowerHalf && !(c >= 0x63 && c <= 0x66) && !(c >= 0x43 && c <= 0x46)) return false;
    if (i >= 2 && i < 6 && !isHex(c)) return false;
  }
  return true;
}

/**
 * jsonwire.ConsumeString (validateUTF8=false) over the string starting at b[pos] (a `"`):
 * returns the position just past the closing quote.
 */
function consumeString(b, pos) {
  let n = pos + 1;
  for (;;) {
    if (n >= b.length) goFail('unexpected EOF');
    const c = b[n];
    if (c === 0x22) return n + 1;
    if (c === 0x5c) {
      if (n + 1 >= b.length) goFail('unexpected EOF');
      const e = b[n + 1];
      if (e === 0x22 || e === 0x5c || e === 0x2f || e === 0x62 || e === 0x66 || e === 0x6e || e === 0x72 || e === 0x74) {
        n += 2;
        continue;
      }
      if (e === 0x75) {
        if (n + 6 > b.length) {
          if (hasEscapedPrefix(b, n, false)) goFail('unexpected EOF');
          invalidEscape(b, n, b.length);
        }
        if (hex4At(b, n + 2) < 0) invalidEscape(b, n, n + 6);
        n += 6;
        continue;
      }
      invalidEscape(b, n, n + 2);
    }
    if (c < 0x20) invalidChar(b, n, 'in string (expecting non-control character)');
    if (c < 0x80) {
      n += 1;
      continue;
    }
    const [, size, , incomplete] = decodeRune(b, n);
    if (incomplete) goFail('unexpected EOF');
    n += size;
  }
}

/** jsonwire.AppendUnquote over the validated string b[start..end): its Go string value (errors ignored, as Go's unquote path does). */
function unquote(b, start, end) {
  const out = [];
  const pushRune = (r) => {
    if (r < 0x80) out.push(r);
    else if (r < 0x800) out.push(0xc0 | (r >> 6), 0x80 | (r & 0x3f));
    else if (r < 0x10000) out.push(0xe0 | (r >> 12), 0x80 | ((r >> 6) & 0x3f), 0x80 | (r & 0x3f));
    else out.push(0xf0 | (r >> 18), 0x80 | ((r >> 12) & 0x3f), 0x80 | ((r >> 6) & 0x3f), 0x80 | (r & 0x3f));
  };
  let n = start + 1;
  const last = end - 1;
  while (n < last) {
    const c = b[n];
    if (c === 0x5c) {
      const e = b[n + 1];
      if (e === 0x75) {
        const v1 = hex4At(b, n + 2);
        if (v1 >= 0xd800 && v1 <= 0xdfff) {
          let combined = -1;
          if (n + 12 <= last && b[n + 6] === 0x5c && b[n + 7] === 0x75) {
            const v2 = hex4At(b, n + 8);
            if (v2 >= 0xdc00 && v2 <= 0xdfff && v1 <= 0xdbff) combined = 0x10000 + ((v1 - 0xd800) << 10) + (v2 - 0xdc00);
          }
          if (combined >= 0) {
            pushRune(combined);
            n += 12;
          } else {
            pushRune(RUNE_ERROR);
            n += 6;
          }
        } else {
          pushRune(v1);
          n += 6;
        }
        continue;
      }
      const simple = { 0x22: 0x22, 0x5c: 0x5c, 0x2f: 0x2f, 0x62: 8, 0x66: 12, 0x6e: 10, 0x72: 13, 0x74: 9 }[e];
      out.push(simple);
      n += 2;
      continue;
    }
    if (c < 0x80) {
      out.push(c);
      n += 1;
      continue;
    }
    const [r, size, ok] = decodeRune(b, n);
    if (!ok) {
      pushRune(RUNE_ERROR);
      n += 1;
    } else {
      for (let k = 0; k < size; k += 1) out.push(b[n + k]);
      n += size;
    }
  }
  return new TextDecoder('utf-8').decode(Uint8Array.from(out));
}

/** jsonwire.ConsumeLiteral: the literal `lit` at b[pos], or its error. Returns the end position. */
function consumeLiteral(b, pos, lit) {
  for (let i = 0; i < lit.length; i += 1) {
    if (pos + i >= b.length) goFail('unexpected EOF');
    if (b[pos + i] !== lit.charCodeAt(i)) {
      invalidChar(b, pos + i, `in literal ${lit} (expecting '${lit[i]}')`);
    }
  }
  return pos + lit.length;
}

/** jsonwire.ConsumeNumber over the number at b[pos]: returns the end position. */
function consumeNumber(b, pos) {
  let n = pos;
  if (b[n] === 0x2d) n += 1;
  if (n >= b.length) goFail('unexpected EOF');
  if (b[n] === 0x30) n += 1;
  else if (b[n] >= 0x31 && b[n] <= 0x39) {
    n += 1;
    while (n < b.length && isDigit(b[n])) n += 1;
  } else invalidChar(b, n, 'in number (expecting digit)');
  if (n < b.length && b[n] === 0x2e) {
    n += 1;
    if (n >= b.length) goFail('unexpected EOF');
    if (!isDigit(b[n])) invalidChar(b, n, 'in number (expecting digit)');
    while (n < b.length && isDigit(b[n])) n += 1;
  }
  if (n < b.length && (b[n] === 0x65 || b[n] === 0x45)) {
    n += 1;
    if (n < b.length && (b[n] === 0x2d || b[n] === 0x2b)) n += 1;
    if (n >= b.length) goFail('unexpected EOF');
    if (!isDigit(b[n])) invalidChar(b, n, 'in number (expecting digit)');
    while (n < b.length && isDigit(b[n])) n += 1;
  }
  return n;
}

// ---------------------------------------------------------------------------
// ast.NumberChecked: the range check on a parsed number's text.
// ---------------------------------------------------------------------------

/** The exact binary exponent (MantExp) of M x 10^k, M > 0: floor(log2(value)) + 1, as a BigInt. */
function mantExp(M, k) {
  if (k > 200000n || k < -200000n) {
    // Far past every threshold but the big.Float underflow bound; a double's
    // precision is far more than the gap to any boundary this can decide.
    const approx = (M.toString(2).length - 1) + Number(k) * 3.3219280948873623;
    return BigInt(Math.floor(approx)) + 1n;
  }
  const num = k >= 0n ? M * 10n ** k : M;
  const den = k >= 0n ? 1n : 10n ** -k;
  let e = BigInt(num.toString(2).length - den.toString(2).length);
  const cmp = (exp) => {
    if (exp >= 0n) {
      const rhs = den << exp;
      return num < rhs ? -1 : num > rhs ? 1 : 0;
    }
    const lhs = num << -exp;
    return lhs < den ? -1 : lhs > den ? 1 : 0;
  };
  while (cmp(e) < 0) e -= 1n;
  while (cmp(e + 1n) >= 0) e += 1n;
  return e + 1n;
}

/** ast.NumberChecked over the number text `text`: throws the builtin error of `name` when out of range. */
function checkNumber(name, text) {
  let i = -1;
  for (let k = 0; k < text.length; k += 1) {
    if (text[k] === 'e' || text[k] === 'E') {
      i = k;
      break;
    }
  }
  if (i < 0) return;
  let exp = null;
  try {
    exp = BigInt(text.slice(i + 1));
  } catch {
    exp = null;
  }
  if (exp !== null && exp <= INT64_MAX && exp >= INT64_MIN) {
    // smallExponent, with Go's int64 wraparound: -exp of the minimum int64 is
    // itself, and i+|exp| near the top of the range wraps negative — both read
    // as "small" there (measured: 1e9223372036854775807 is accepted).
    const abs = exp === INT64_MIN ? INT64_MIN : exp < 0n ? -exp : exp;
    const sum = BigInt(i) + abs;
    const wrapped = ((sum + 9223372036854775808n) % 18446744073709551616n) - 9223372036854775808n;
    if (wrapped <= 25000n) return;
  }
  // validateNumber: math/big's scan first, then the MantExp bound.
  if (exp === null || exp > INT64_MAX || exp < INT64_MIN) {
    throw builtinError(name, 'invalid number: invalid float');
  }
  const mantissa = text.slice(0, i);
  const dot = mantissa.indexOf('.');
  const intDigits = dot < 0 ? mantissa.replace('-', '') : mantissa.slice(0, dot).replace('-', '');
  const fracDigits = dot < 0 ? 0 : mantissa.length - dot - 1;
  const digits = dot < 0 ? intDigits : intDigits + mantissa.slice(dot + 1);
  const M = BigInt(digits);
  if (M === 0n) return;
  const exp2 = BigInt(M.toString(2).length) + exp - BigInt(fracDigits);
  if (exp2 > BIG_MAX_EXP || exp2 < BIG_MIN_EXP) {
    throw builtinError(name, 'invalid number: invalid float');
  }
  const E = mantExp(M, exp - BigInt(fracDigits));
  if (E > MAX_NUMBER_EXP) throw builtinError(name, 'invalid number: number too big');
  if (E < -MAX_NUMBER_EXP && E >= BIG_MIN_EXP) throw builtinError(name, 'invalid number: number too big');
  // E < BIG_MIN_EXP underflows math/big's Float to zero, which OPA accepts.
}

/** A scalar at b[pos] (string, literal or number; `name` null skips the number range check): [value, endPosition]. */
function parseScalar(name, b, pos) {
  const c = b[pos];
  if (c === 0x22) {
    const end = consumeString(b, pos);
    return [unquote(b, pos, end), end];
  }
  if (c === 0x74) return [true, consumeLiteral(b, pos, 'true')];
  if (c === 0x66) return [false, consumeLiteral(b, pos, 'false')];
  if (c === 0x6e) return [null, consumeLiteral(b, pos, 'null')];
  if (c === 0x2d || isDigit(c)) {
    const end = consumeNumber(b, pos);
    const text = String.fromCharCode(...b.subarray(pos, end));
    if (name !== null) checkNumber(name, text);
    return [new RegoNumber(text), end];
  }
  return invalidChar(b, pos, 'at start of value');
}

/** An object key at b[pos]: [key, endPosition]. */
function parseKey(b, pos) {
  if (b[pos] !== 0x22) invalidChar(b, pos, `at start of string (expecting '"')`);
  const end = consumeString(b, pos);
  return [unquote(b, pos, end), end];
}

/**
 * One JSON value at b[pos] (the jsontext ReadValue of the decoder), built as a Rego value:
 * [value, endPosition]. Iterative, like core/json.js, so the 10000-deep nesting Go allows is safe.
 */
function parseValue(name, b, pos) {
  const stack = [];
  let p = pos;
  let value;
  let have = false;
  for (;;) {
    if (!have) {
      if (p >= b.length) goFail('unexpected EOF');
      const c = b[p];
      if (c === 0x7b) {
        if (stack.length >= MAX_DEPTH) goFail('exceeded max depth');
        p = skipWSReq(b, p + 1);
        if (b[p] === 0x7d) {
          p += 1;
          value = objectOf([]);
          have = true;
          continue;
        }
        const [key, afterKey] = parseKey(b, p);
        p = skipWSReq(b, afterKey);
        if (b[p] !== 0x3a) invalidChar(b, p, "after object name (expecting ':')");
        p = skipWSReq(b, p + 1);
        stack.push({ kind: 'object', pairs: [], key });
        continue;
      }
      if (c === 0x5b) {
        if (stack.length >= MAX_DEPTH) goFail('exceeded max depth');
        p = skipWSReq(b, p + 1);
        if (b[p] === 0x5d) {
          p += 1;
          value = arrayOf([]);
          have = true;
          continue;
        }
        stack.push({ kind: 'array', items: [] });
        continue;
      }
      [value, p] = parseScalar(name, b, p);
      have = true;
      continue;
    }
    if (stack.length === 0) return [value, p];
    const top = stack[stack.length - 1];
    if (top.kind === 'array') {
      top.items.push(value);
      have = false;
      p = skipWSReq(b, p);
      if (b[p] === 0x2c) {
        p = skipWSReq(b, p + 1);
        continue;
      }
      if (b[p] === 0x5d) {
        p += 1;
        stack.pop();
        value = arrayOf(top.items);
        have = true;
        continue;
      }
      invalidChar(b, p, "after array element (expecting ',' or ']')");
    } else {
      top.pairs.push([top.key, value]);
      have = false;
      p = skipWSReq(b, p);
      if (b[p] === 0x2c) {
        p = skipWSReq(b, p + 1);
        const [key, afterKey] = parseKey(b, p);
        p = skipWSReq(b, afterKey);
        if (b[p] !== 0x3a) invalidChar(b, p, "after object name (expecting ':')");
        p = skipWSReq(b, p + 1);
        top.key = key;
        continue;
      }
      if (b[p] === 0x7d) {
        p += 1;
        stack.pop();
        value = objectOf(top.pairs);
        have = true;
        continue;
      }
      invalidChar(b, p, "after object value (expecting ',' or '}')");
    }
  }
}

/**
 * util.UnmarshalJSON's trailing check: after the value, one decoder Token(). A null token (or the end of
 * the text) is accepted; any other token is the `error: ...` failure, and a token that does not even scan
 * fails with the scanner's words.
 */
function checkTrailing(b, pos) {
  const p = skipWS(b, pos);
  if (p >= b.length) return;
  const c = b[p];
  if (c === 0x7b) goFail(`error: invalid character '{' after top-level value`);
  if (c === 0x5b) goFail(`error: invalid character '[' after top-level value`);
  if (c === 0x22) {
    const end = consumeString(b, p);
    goFail(`error: invalid character '${unquote(b, p, end)}' after top-level value`);
  }
  if (c === 0x74) {
    consumeLiteral(b, p, 'true');
    goFail(`error: invalid character '%!s(bool=true)' after top-level value`);
  }
  if (c === 0x66) {
    consumeLiteral(b, p, 'false');
    goFail(`error: invalid character '%!s(bool=false)' after top-level value`);
  }
  if (c === 0x6e) {
    consumeLiteral(b, p, 'null');
    return; // a null token reads as (nil, nil): not an error, and nothing after it is examined
  }
  if (c === 0x2d || isDigit(c)) {
    const end = consumeNumber(b, p);
    goFail(`error: invalid character '${String.fromCharCode(...b.subarray(p, end))}' after top-level value`);
  }
  invalidChar(b, p, 'at start of value');
}

/** The whole validity scan of `text` (json.Valid: no number range check, no trailing token): true, or a GoJsonError. */
function scanOnly(b) {
  const p = skipWS(b, 0);
  if (p >= b.length) goFail('EOF');
  const [, end] = parseValue(null, b, p);
  if (skipWS(b, end) < b.length) goFail('trailing data');
  return true;
}

// unmarshal(name, text): the value of the JSON `text`; throws the eval_builtin_error of the builtin `name`.
export function unmarshal(name, text) {
  const b = utf8Bytes(text);
  try {
    const p = skipWS(b, 0);
    if (p >= b.length) goFail('EOF');
    const [value, end] = parseValue(name, b, p);
    checkTrailing(b, end);
    return value;
  } catch (error) {
    if (error instanceof GoJsonError) throw builtinError(name, error.message);
    throw error;
  }
}

/** json.is_valid(text): Go's json.Valid — one value and nothing else; never an error. */
export function isValid(text) {
  if (typeof text !== 'string') return false;
  try {
    return scanOnly(utf8Bytes(text));
  } catch {
    return false;
  }
}

defineBuiltin('json.unmarshal', {
  fn: ([text]) => unmarshal('json.unmarshal', operandOf('json.unmarshal', 1, text, 'string')),
});
defineBuiltin('json.is_valid', { fn: ([text]) => isValid(text) });
