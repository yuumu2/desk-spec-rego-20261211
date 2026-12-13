// L055-concat-split: concat, split, strings.split_n. Its row is in DESIGN.md "Leaves".
//
// All three are OPA v1.23.0's builtins, measured case by case
// against the real binary (probes run 2026-12-13 before this file
// was authored; see outcomes/L055-concat-split.md for the measured
// points).
//
// concat(sep, collection) joins the collection's strings with
// `sep` between them (Go's strings.Join over OPA's operand
// checks): the collection is an array, whose elements are taken
// in array order, or a set, whose elements are taken in OPA's
// value order (core compare() order — the set {"b", "a"} joins
// as "a,b"). The empty collection joins to "", and a single
// element joins to itself with no separator. Operand 1 must be a
// string (`concat: operand 1 must be string but got <type>`);
// operand 2 must be a set or an array (`concat: operand 2 must
// be one of {set, array} but got <type>`), and every element
// must be a string — the first non-string element, in iteration
// order, is reported as `concat: operand 2 must be array of
// strings but got array containing <type>` (or `set of strings
// ... set containing <type>` for a set).
//
// split(s, sep) is Go's strings.Split: the parts of `s` around
// each non-overlapping occurrence of `sep`, in order, empty
// parts kept — split("a..b", ".") is ["a", "", "b"] and
// split("abc", "x") is ["abc"]. The empty separator is Go's
// special case: it splits after each Unicode code point, so
// split("test", "") is ["t", "e", "s", "t"], split("😀x", "")
// is ["😀", "x"] (an astral character is one part, never two
// surrogate halves), and split("", "") is [] — the one case
// where an empty subject gives no parts at all; split("", ".")
// is [""]. Both operands must be strings (`split: operand
// <pos> must be string but got <type>`, in operand order).
//
// strings.split_n(s, sep, n) splits exactly as split does and
// then keeps a slice of the parts: the first `n` parts when
// n > 0, the last `-n` parts when n < 0, and no parts when
// n = 0 — so strings.split_n("a.b.c.d", ".", 2) is ["a", "b"]
// (NOT Go's SplitN, whose second part would be the unsplit
// remainder "b.c.d"), strings.split_n("a.b.c.d", ".", -2) is
// ["c", "d"], strings.split_n("abc", "", 2) is ["a", "b"] and
// strings.split_n("abc", "", -2) is ["b", "c"]. Operands 1 and
// 2 must be strings as for split; operand 3 must first be a
// number (`strings.split_n: operand 3 must be number but got
// <type>`) and then an integer in OPA's textual sense — its
// text carries no exponent, its value is whole and it fits an
// int64 — so 2 and 2.0 and -9223372036854775808 are accepted,
// while 1.5, 1e2 and 9223372036854775808 are refused with
// `strings.split_n: operand 3 must be integer number but got
// floating-point number` (the public examples' ex18 case).
// The operand checks run in order 1, 2, 3, each number check
// after its type check.
//
// All error texts above were measured against the real binary
// with --strict-builtin-errors on dynamic (input) values, since
// literal bad operands are caught earlier by the type checker
// as `<name>: invalid argument(s)` (that check is L035's,
// queued ahead of this leaf). In non-strict mode any of these
// failures leaves the call undefined, and an undefined operand
// leaves the call undefined in both modes — both owned by the
// evaluator's builtin-table path, never these functions. No
// operand is ever mutated.
//
// None of the three names is in the evaluator's
// SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap
// holds only equal/neq/gt/gte/lt/lte/plus/minus/mul/div/rem/
// count/internal.member_2/internal.member_3), so registering
// the table entries below is sufficient; nothing is retired
// and no core file is touched.

import { isInteger, toBigInt } from '../core/number.js';
import { operandElementError, operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isSet, isString } from '../core/value.js';

const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;

/** The strings of `collection` in join order, with OPA's element check. */
function stringElements(collection) {
  const elements = isArray(collection) ? collection : collection.values();
  for (const el of elements) {
    if (!isString(el)) throw operandElementError('concat', 2, collection, el, 'string');
  }
  return elements;
}

/** concat(sep, collection): the collection's strings joined with `sep` between them. */
export function concatOf(sep, collection) {
  operandOf('concat', 1, sep, 'string');
  operandOf('concat', 2, collection, 'set', 'array');
  return stringElements(collection).join(sep);
}

/** The parts of Go's strings.Split(s, sep): code points for an empty `sep`, [] for split("", ""). */
export function splitParts(s, sep) {
  if (sep === '') {
    if (s === '') return [];
    return Array.from(s);
  }
  return s.split(sep);
}

/** split(s, sep): every part of `s` around `sep`, as a fresh array. */
export function splitOf(s, sep) {
  operandOf('split', 1, s, 'string');
  operandOf('split', 2, sep, 'string');
  return arrayOf(splitParts(s, sep));
}

/** strings.split_n's number operand, as a BigInt, with OPA's integer check on the number's text. */
function intOperand(value) {
  operandOf('strings.split_n', 3, value, 'number');
  const bi = /[eE]/.test(value.text) || !isInteger(value) ? null : toBigInt(value);
  if (bi === null || bi < INT64_MIN || bi > INT64_MAX) {
    throw operandError('strings.split_n', 3, 'must be integer number but got floating-point number');
  }
  return bi;
}

/** strings.split_n(s, sep, n): split's parts, sliced to the first n (n > 0) or last -n (n < 0). */
export function splitNOf(s, sep, n) {
  operandOf('strings.split_n', 1, s, 'string');
  operandOf('strings.split_n', 2, sep, 'string');
  const count = intOperand(n);
  const parts = splitParts(s, sep);
  if (count === 0n) return arrayOf([]);
  if (count > 0n) {
    return arrayOf(count >= BigInt(parts.length) ? parts : parts.slice(0, Number(count)));
  }
  const take = -count;
  return arrayOf(take >= BigInt(parts.length) ? parts : parts.slice(parts.length - Number(take)));
}

defineBuiltin('concat', { fn: ([sep, collection]) => concatOf(sep, collection) });
defineBuiltin('split', { fn: ([s, sep]) => splitOf(s, sep) });
defineBuiltin('strings.split_n', { fn: ([s, sep, n]) => splitNOf(s, sep, n) });
