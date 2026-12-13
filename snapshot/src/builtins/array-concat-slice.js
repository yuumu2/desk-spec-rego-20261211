// L047-array-concat-slice: array.concat, array.slice. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's array.concat (v1/topdown/array.go, builtinArrayConcat):
// the elements of the first array followed by the elements of the
// second, as a new array. Either operand may be empty; the result
// is a fresh frozen array and neither operand is mutated. Each
// operand must be an array: any other value is OPA's
// eval_type_error `array.concat: operand <pos> must be array but
// got <type>`, measured against the real binary with
// --strict-builtin-errors on dynamic (input) values, since literal
// bad operands are caught earlier by the type checker as
// `array.concat: invalid argument(s)` (that check is L035's,
// queued ahead of this leaf).
//
// OPA v1.23.0's array.slice (builtinArraySlice): the elements of
// the array from the start index up to (not including) the stop
// index, as a new array. The indices are NOT counted from the end
// and are NOT Python-style: each index is clamped into
// [0, len(array)] — a negative index becomes 0 and an index past
// the end becomes the length — and when the clamped stop is at or
// before the clamped start the result is the empty array. So
// array.slice([1, 2, 3, 4, 5], -4, -1) is [],
// array.slice([1, 2, 3, 4, 5], -1, 2) is [1, 2],
// array.slice([1, 2, 3, 4, 5], 3, 6) is [4, 5] and
// array.slice([1, 2, 3], 1000, 2000) is [] — all measured against
// the real binary, and pinned by this leaf's public examples.
// The array operand is checked as for concat (`array.slice:
// operand 1 must be array but got <type>`); each index must first
// be a number (`array.slice: operand <pos> must be number but got
// <type>`) and then an integer in OPA's sense, below.
//
// OPA reads a slice index with ast.Number.Int(), Go's int64
// conversion, and its notion of "integer" is textual, not just
// mathematical (the same conversion core lookup uses for array
// indices, eval/eval/lookup.js): the number's text must carry no
// exponent and no non-zero fraction, and its value must fit an
// int64. So 1, 1.0, 1.00, -0, -0.0 and 9223372036854775807 are
// integers, while 1.5, 1e0, 10e-1, 2e1 and 9223372036854775808
// are not — each of those is OPA's eval_type_error
// `array.slice: operand <pos> must be integer number but got
// floating-point number`, measured against the real binary with
// --strict-builtin-errors on dynamic (input) values (literal bad
// indices of a non-number type are caught earlier by the type
// checker, as above). An in-range negative index of any magnitude
// (down to -9223372036854775808) is fine and clamps to 0. In
// non-strict mode every error above leaves the call undefined, and
// an undefined operand leaves the call undefined in both modes —
// both owned by the evaluator's builtin-table path, never these
// functions.
//
// Neither name is in the evaluator's SIMPLE_BUILTINS stopgap
// (checked at cee8630: the stopgap holds only equal/neq/gt/gte/lt/
// lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entries below is
// sufficient; nothing is retired and no core file is touched.

import { isInteger, toBigInt } from '../core/number.js';
import { operandError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;

/** The elements of `a` followed by the elements of `b`, as a fresh array, with OPA's operand checks. */
export function concatOf(a, b) {
  operandOf('array.concat', 1, a, 'array');
  operandOf('array.concat', 2, b, 'array');
  return arrayOf([...a, ...b]);
}

/** `v` as a bigint slice index, with OPA's number-then-integer checks for operand `pos`. */
function sliceIndex(pos, v) {
  operandOf('array.slice', pos, v, 'number');
  if (/[eE]/.test(v.text) || !isInteger(v)) {
    throw operandError('array.slice', pos, 'must be integer number but got floating-point number');
  }
  const n = toBigInt(v);
  if (n === null || n < INT64_MIN || n > INT64_MAX) {
    throw operandError('array.slice', pos, 'must be integer number but got floating-point number');
  }
  return n;
}

/** The slice of `arr` between the clamped start and stop indices, as a fresh array. */
export function sliceOf(arr, start, stop) {
  operandOf('array.slice', 1, arr, 'array');
  const from = sliceIndex(2, start);
  const to = sliceIndex(3, stop);
  const len = BigInt(arr.length);
  const clamp = (n) => (n < 0n ? 0 : n > len ? arr.length : Number(n));
  return arrayOf(arr.slice(clamp(from), clamp(to)));
}

defineBuiltin('array.concat', { fn: ([a, b]) => concatOf(a, b) });
defineBuiltin('array.slice', { fn: ([arr, start, stop]) => sliceOf(arr, start, stop) });
