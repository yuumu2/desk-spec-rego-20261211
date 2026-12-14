// L039-rounding: abs, ceil, floor, round. Its row is in DESIGN.md "Leaves".
//
// All four go through OPA's number conversion first (topdown/builtins
// NumberToFloat): the operand's text is read as a Go big.Float of
// precision 64, correctly rounded to nearest even — the same float
// L038-arith's parseFloat builds. What each builtin then does with
// that float is exact, and was measured against the real OPA v1.23.0
// binary:
//
// - abs is FloatToNumber of the float with its sign cleared: the
//   shortest text that reads back as the same precision-64 float
//   (L038's floatText). So abs(-1.2345678901234567890123...) is
//   1.234567890123456789 (the precision-64 value, not the operand's
//   digits), abs(-1e30) is 1000000000000000000000000000000 (the
//   shortest integer text), abs(-1.0) is 1 and abs(-0) is 0.
// - ceil, floor and round take the float's integer part under their
//   rounding: toward +inf, toward -inf, and to nearest with ties
//   away from zero (big.Float's ToNearestAway, which is what OPA's
//   round uses). The integer is the float's exact value — m x 2^e
//   with e possibly very negative — so round(1e30) is
//   1000000000000000000024696061952 (the precision-64 float's exact
//   integer, not 10^30), floor(1e100) is the 101-digit exact integer
//   of that float, and round(0.4999999999999999999999999) is 1
//   because the precision-64 reading of the operand is a float
//   whose nearest integer is 1. A zero float gives 0 under all
//   three (ceil(-0.5) is 0, round(-0.4) is 0, never -0).
//
// The operand must be a number: any other value is OPA's
// eval_type_error `<name>: operand 1 must be number but got <type>`,
// measured against the real binary with --strict-builtin-errors on
// dynamic (input) values; literal bad operands are caught earlier
// by the type checker (L035, landed). In non-strict mode the error
// leaves the call undefined — the evaluator's business, never this
// file's. None of the four names is in the evaluator's
// SIMPLE_BUILTINS stopgap at 45fe1dd, so registering the table
// entries below is sufficient; no core file is touched.

import { num } from '../core/number.js';
import { operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber } from '../core/value.js';
import { parseFloat } from './arith/bigfloat.js';
import { floatText } from './arith/format.js';

/** The precision-64 float of builtin `name`'s operand, with OPA's operand check. */
function floatOf(name, v) {
  if (!isNumber(v)) throw operandTypeError(name, 1, v, 'number');
  return parseFloat(v.text);
}

/**
 * The exact integer of the float f = sign x m x 2^e under `mode`
 * ('ceil' toward +inf, 'floor' toward -inf, 'round' to nearest,
 * ties away from zero), as a bigint.
 */
function integerOf(f, mode) {
  if (f.m === 0n) return 0n;
  if (f.e >= 0) {
    const mag = f.m << BigInt(f.e);
    return f.neg ? -mag : mag;
  }
  const den = 1n << BigInt(-f.e);
  const q = f.m / den;
  const r = f.m % den;
  let mag;
  if (mode === 'floor') mag = f.neg ? q + (r === 0n ? 0n : 1n) : q;
  else if (mode === 'ceil') mag = f.neg ? q : q + (r === 0n ? 0n : 1n);
  else mag = q + (2n * r >= den ? 1n : 0n);
  return f.neg ? -mag : mag;
}

const abs = (name, [v]) => num(floatText({ ...floatOf(name, v), neg: false }));
const whole = (mode) => (name, [v]) => num(integerOf(floatOf(name, v), mode));

defineBuiltin('abs', { fn: (args) => abs('abs', args) });
defineBuiltin('ceil', { fn: (args) => whole('ceil')('ceil', args) });
defineBuiltin('floor', { fn: (args) => whole('floor')('floor', args) });
defineBuiltin('round', { fn: (args) => whole('round')('round', args) });
