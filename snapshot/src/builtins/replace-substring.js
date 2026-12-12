// L060-replace-substring: replace, strings.replace_n, substring. Its row is in DESIGN.md "Leaves".
//
// All three are OPA v1.23.0's builtins (v1/topdown strings.go), measured case by case against the real
// binary. replace and strings.replace_n are Go's strings.NewReplacer over the strings' UTF-8 bytes —
// NOT strings.ReplaceAll: the scan is byte by byte, at each byte position the patterns are tried in
// order and the first that matches wins, a match is never re-scanned and matches never overlap. The
// pattern order for strings.replace_n is the pattern object's key order; two patterns that both match
// at one position are always prefix-related, so the key order makes the shorter one win (`{"aa": "L",
// "a": "S"}` on "aa" is "SS", `{"f": "x", "foo": "xxx"}` on "foobar" is "xoobar") — the order the
// pairs were written in the object literal is irrelevant. An empty pattern matches at every byte
// position: its replacement is written, and then a non-empty pattern matching at the same position is
// applied too, or, if there is none, one byte is copied and the scan advances one byte (`{"": "X",
// "a": "Y"}` on "ab" is "XYXbX"; `{"": "X"}` on a 4-byte character writes X between the character's
// bytes, and the result's broken UTF-8 reads back with one U+FFFD per stray byte, exactly as OPA's
// own JSON output shows it). replace is the same replacer with a single pair, so `replace(s, "", t)`
// inserts `t` at every byte position too.
//
// substring works on runes (code points), not bytes: substring(s, start, length) is the `length` runes
// of `s` from rune `start`; a negative length (any of them, not just -1) means "to the end", a start
// past the end or a length running past the end is clamped to what is there, and a negative start is
// the eval_builtin_error `substring: negative offset`. Its two number operands are read as Go ints:
// a number counts as an integer only when its text carries no exponent, its value is whole and it
// fits in an int64 — `1e2`, `1.5` and 9223372036854775808 are all refused with the eval_type_error
// `substring: operand <pos> must be integer number but got floating-point number`, while `100.0` and
// a computed 100 (whose texts are plain) are accepted. The operands are taken in order 1, 2, 3 — for
// each number operand its type check and then its integer check — and the negative-offset check
// comes last.
//
// The remaining errors are OPA's words, measured against the real binary with --strict-builtin-errors
// on dynamic (input) values, since literal bad operands are caught earlier by the type checker as
// `<name>: invalid argument(s)` (that check is L035's, queued ahead of this leaf): every operand of
// replace must be a string (`replace: operand <pos> must be string but got <type>`), substring's
// operand 1 a string and operands 2 and 3 numbers (`must be number`), strings.replace_n's operand 1
// an object and operand 2 a string, all in operand order. strings.replace_n then walks the pattern
// object's entries in key order and reports the first whose key is not a string (`strings.replace_n:
// operand 1 non-string key found in pattern object`) or whose value is not a string (`... non-string
// value found in pattern object`), both eval_type_error. In non-strict mode any of these failures
// leaves the call undefined, as usual.
//
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap (checked at cee8630: the stopgap
// holds only the comparison, arithmetic, count and member names), so nothing is retired —
// registration alone is reached.

import { CODES, regoError } from '../core/errors.js';
import { isInteger, toBigInt } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isString } from '../core/value.js';

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;

// ---------------------------------------------------------------------------
// UTF-8 bytes: Go works on the UTF-8 bytes of a string. A lone surrogate in the operand is stored by
// Go as its three-byte encoding, so encode it that way (the same encoding L067-json-unmarshal uses).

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

/**
 * The JS string of a byte string the way Go's own text output shows it: each valid UTF-8 sequence
 * (Go's utf8.DecodeRune rules — no overlong forms, no surrogates, nothing past U+10FFFF) decodes to
 * its code point, and every other byte becomes one U+FFFD, consuming exactly that one byte.
 */
