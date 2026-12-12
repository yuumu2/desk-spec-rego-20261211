// L071-urlquery: urlquery.encode, .decode, .encode_object, .decode_object (Go's net/url).
// Its row is in DESIGN.md "Leaves".
//
// All four are OPA v1.23.0's builtins over Go's net/url, measured exhaustively against the real
// binary before implementation. encode is url.QueryEscape over the string's UTF-8 bytes: a byte
// that is [A-Za-z0-9] or one of -_.~ stands, a space becomes '+', and every other byte becomes
// %XX with uppercase hex. decode is url.QueryUnescape: '+' becomes a space, %XX (either hex
// case) becomes the byte, and the resulting bytes read as UTF-8 the way Go reads them (an
// invalid byte or truncated sequence becomes U+FFFD, advancing one byte). A '%' not followed by
// two hex digits fails with eval_builtin_error `<name>: invalid URL escape "<esc>"`, where <esc>
// is the '%' and the up-to-two characters after it (Go's EscapeError: "%zz", "%1", "%" at the
// end of a string, "%%3" for "%%32").
//
// encode_object is url.Values.Encode over the object: the entries are taken in compare() order,
// a key stands as itself when it is a string and as its canonical JSON text (jsonOf) otherwise
// (1 -> "1", true -> "true", [1] -> "[1]", {"a": 1} -> "{\"a\":1}", a set as its JSON array), two
// keys landing on the same text collide with the later in compare() order standing whole, the
// keys are then sorted in code point order (Go's string order), and each key joins each of its
// values with '=' and '&', QueryEscape'd. A value is a string, an array of strings (in order)
// or a set of strings (in compare() order); an empty array or set contributes nothing, not even
// the key. Any other value — a number, boolean, null, object, or a composite holding one —
// fails with eval_type_error `urlquery.encode_object: operand 1 values must be string,
// array[string], or set[string]`, however deep in the object it sits.
//
// decode_object is url.ParseQuery: the text splits on '&', empty segments are skipped, a
// segment splits at its first '=' (no '=' means an empty value), keys and values are
// QueryUnescape'd, and repeated keys accumulate their values in order under one key whose value
// is the array of them. A raw ';' anywhere in the text fails first, ahead of any bad escape in
// an earlier segment, with eval_builtin_error `urlquery.decode_object: invalid semicolon
// separator in query` (an escaped %3B is fine); otherwise the first bad escape, scanning
// segments in order and the key before the value in a segment, fails with the decode wording
// above under this name.
//
// Operand errors are the usual ones: operand 1 must be a string for encode, decode and
// decode_object and an object for encode_object, all eval_type_error. In non-strict mode any
// of these failures leaves the call undefined, as usual. None of these names is in the
// evaluator's SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap holds only the
// comparison, arithmetic, count and member names), so nothing is retired — registration alone
// is reached.

import { builtinError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, compareStrings, isArray, isSet, isString, objectOf } from '../core/value.js';
import { jsonOf } from '../result.js';

const ENCODE_NAME = 'urlquery.encode';
const DECODE_NAME = 'urlquery.decode';
const ENCODE_OBJECT_NAME = 'urlquery.encode_object';
const DECODE_OBJECT_NAME = 'urlquery.decode_object';
const HEX = '0123456789ABCDEF';

/** The UTF-8 bytes of `s`, a lone surrogate stored as its three-byte encoding, as Go holds it. */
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
 * One rune from `bytes` at `i`, Go's utf8.DecodeRuneInString: [codePoint, size]; an invalid
 * encoding is [0xFFFD, 1] — a bad lead byte, a missing or out-of-range continuation (the second
 * byte's range narrows for E0/ED/F0/F4), or a truncated sequence.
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

/** The string Go reads from `bytes`: runes as decoded above, U+FFFD for anything invalid. */
function stringOfBytes(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const [cp, size] = decodeRune(bytes, i);
    out += String.fromCodePoint(cp);
    i += size;
  }
  return out;
}

/** Whether byte `b` stands unescaped in a query component (Go's shouldEscape, query mode). */
function stands(b) {
  return (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39)
    || b === 0x2d || b === 0x5f || b === 0x2e || b === 0x7e;
}

/** url.QueryEscape: the UTF-8 bytes of `s`, stood, '+' for a space, %XX uppercase otherwise. */
export function urlqueryEncode(s) {
  operandOf(ENCODE_NAME, 1, s, 'string');
  let out = '';
  for (const b of utf8Bytes(s)) {
    if (stands(b)) out += String.fromCharCode(b);
    else if (b === 0x20) out += '+';
    else out += `%${HEX[b >> 4]}${HEX[b & 0x0f]}`;
  }
  return out;
}

function hexVal(b) {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  return -1;
}

const GO_ESCAPES = { 0x07: '\\a', 0x08: '\\b', 0x09: '\\t', 0x0a: '\\n', 0x0b: '\\v', 0x0c: '\\f', 0x0d: '\\r' };
const PRINTABLE = /[\p{L}\p{M}\p{N}\p{P}\p{S} ]/u;

