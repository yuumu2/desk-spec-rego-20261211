// A builtin's argument checks and errors (DESIGN.md "Builtins"), in OPA's words (topdown/builtins and
// handleBuiltinErr). A wrong operand type is eval_type_error `<name>: operand <pos> must be <type> but got <type>`;
// any other failure of a builtin is eval_builtin_error `<name>: <message>`. Positions count from 1. Whether either
// error stops the query or only leaves the call undefined is the evaluator's business (DESIGN.md "Builtin errors"),
// never the builtin's: a builtin always throws.

import { CODES, regoError } from './errors.js';
import { typeName } from './value.js';

/** eval_type_error `<name>: operand <pos> must be <expected> but got <type of got>` (several: `one of {a, b}`). */
export function operandTypeError(name, pos, got, ...expected) {
  const want = expected.length === 1 ? expected[0] : `one of {${expected.join(', ')}}`;
  return regoError(CODES.evalType, `${name}: operand ${pos} must be ${want} but got ${typeName(got)}`);
}

/**
 * eval_type_error for an element of a composite operand: `<name>: operand <pos> must be <type> of <expected>s but got
 * <type> containing <type of got>` (several: `of (any of) {a, b}`).
 */
export function operandElementError(name, pos, composite, got, ...expected) {
  const t = typeName(composite);
  const want = expected.length === 1 ? `${expected[0]}s` : `(any of) {${expected.join(', ')}}`;
  const message = `${name}: operand ${pos} must be ${t} of ${want} but got ${t} containing ${typeName(got)}`;
  return regoError(CODES.evalType, message);
}

/** eval_type_error `<name>: operand <pos> must be <one of the values>` (a value outside an enumeration). */
export function operandEnumError(name, pos, ...expected) {
  const want = expected.length === 1 ? expected[0] : `one of {${expected.join(', ')}}`;
  return regoError(CODES.evalType, `${name}: operand ${pos} must be ${want}`);
}

/** eval_type_error `<name>: operand <pos> <message>`, for an operand OPA refuses in its own words. */
export function operandError(name, pos, message) {
  return regoError(CODES.evalType, `${name}: operand ${pos} ${message}`);
}

/** eval_builtin_error `<name>: <message>`. */
export function builtinError(name, message) {
  return regoError(CODES.evalBuiltin, `${name}: ${message}`);
}

/** `value` when its type is one of `types` (OPA's type names), else throws operandTypeError. */
export function operandOf(name, pos, value, ...types) {
  if (!types.includes(typeName(value))) throw operandTypeError(name, pos, value, ...types);
  return value;
}
