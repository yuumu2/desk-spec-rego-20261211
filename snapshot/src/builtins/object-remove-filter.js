// L051-object-remove-filter: object.remove, object.filter. Its row is in DESIGN.md "Leaves".
//
// object.remove(obj, keys) is the object `obj` without the given keys, and object.filter(obj, keys)
// is the object `obj` holding only the given keys; both are OPA v1.23.0's builtins, top level only —
// neither descends into the values. The keys operand is a set, an array or an object: a set or an
// array contributes its elements as the keys, and an object contributes its own keys (its values are
// ignored — measured against the real binary: object.remove({"a": {"b": 1}}, {"a": {"b": 99}}) is {},
// the whole "a" entry goes). Keys that `obj` does not hold are simply absent from the result, keys
// compare by value (a key may be any value, e.g. the array [[7]]), and `obj` itself is never mutated.
//
// Errors are OPA's words, measured case by case against the real binary with --strict-builtin-errors
// on dynamic (input) values, since literal bad operands are caught earlier by the type checker as
// `<name>: invalid argument(s)` (that check is L035's, queued ahead of this leaf): operand 1 must be
// an object (`<name>: operand 1 must be object but got <type>`, checked first) and operand 2 must be
// one of object, set or array (`<name>: operand 2 must be one of {object, set, array} but got
// <type>`), both eval_type_error. In non-strict mode any of these leaves the call undefined, as usual.
//
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap (checked at cee8630: the stopgap
// holds only the comparison, arithmetic, count and member names), so nothing is retired —
// registration alone is reached.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, isObject, isSet, objectOf, setOf } from '../core/value.js';

/** The keys named by a keys operand: an object's keys, or a set's or array's elements, as a set. */
function keySetOf(name, keys) {
  operandOf(name, 2, keys, 'object', 'set', 'array');
  if (isObject(keys)) return setOf(keys.keys());
  if (isSet(keys)) return keys;
  return setOf(keys);
}

/** object.remove(obj, keys): `obj` without the entries whose key `keys` names. */
export function objectRemove(obj, keys) {
  operandOf('object.remove', 1, obj, 'object');
  const drop = keySetOf('object.remove', keys);
  return objectOf(obj.entries().filter(([k]) => !drop.has(k)));
}

/** object.filter(obj, keys): `obj` with only the entries whose key `keys` names. */
export function objectFilter(obj, keys) {
  operandOf('object.filter', 1, obj, 'object');
  const keep = keySetOf('object.filter', keys);
  return objectOf(obj.entries().filter(([k]) => keep.has(k)));
}

defineBuiltin('object.remove', { fn: ([obj, keys]) => objectRemove(obj, keys) });
defineBuiltin('object.filter', { fn: ([obj, keys]) => objectFilter(obj, keys) });