/**
 * Go's strconv.Quote of the byte string `bytes` (what EscapeError.Error() prints): printable
 * runes stand (a '"' or '\' is backslashed, the named control escapes are used), a byte that is
 * not a whole printable rune becomes \xNN, and a non-printable rune becomes \uXXXX / \UXXXXXXXX.
 */
function goQuote(bytes) {
  let out = '"';
  for (let i = 0; i < bytes.length;) {
    const [cp, size] = decodeRune(bytes, i);
    if (size === 1 && cp === 0xfffd && bytes[i] >= 0x80) {
      out += `\\x${HEX[bytes[i] >> 4]}${HEX[bytes[i] & 0x0f]}`.toLowerCase();
    } else if (cp === 0x22) out += '\\"';
    else if (cp === 0x5c) out += '\\\\';
    else if (GO_ESCAPES[cp] !== undefined) out += GO_ESCAPES[cp];
    else if (PRINTABLE.test(String.fromCodePoint(cp))) out += String.fromCodePoint(cp);
    else if (cp < 0x80) out += `\\x${HEX[cp >> 4]}${HEX[cp & 0x0f]}`.toLowerCase();
    else if (cp <= 0xffff) out += `\\u${cp.toString(16).padStart(4, '0')}`;
    else out += `\\U${cp.toString(16).padStart(8, '0')}`;
    i += size;
  }
  return `${out}"`;
}

/**
 * url.QueryUnescape of `s` as builtin `name` runs it: '+' a space, %XX a byte, the bytes then
 * read as UTF-8. A bad escape throws eval_builtin_error naming '%'+the up-to-two bytes after it,
 * quoted Go's way (see goQuote).
 */
function unescape(name, s) {
  const bytes = utf8Bytes(s);
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0x2b) { out.push(0x20); continue; }
    if (b !== 0x25) { out.push(b); continue; }
    const hi = i + 1 < bytes.length ? hexVal(bytes[i + 1]) : -1;
    const lo = i + 2 < bytes.length ? hexVal(bytes[i + 2]) : -1;
    if (hi < 0 || lo < 0) {
      throw builtinError(name, `invalid URL escape ${goQuote(bytes.slice(i, i + 3))}`);
    }
    out.push((hi << 4) | lo);
    i += 2;
  }
  return stringOfBytes(out);
}

/** url.QueryUnescape. */
export function urlqueryDecode(s) {
  operandOf(DECODE_NAME, 1, s, 'string');
  return unescape(DECODE_NAME, s);
}

/** The strings of an encode_object value, or the values error when it holds anything else. */
function valueStrings(value) {
  if (isString(value)) return [value];
  if (isArray(value) || isSet(value)) {
    const items = isSet(value) ? value.values() : value;
    const out = [];
    for (const item of items) {
      if (!isString(item)) {
        throw operandError(ENCODE_OBJECT_NAME, 1, 'values must be string, array[string], or set[string]');
      }
      out.push(item);
    }
    return out;
  }
  throw operandError(ENCODE_OBJECT_NAME, 1, 'values must be string, array[string], or set[string]');
}

/** url.Values.Encode over `obj`: see the header for key stringification, collision and sort. */
export function urlqueryEncodeObject(obj) {
  operandOf(ENCODE_OBJECT_NAME, 1, obj, 'object');
  const byKey = new Map();
  for (const [key, value] of obj.entries()) {
    byKey.set(isString(key) ? key : jsonOf(key), valueStrings(value));
  }
  const keys = [...byKey.keys()].sort(compareStrings);
  const parts = [];
  for (const key of keys) {
    for (const value of byKey.get(key)) {
      parts.push(`${urlqueryEncode(key)}=${urlqueryEncode(value)}`);
    }
  }
  return parts.join('&');
}

/** url.ParseQuery: see the header for segment, semicolon and escape-error handling. */
export function urlqueryDecodeObject(s) {
  operandOf(DECODE_OBJECT_NAME, 1, s, 'string');
  if (s.includes(';')) {
    throw builtinError(DECODE_OBJECT_NAME, 'invalid semicolon separator in query');
  }
  const byKey = new Map();
  for (const segment of s.split('&')) {
    if (segment === '') continue;
    const eq = segment.indexOf('=');
    const key = unescape(DECODE_OBJECT_NAME, eq < 0 ? segment : segment.slice(0, eq));
    const value = unescape(DECODE_OBJECT_NAME, eq < 0 ? '' : segment.slice(eq + 1));
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(value);
  }
  return objectOf([...byKey.entries()].map(([k, vs]) => [k, arrayOf(vs)]));
}

defineBuiltin('urlquery.encode', { fn: ([s]) => urlqueryEncode(s) });
defineBuiltin('urlquery.decode', { fn: ([s]) => urlqueryDecode(s) });
defineBuiltin('urlquery.encode_object', { fn: ([obj]) => urlqueryEncodeObject(obj) });
defineBuiltin('urlquery.decode_object', { fn: ([s]) => urlqueryDecodeObject(s) });
