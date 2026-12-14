// L040-numbers-range: numbers.range, numbers.range_step. Its row is in DESIGN.md "Leaves".
//
// Both builtins take integer operands and return the array of integers
// from the first operand to the second, inclusive, measured against
// the real OPA v1.23.0 binary (topdown/numbers.go):
//
// - numbers.range(a, b) steps by +1 when a <= b and by -1 when a > b:
//   range(-2, 3) is [-2,-1,0,1,2,3], range(2, -3) is [2,1,0,-1,-2,-3],
//   range(0, 0) is [0].
// - numbers.range_step(a, b, s) steps by s in the direction of b:
//   range_step(0, 10, 2) is [0,2,4,6,8,10], range_step(10, 3, 2) is
//   [10,8,6,4], range_step(2, 5, 2) is [2,4] (the end is included
//   only when landed on), range_step(2, 2, 2) is [2], and a step
//   larger than the span yields just [a].
//
// An operand is an integer when its value is one: 1.0, 1e3 and 1e400
// all qualify, and the arithmetic is exact bigint arithmetic over
// the operand's decimal text (core/number.js decimalOf), so
// range(49649733057, 49649733060) and a step of
// 99999999999999999999 are exact. A non-number operand is OPA's
// eval_type_error `<name>: operand <pos> must be integer but got
// <type>`; a non-integer number is `<name>: operand <pos> must be
// integer number but got floating-point number`. Operands are
// checked in position order, and only then is the step's sign
// checked: a step that is not positive is OPA's eval_builtin_error
// whose message really does carry the doubled prefix
// `numbers.range_step: numbers.range_step: step must be a positive
// integer` (the binary's builtin wraps an already-prefixed error) —
// reproduced verbatim below. In non-strict mode any of these errors
// leaves the call undefined; that split is the evaluator's, not
// this file's. Neither name is in the evaluator's SIMPLE_BUILTINS
// stopgap at 45fe1dd, and src/modules.js already imports this file,
// so registration alone is reached and no core file is touched.

import { decimalOf, num } from '../core/number.js';
import { builtinError, operandError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber } from '../core/value.js';

/** The exact bigint of number `v`, or null when its value is not an integer. */
function integerOf(v) {
  const d = decimalOf(v);
  if (d.sign === 0) return 0n;
  const zeros = d.exp - BigInt(d.digits.length);
  if (zeros < 0n) return null;
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** zeros;
}

/** Operand `pos` of builtin `name` as a bigint, with OPA's operand checks, in position order. */
function intOperand(name, pos, v) {
  if (!isNumber(v)) throw operandTypeError(name, pos, v, 'integer');
  const n = integerOf(v);
  if (n === null) throw operandError(name, pos, 'must be integer number but got floating-point number');
  return n;
}

function range(name, [a, b]) {
  const lo = intOperand(name, 1, a);
  const hi = intOperand(name, 2, b);
  const step = lo <= hi ? 1n : -1n;
  const out = [];
  for (let x = lo; step > 0n ? x <= hi : x >= hi; x += step) out.push(num(x));
  return out;
}

function rangeStep(name, [a, b, s]) {
  const lo = intOperand(name, 1, a);
  const hi = intOperand(name, 2, b);
  const step = intOperand(name, 3, s);
  if (step <= 0n) throw builtinError(name, 'numbers.range_step: step must be a positive integer');
  const dir = lo <= hi ? step : -step;
  const out = [];
  for (let x = lo; dir > 0n ? x <= hi : x >= hi; x += dir) out.push(num(x));
  return out;
}

defineBuiltin('numbers.range', { fn: (args) => range('numbers.range', args) });
defineBuiltin('numbers.range_step', { fn: (args) => rangeStep('numbers.range_step', args) });
