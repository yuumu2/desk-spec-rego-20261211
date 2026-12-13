// L045-min-max: max, min over arrays and sets. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's max and min (v1/topdown/aggregates.go, builtinMax /
// builtinMin): the greatest (resp. least) element of an array or a set
// under ast.Compare, the total order of values — by type first
// (null < boolean < number < string < array < object < set), then
// within the type. core/value.js's compare() is exactly that order
// (it is L015-compare's, landed), so each builtin here is one fold of
// compare() over the elements: mixed-type collections are decided by
// the type order, so max([1, "a", null, true]) is "a" and
// min([1, "a", null, true]) is null, nested arrays, objects and sets
// compare structurally, and numbers compare exactly however large
// (max([100000000000000000000, 2]) is the big number) — all measured
// against the real binary. A set's elements are already deduplicated
// by value and iterate in compare() order, but the fold does not rely
// on that: it scans every element either way.
//
// An empty array or an empty set has no greatest or least element:
// OPA leaves the call undefined (builtinMax/builtinMin return no
// result), in strict mode as well — it is not an error. Returning
// undefined from the function below is exactly that: the evaluator's
// builtin-table path emits no result for an undefined return.
//
// The operand must be a set or an array, in that catalogue order:
// any other value is OPA's eval_type_error
// `<name>: operand 1 must be one of {set, array} but got <type>`,
// measured against the real binary with --strict-builtin-errors on
// dynamic (input) values, since literal bad operands are caught
// earlier by the type checker as `<name>: invalid argument(s)` (that
// check is L035's, queued ahead of this leaf). In non-strict mode
// the error leaves the call undefined, and an undefined operand
// leaves the call undefined in both modes — both owned by the
// evaluator's builtin-table path, never this function.
//
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap
// (checked at cee8630: the stopgap holds only equal/neq/gt/gte/lt/
// lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entries below is
// sufficient; nothing is retired and no core file is touched.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { compare, isArray } from '../core/value.js';

/** The elements of an array or set operand of builtin `name`, with OPA's operand check. */
function elementsOf(name, v) {
  operandOf(name, 1, v, 'set', 'array');
  return isArray(v) ? v : v.values();
}

/** The greatest element of `v` under compare(), or undefined when `v` is empty. */
export function maxOf(v) {
  const elements = elementsOf('max', v);
  let best;
  for (const el of elements) {
    if (best === undefined || compare(el, best) > 0) best = el;
  }
  return best;
}

/** The least element of `v` under compare(), or undefined when `v` is empty. */
export function minOf(v) {
  const elements = elementsOf('min', v);
  let best;
  for (const el of elements) {
    if (best === undefined || compare(el, best) < 0) best = el;
  }
  return best;
}

defineBuiltin('max', { fn: ([v]) => maxOf(v) });
defineBuiltin('min', { fn: ([v]) => minOf(v) });
