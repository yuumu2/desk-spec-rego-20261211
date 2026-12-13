// L050-object-get-keys: object.get (a key or a path), object.keys. Its row is in DESIGN.md "Leaves".
//
// object.get(obj, key, default) is OPA v1.23.0's builtinObjectGet,
// measured case by case against the real binary. A non-array `key`
// is a single key looked up in `obj`; an array `key` is a PATH
// walked segment by segment (so an array used as an object key is
// reached through a one-element path, never directly:
// object.get({[1, 2]: "v"}, [1, 2], d) walks the path 1, 2 and
// misses, while object.get({[1, 2]: "v"}, [[1, 2]], d) is "v").
// An empty path returns `obj` itself. Each step is OPA's
// ast.Value.Get — the same step the evaluator's own reference
// lookup uses (src/eval/eval/lookup.js valueStep, re-derived here
// from core helpers because builtins do not import the evaluator):
// into an object, the value under the key; into an array, the
// element at an integer index — the number's text must carry no
// exponent and no non-zero fraction and must fit an int64, and the
// index must lie in [0, length), so 1.0 and -0.0 index, while 1.5,
// 1e0, 2e1, "1", -1 and an out-of-range index all miss; into a set,
// the segment itself when the set holds it, else a miss; into any
// other value (a scalar, a string, null), a miss. The first miss
// anywhere along the path — a key `obj` does not hold, a bad array
// index, a non-container intermediate — yields the default value,
// exactly as given; a walk that never misses yields the value it
// reaches, which may be any value at all. Neither operand is ever
// mutated.
//
// object.keys(obj) is the set of `obj`'s keys: keys may be any
// values (strings, numbers, objects, sets, arrays), the empty
// object gives the empty set, and `obj` is never mutated.
//
// Errors are OPA's words, measured against the real binary with
// --strict-builtin-errors on dynamic (input) values, since literal
// bad operands are caught earlier by the type checker as
// `<name>: invalid argument(s)` (that check is L035's, queued
// ahead of this leaf): operand 1 of each builtin must be an
// object — `object.get: operand 1 must be object but got <type>`
// and `object.keys: operand 1 must be object but got <type>`,
// both eval_type_error. object.get's key and default operands are
// never type-checked by the builtin: any key value simply misses
// when it does not apply, and the default is returned untouched.
// In non-strict mode an error leaves the call undefined, and an
// undefined operand leaves the call undefined in both modes —
// both owned by the evaluator's builtin-table path, never these
// functions.
//
// Neither name is in the evaluator's SIMPLE_BUILTINS stopgap
// (checked at cee8630: the stopgap holds only equal/neq/gt/gte/
// lt/lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entries below is
// sufficient; nothing is retired and no core file is touched.

import { isInteger, toBigInt } from '../core/number.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, isNumber, isObject, isSet, setOf } from '../core/value.js';

/** One ast.Value.Get step into an array: the index of `key`, or -1 when `key` does not index `len` elements. */
function arrayIndexOf(key, len) {
  if (!isNumber(key) || /[eE]/.test(key.text) || !isInteger(key)) return -1;
  const idx = toBigInt(key);
  if (idx === null || idx < 0n || idx >= BigInt(len)) return -1;
  return Number(idx);
}

/** One ast.Value.Get step: `val` under `key`, or undefined when the step misses. */
function stepInto(val, key) {
  if (isArray(val)) {
    const idx = arrayIndexOf(key, val.length);
    return idx >= 0 ? val[idx] : undefined;
  }
  if (isObject(val)) return val.get(key);
  if (isSet(val)) return val.has(key) ? key : undefined;
  return undefined;
}

/** object.get(obj, key, default): the value at `key` (a single key or a path array), else `def`. */
export function objectGet(obj, key, def) {
  operandOf('object.get', 1, obj, 'object');
  const path = isArray(key) ? key : [key];
  let cur = obj;
  for (const seg of path) {
    cur = stepInto(cur, seg);
    if (cur === undefined) return def;
  }
  return cur;
}

/** object.keys(obj): the set of `obj`'s keys. */
export function objectKeys(obj) {
  operandOf('object.keys', 1, obj, 'object');
  return setOf(obj.keys());
}

defineBuiltin('object.get', { fn: ([obj, key, def]) => objectGet(obj, key, def) });
defineBuiltin('object.keys', { fn: ([obj]) => objectKeys(obj) });
