// L059-search: contains, indexof, indexof_n, strings.count (code point indices). Its row is in
// DESIGN.md "Leaves".
//
// All four are OPA v1.23.0's builtins, measured case by case
// against the real binary (probes run 2026-12-14 before this
// file was authored; see outcomes/L059-search.md for the
// measured points).
//
// contains(s, substr) is Go's strings.Contains: a plain
// substring test, so the empty substring always matches
// (contains("", "") is true) and a substring longer than
// the string never does.
//
// indexof(s, substr) returns the index of the first
// occurrence of substr in s, or -1 when there is none.
// indexof_n(s, substr) returns the indices of every
// occurrence, overlapping ones included (indexof_n("aaaa",
// "aa") is [0, 1, 2]), or the empty array when there is
// none. Both indices count Unicode code points (runes),
// not bytes and not UTF-16 code units: indexof("😀ab",
// "b") is 2 and indexof("μx", "x") is 1. Both refuse an
// empty substr with the eval_builtin_error
// `indexof: empty search character` (resp. `indexof_n:
// empty search character`) — measured on the real binary
// in strict mode; in non-strict mode the failure leaves
// the call undefined.
//
// strings.count(s, substr) is Go's strings.Count: the
// number of non-overlapping occurrences (strings.count(
// "11111", "11") is 2, strings.count("aaaa", "aa") is 2),
// except that an empty substr counts one more than the
// number of code points in s (strings.count("dummy", "")
// is 6, strings.count("", "") is 1, strings.count("éé",
// "") is 3).
//
// Both operands of every builtin must be strings
// (`<name>: operand <pos> must be string but got <type>`,
// checked in operand order, before the empty-search check:
// indexof(1, "") reports operand 1, measured). All error
// texts above were measured against the real binary with
// --strict-builtin-errors on dynamic (input) values, since
// literal bad operands are caught earlier by the type
// checker as `<name>: invalid argument(s)` (that check is
// L035's, queued ahead of this leaf). In non-strict mode
// any of these failures leaves the call undefined, and an
// undefined operand leaves the call undefined in both
// modes — both owned by the evaluator's builtin-table
// path, never these functions. No operand is ever mutated.
//
// None of the four names is in the evaluator's
// SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap
// holds only equal/neq/gt/gte/lt/lte/plus/minus/mul/div/rem/
// count/internal.member_2/internal.member_3), so registering
// the table entries below is sufficient; nothing is retired
// and no core file is touched.

import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

/** The code points (runes) of a string, as an array of one-code-point strings. */
function runes(s) {
  return [...s];
}

/** First index of needleRunes in hayRunes at or after `from`, or -1. */
function indexFrom(hayRunes, needleRunes, from) {
  const n = needleRunes.length;
  for (let i = from; i + n <= hayRunes.length; i += 1) {
    let ok = true;
    for (let j = 0; j < n; j += 1) {
      if (hayRunes[i + j] !== needleRunes[j]) { ok = false; break; }
    }
    if (ok) return i;
  }
  return -1;
}

/** contains(s, substr): Go's strings.Contains. */
export function containsOf(s, substr) {
  operandOf('contains', 1, s, 'string');
  operandOf('contains', 2, substr, 'string');
  return s.includes(substr);
}

/** indexof(s, substr): code point index of the first occurrence, or -1; empty substr is an error. */
export function indexOfOf(s, substr) {
  operandOf('indexof', 1, s, 'string');
  operandOf('indexof', 2, substr, 'string');
  if (substr === '') throw builtinError('indexof', 'empty search character');
  return num(BigInt(indexFrom(runes(s), runes(substr), 0)));
}

/** indexof_n(s, substr): code point indices of every (overlapping) occurrence; empty substr is an error. */
export function indexOfNOf(s, substr) {
  operandOf('indexof_n', 1, s, 'string');
  operandOf('indexof_n', 2, substr, 'string');
  if (substr === '') throw builtinError('indexof_n', 'empty search character');
  const hay = runes(s);
  const needle = runes(substr);
  const out = [];
  for (let from = 0; ;) {
    const i = indexFrom(hay, needle, from);
    if (i === -1) return arrayOf(out);
    out.push(num(BigInt(i)));
    from = i + 1;
  }
}

/** strings.count(s, substr): Go's strings.Count — non-overlapping; empty substr is rune count + 1. */
export function stringsCountOf(s, substr) {
  operandOf('strings.count', 1, s, 'string');
  operandOf('strings.count', 2, substr, 'string');
  const hay = runes(s);
  if (substr === '') return num(BigInt(hay.length + 1));
  const needle = runes(substr);
  let count = 0;
  for (let from = 0; ;) {
    const i = indexFrom(hay, needle, from);
    if (i === -1) return num(BigInt(count));
    count += 1;
    from = i + needle.length;
  }
}

defineBuiltin('contains', { fn: ([s, substr]) => containsOf(s, substr) });
defineBuiltin('indexof', { fn: ([s, substr]) => indexOfOf(s, substr) });
defineBuiltin('indexof_n', { fn: ([s, substr]) => indexOfNOf(s, substr) });
defineBuiltin('strings.count', { fn: ([s, substr]) => stringsCountOf(s, substr) });
