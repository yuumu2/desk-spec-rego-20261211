// L048-array-reverse-flatten: array.reverse, array.flatten. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's array.reverse (v1/topdown/array.go,
// builtinArrayReverse): the elements of the array in reverse
// order, as a new array. The operand is never mutated and the
// result is a fresh frozen array; an empty array reverses to the
// empty array. The operand must be an array: any other value is
// OPA's eval_type_error
// `array.reverse: operand 1 must be array but got <type>`,
// measured against the real binary with --strict-builtin-errors
// on dynamic (input) values, since literal bad operands are
// caught earlier by the type checker as
// `array.reverse: invalid argument(s)` (that check is L035's,
// queued ahead of this leaf).
//
// OPA v1.23.0's array.flatten (builtinArrayFlatten): the array
// flattened by exactly ONE level — each element that is itself
// an array is replaced, in place, by its elements, and every
// other element (a scalar, an object, a set, or an array nested
// deeper inside a spliced element) is kept as it is. So
// array.flatten([1, [2, [3, [4]]]]) is [1, 2, [3, [4]]],
// array.flatten([[[1]]]) is [[1]] and
// array.flatten([[], [[]], 1]) is [[], 1] — flattening is NOT
// recursive, all measured against the real binary. The result
// is a fresh frozen array and the operand is never mutated. An
// empty array flattens to the empty array. The operand check is
// OPA's, as for reverse:
// `array.flatten: operand 1 must be array but got <type>`.
//
// In non-strict mode every error above leaves the call
// undefined, and an undefined operand leaves the call undefined
// in both modes — both owned by the evaluator's builtin-table
// path, never these functions.
//
// Neither name is in the evaluator's SIMPLE_BUILTINS stopgap
// (checked at cee8630: the stopgap holds only equal/neq/gt/gte/
// lt/lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entries below
// is sufficient; nothing is retired and no core file is
// touched.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray } from '../core/value.js';

/** The elements of `arr` in reverse order, as a fresh array, with OPA's operand check. */
export function reversedOf(arr) {
  operandOf('array.reverse', 1, arr, 'array');
  return arrayOf([...arr].reverse());
}

/** `arr` flattened by one level, as a fresh array, with OPA's operand check. */
export function flattenedOf(arr) {
  operandOf('array.flatten', 1, arr, 'array');
  const out = [];
  for (const el of arr) {
    if (isArray(el)) out.push(...el);
    else out.push(el);
  }
  return arrayOf(out);
}

defineBuiltin('array.reverse', { fn: ([arr]) => reversedOf(arr) });
defineBuiltin('array.flatten', { fn: ([arr]) => flattenedOf(arr) });
