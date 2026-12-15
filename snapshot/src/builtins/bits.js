// L042-bits: bits.and, bits.or, bits.xor, bits.negate, bits.lsh, bits.rsh over arbitrary-precision integers.
// Its row is in DESIGN.md "Leaves".
//
// All six were measured against the real OPA v1.23.0 binary
// (topdown/bits.go, on Go's math/big integers):
//
// - Every operand must be an integer-valued number, at any size and
//   in any text form (`7`, `7.0`, `1e3`, `1.5e1` and a 40-digit
//   integer are all integers; `7.2` is not). A non-number operand is
//   the eval_type_error `<name>: operand <pos> must be integer but
//   got <type>`; a non-integer number is the eval_type_error
//   `<name>: operand <pos> must be integer number but got
//   floating-point number`. Operands are checked in position order,
//   each fully (type, then integer-valued) before the next.
// - bits.and / bits.or / bits.xor are Go's big.Int And / Or / Xor:
//   negative operands behave as infinite two's complement, exactly
//   as JS BigInt's &, | and ^ do. bits.negate(x) is Go's Not: ~x,
//   i.e. -x - 1 (JS BigInt's ~x is the same).
// - bits.lsh / bits.rsh take an unsigned shift count as operand 2:
//   after the checks above, a negative count is the eval_type_error
//   `<name>: operand 2 must be an unsigned integer number but got a
//   negative integer` (a negative non-integer such as -2.5 reports
//   the floating-point error first; -2.0 reports this one). OPA
//   converts the count through a Go uint64, so the effective shift
//   is the count modulo 2^64: bits.lsh(1, 18446744073709551616) is
//   1 and bits.lsh(1, 18446744073709551617) is 2. The shift itself
//   is exact at any size. bits.rsh is an arithmetic shift (sign
//   extending, rounding toward negative infinity): bits.rsh(-7, 1)
//   is -4 and bits.rsh(-1, s) is -1 for every s, as JS BigInt's >>
//   also computes; a right shift past the value's width gives 0 for
//   a non-negative operand and -1 for a negative one without
//   materialising the shift.
// - A result is the canonical integer text of the exact value
//   (num(bigint)), so a result computed from `7.0` prints as `7`.
//
// In non-strict mode any of these errors leaves the call undefined;
// that split is the evaluator's, not this file's. No bits.* name is
// in the evaluator's SIMPLE_BUILTINS stopgap at 45fe1dd, and
// src/modules.js already imports this file, so registration alone
// is reached and no core file is touched.

import { decimalOf, isInteger, num } from '../core/number.js';
import { operandError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isNumber } from '../core/value.js';

const INTEGER_TEXT = /^-?[0-9]+$/;

/** The exact bigint of an integer-valued RegoNumber (pure integer texts directly; other integer texts via decimalOf). */
function bigintOf(n) {
  if (INTEGER_TEXT.test(n.text)) return BigInt(n.text);
  const d = decimalOf(n);
  if (d.sign === 0) return 0n;
  const zeros = d.exp - BigInt(d.digits.length);
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** zeros;
}

/** Operand `pos` of `name` as a bigint, with OPA's type-then-integer checks for that position. */
function integerOperand(name, pos, v) {
  if (!isNumber(v)) throw operandTypeError(name, pos, v, 'integer');
  if (!isInteger(v)) throw operandError(name, pos, 'must be integer number but got floating-point number');
  return bigintOf(v);
}

/** Operand 2 of a shift: an integer operand that must also be unsigned; the effective count is its value modulo 2^64. */
function shiftOperand(name, v) {
  const s = integerOperand(name, 2, v);
  if (s < 0n) throw operandError(name, 2, 'must be an unsigned integer number but got a negative integer');
  return BigInt.asUintN(64, s);
}

function binary(name, op) {
  return (args) => {
    const a = integerOperand(name, 1, args[0]);
    const b = integerOperand(name, 2, args[1]);
    return num(op(a, b));
  };
}

function shift(name, left) {
  return (args) => {
    const a = integerOperand(name, 1, args[0]);
    const s = shiftOperand(name, args[1]);
    if (left) return num(a === 0n ? 0n : a << s);
    // An arithmetic right shift: past the width it collapses to the sign, without materialising s bits.
    if (a >= 0n) {
      const bits = a === 0n ? 0n : BigInt(a.toString(2).length);
      return num(s >= bits ? 0n : a >> s);
    }
    const bits = BigInt((-a - 1n).toString(2).length);
    return num(s > bits ? -1n : a >> s);
  };
}

defineBuiltin('bits.and', { fn: binary('bits.and', (a, b) => a & b) });
defineBuiltin('bits.or', { fn: binary('bits.or', (a, b) => a | b) });
defineBuiltin('bits.xor', { fn: binary('bits.xor', (a, b) => a ^ b) });
defineBuiltin('bits.negate', {
  fn: (args) => num(~integerOperand('bits.negate', 1, args[0])),
});
defineBuiltin('bits.lsh', { fn: shift('bits.lsh', true) });
defineBuiltin('bits.rsh', { fn: shift('bits.rsh', false) });