function stringFromBytes(bytes) {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
      i += 1;
      continue;
    }
    let size = 0;
    let lo = 0x80;
    let hi = 0xbf;
    if (b0 >= 0xc2 && b0 <= 0xdf) size = 2;
    else if (b0 === 0xe0) { size = 3; lo = 0xa0; }
    else if (b0 >= 0xe1 && b0 <= 0xec) size = 3;
    else if (b0 === 0xed) { size = 3; hi = 0x9f; }
    else if (b0 >= 0xee && b0 <= 0xef) size = 3;
    else if (b0 === 0xf0) { size = 4; lo = 0x90; }
    else if (b0 >= 0xf1 && b0 <= 0xf3) size = 4;
    else if (b0 === 0xf4) { size = 4; hi = 0x8f; }
    const ok = size > 0 && i + size <= bytes.length
      && bytes[i + 1] >= lo && bytes[i + 1] <= hi
      && (size < 3 || (bytes[i + 2] & 0xc0) === 0x80)
      && (size < 4 || (bytes[i + 3] & 0xc0) === 0x80);
    if (!ok) {
      out += '�';
      i += 1;
      continue;
    }
    let cp = size === 2 ? b0 & 0x1f : size === 3 ? b0 & 0x0f : b0 & 0x07;
    for (let j = 1; j < size; j += 1) cp = (cp << 6) | (bytes[i + j] & 0x3f);
    out += String.fromCodePoint(cp);
    i += size;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Go's strings.NewReplacer over bytes: `pairs` are [old, new] byte strings in priority order.

function replaceBytes(pairs, subject) {
  const empty = pairs.find(([old]) => old.length === 0);
  const pats = pairs.filter(([old]) => old.length > 0);
  const out = [];
  let i = 0;
  while (i < subject.length) {
    if (empty !== undefined) out.push(...empty[1]);
    let matched = false;
    for (const [old, replacement] of pats) {
      if (i + old.length > subject.length) continue;
      let same = true;
      for (let j = 0; j < old.length; j += 1) {
        if (subject[i + j] !== old[j]) { same = false; break; }
      }
      if (same) {
        out.push(...replacement);
        i += old.length;
        matched = true;
        break;
      }
    }
    if (!matched) {
      out.push(subject[i]);
      i += 1;
    }
  }
  if (empty !== undefined) out.push(...empty[1]);
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------------------
// The three builtins

/** replace(s, old, new): every non-overlapping occurrence of `old` in `s` replaced by `new`. */
export function replaceAll(s, old, replacement) {
  operandOf('replace', 1, s, 'string');
  operandOf('replace', 2, old, 'string');
  operandOf('replace', 3, replacement, 'string');
  return stringFromBytes(replaceBytes([[utf8Bytes(old), utf8Bytes(replacement)]], utf8Bytes(s)));
}

/** strings.replace_n(patterns, s): the replacer of the pattern object's pairs, in key order. */
export function replaceN(patterns, s) {
  operandOf('strings.replace_n', 1, patterns, 'object');
  operandOf('strings.replace_n', 2, s, 'string');
  const pairs = [];
  for (const [k, v] of patterns.entries()) {
    if (!isString(k)) {
      throw regoError(CODES.evalType, 'strings.replace_n: operand 1 non-string key found in pattern object');
    }
    if (!isString(v)) {
      throw regoError(CODES.evalType, 'strings.replace_n: operand 1 non-string value found in pattern object');
    }
    pairs.push([utf8Bytes(k), utf8Bytes(v)]);
  }
  return stringFromBytes(replaceBytes(pairs, utf8Bytes(s)));
}

/** substring's number operand at `pos`, as a BigInt, with OPA's integer check on the number's text. */
function intOperand(pos, value) {
  operandOf('substring', pos, value, 'number');
  const bi = /[eE]/.test(value.text) || !isInteger(value) ? null : toBigInt(value);
  if (bi === null || bi < INT64_MIN || bi > INT64_MAX) {
    throw regoError(CODES.evalType, `substring: operand ${pos} must be integer number but got floating-point number`);
  }
  return bi;
}

/** substring(s, start, length): the `length` runes of `s` from rune `start`; a negative length is the rest. */
export function substring(s, start, length) {
  operandOf('substring', 1, s, 'string');
  const from = intOperand(2, start);
  const len = intOperand(3, length);
  if (from < 0n) throw builtinError('substring', 'negative offset');
  const runes = Array.from(s);
  if (from >= BigInt(runes.length)) return '';
  const lo = Number(from);
  if (len < 0n) return runes.slice(lo).join('');
  const hi = len >= BigInt(runes.length - lo) ? runes.length : lo + Number(len);
  return runes.slice(lo, hi).join('');
}

defineBuiltin('replace', { fn: ([s, old, replacement]) => replaceAll(s, old, replacement) });
defineBuiltin('strings.replace_n', { fn: ([patterns, s]) => replaceN(patterns, s) });
defineBuiltin('substring', { fn: ([s, start, length]) => substring(s, start, length) });
