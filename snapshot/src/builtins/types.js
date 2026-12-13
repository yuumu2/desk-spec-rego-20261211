// L054-types: is_array, is_boolean, is_null, is_number, is_object, is_set, is_string, type_name.
// Its row is in DESIGN.md "Leaves".
//
// The eight type builtins of OPA v1.23.0, measured case by case
// against the real binary. Each is_* builtin answers whether its
// operand is a value of the named kind, and type_name answers the
// operand's kind as a string. The kinds are OPA's seven value
// kinds, exactly the names core/value.js typeName() returns
// (OPA's ast.ValueName): "null", "boolean", "number", "string",
// "array", "object" and "set" — so type_name is that function
// itself, and each is_* is the matching core kind test:
//
// - is_array:   the operand is an array (a set is not an array,
//               and an object is not an array);
// - is_boolean: the operand is true or false (the number 1 and
//               the string "true" are not booleans);
// - is_null:    the operand is null (false and 0 are not null);
// - is_number:  the operand is a number, in any spelling —
//               -42.0, 0, 100.1 and 1e3 are all numbers (the
//               boolean true is not a number);
// - is_object:  the operand is an object (a set is not an object);
// - is_set:     the operand is a set (an array is not a set);
// - is_string:  the operand is a string, empty or not (a number
//               is not a string).
//
// None of the eight ever raises an error: every value is of
// exactly one kind, so every is_* call returns true or false and
// every type_name call returns one of the seven strings, for
// operands of every kind — measured against the real binary in
// plain and --strict-builtin-errors mode alike. An undefined
// operand leaves the call undefined in both modes — owned by the
// evaluator's builtin-table path, never these functions. No
// operand is ever mutated.
//
// None of the eight names is in the evaluator's SIMPLE_BUILTINS
// stopgap at cee8630 (checked: the stopgap holds only equal/neq/
// gt/gte/lt/lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entries below is
// sufficient; nothing is retired and no core file is touched.

import { defineBuiltin } from '../core/registry.js';
import {
  isArray,
  isBoolean,
  isNumber,
  isObject,
  isSet,
  isString,
  typeName,
} from '../core/value.js';

defineBuiltin('is_array', { fn: ([v]) => isArray(v) });
defineBuiltin('is_boolean', { fn: ([v]) => isBoolean(v) });
defineBuiltin('is_null', { fn: ([v]) => v === null });
defineBuiltin('is_number', { fn: ([v]) => isNumber(v) });
defineBuiltin('is_object', { fn: ([v]) => isObject(v) });
defineBuiltin('is_set', { fn: ([v]) => isSet(v) });
defineBuiltin('is_string', { fn: ([v]) => isString(v) });
defineBuiltin('type_name', { fn: ([v]) => typeName(v) });
