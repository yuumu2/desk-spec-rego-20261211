// L046-sort: sort. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's sort (v1/topdown/aggregates.go, builtinSort): the
// elements of an array or a set, as a new array, in ascending order
// under ast.Compare, the total order of values — by type first
// (null < boolean < number < string < array < object < set), then
// within the type. core/value.js's compare() is exactly that order
// (it is L015-compare's, landed), so the builtin here is one sort
// by compare() over the operand's elements: mixed-type collections
// are decided by the type order, so sort([{}, [], "a", 1, true,
// null, false]) is [null, false, true, 1, "a", [], {}], an object
// sorts before a set (sort([{1}, {"a": 1}]) is [{"a": 1}, {1}]),
// nested arrays, objects and sets compare structurally, strings
// compare by code point, and numbers compare exactly however large
// or precise (sort([3.5, 3, 3.25, -2.5, 3.50, 1e0, 0.5]) keeps both
// spellings of 3.5, in input order among equals) — all measured
// against the real binary.
//
// A set's elements are already deduplicated by value; an array's
// duplicates are kept. The operand itself is never mutated: the
// elements are copied before sorting, and the result is a fresh
// frozen array. An empty array or an empty set sorts to the empty
// array — defined, not an error, in both modes (unlike max/min).
//
// The operand must be a set or an array, in that catalogue order:
// any other value is OPA's eval_type_error
// `sort: operand 1 must be one of {set, array} but got <type>`,
// measured against the real binary with --strict-builtin-errors on
// dynamic (input) values, since literal bad operands are caught
// earlier by the type checker as `sort: invalid argument(s)` (that
// check is L035's, queued ahead of this leaf). In non-strict mode
// the error leaves the call undefined, and an undefined operand
// leaves the call undefined in both modes — both owned by the
// evaluator's builtin-table path, never this function.
//
// This name is not in the evaluator's SIMPLE_BUILTINS stopgap
// (checked at cee8630: the stopgap holds only equal/neq/gt/gte/lt/
// lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entry below is
// sufficient; nothing is retired and no core file is touched.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, compare, isArray } from '../core/value.js';

/** The elements of `v` as a new array sorted by compare(), with OPA's operand check. */
export function sortedOf(v) {
  operandOf('sort', 1, v, 'set', 'array');
  const elements = isArray(v) ? [...v] : [...v.values()];
  elements.sort(compare);
  return arrayOf(elements);
}

defineBuiltin('sort', { fn: ([v]) => sortedOf(v) });
