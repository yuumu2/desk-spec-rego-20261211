// L053-object-subset: object.subset. Its row is in DESIGN.md "Leaves".
//
// object.subset(super, sub) is OPA v1.23.0's builtinObjectSubset,
// measured case by case against the real binary: whether `sub` is
// a subset of `super`, recursively. The builtin first checks the
// pair of operand types at the top level only: both objects, both
// sets, both arrays, or an array `super` with a set `sub` are the
// only pairs it accepts — every other pair (two scalars, an object
// with anything else, a set with an array, a set with an object,
// and so on) is the eval_type_error `object.subset: both arguments
// object.subset must be of the same type or array and set`,
// measured with --strict-builtin-errors on dynamic (input) values
// (literal bad operands are caught earlier by the type checker as
// `object.subset: invalid argument(s)` — that check is L035's,
// queued ahead of this leaf). Inside an accepted pair the check
// descends without ever raising that error:
//
// - objects: every key of `sub` is a key of `super`, and the value
//   under it is itself a subset there — recursively, so
//   object.subset({"a": {"b": 1, "c": 2}}, {"a": {"b": 1}}) holds,
//   and the empty object is a subset of every object. Keys compare
//   by value, so a key may be any value.
// - sets: every element of `sub` is an element of `super`, by
//   exact value equality — there is no matching of nested values,
//   so object.subset({1, 2, 3, {"a", "b", "c"}}, {3, 2, {"a", "b"}})
//   does NOT hold even though {"a", "b"} is a subset of {"a", "b", "c"}.
// - arrays: `sub` occurs in `super` as one contiguous run, its
//   elements equal in order — object.subset([1, 2, 3, 4, 5, 6],
//   [3, 4, 5]) holds, while [5, 3], [2, 4] and [1, 2, 1] in
//   [1, 1, 2] do not; the empty array is a subset of every array,
//   and array elements compare by exact equality, never by subset
//   recursion, so object.subset([{"a": 1, "b": 2}], [{"a": 1}])
//   does not hold.
// - an array `super` with a set `sub`: every element of the set is
//   an element of the array, by exact equality (the one cross-type
//   pair the builtin accepts; the reverse pair, a set `super` with
//   an array `sub`, is the type error above).
// - any other nested pair (two scalars, or mismatched kinds such
//   as an object value against a scalar, or a set against an
//   array): the two values must simply be equal — so a nested
//   {"a": [1, 2]} against {"a": {1, 2}} does not hold, while
//   {"a": 1.0} against {"a": 1} does.
//
// In non-strict mode the type error leaves the call undefined, and
// an undefined operand leaves the call undefined in both modes —
// both owned by the evaluator's builtin-table path, never this
// function. Neither operand is ever mutated.
//
// object.subset is not in the evaluator's SIMPLE_BUILTINS stopgap
// at cee8630 (checked: the stopgap holds only equal/neq/gt/gte/lt/
// lte/plus/minus/mul/div/rem/count/internal.member_2/
// internal.member_3), so registering the table entry below is
// sufficient; nothing is retired and no core file is touched.

import { CODES, regoError } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';
import { equal, isArray, isObject, isSet, typeName } from '../core/value.js';

/** Whether the array `sub` occurs in the array `sup` as one contiguous run of equal elements. */
function arraySubset(sup, sub) {
  if (sub.length === 0) return true;
  for (let start = 0; start + sub.length <= sup.length; start += 1) {
    let run = true;
    for (let i = 0; i < sub.length; i += 1) {
      if (!equal(sup[start + i], sub[i])) {
        run = false;
        break;
      }
    }
    if (run) return true;
  }
  return false;
}

/** The recursive subset check, below the top-level type gate: `sub` within `sup`. */
function subset(sup, sub) {
  if (isObject(sup) && isObject(sub)) {
    for (const [key, subVal] of sub.entries()) {
      if (!sup.has(key)) return false;
      if (!subset(sup.get(key), subVal)) return false;
    }
    return true;
  }
  if (isSet(sup) && isSet(sub)) {
    for (const elem of sub.values()) {
      if (!sup.has(elem)) return false;
    }
    return true;
  }
  if (isArray(sup) && isArray(sub)) return arraySubset(sup, sub);
  return equal(sup, sub);
}

/** object.subset(super, sub): whether `sub` is a subset of `super`, recursively. */
export function objectSubset(sup, sub) {
  const pairOk =
    typeName(sup) === typeName(sub) || (isArray(sup) && isSet(sub));
  const kindOk = isObject(sup) || isSet(sup) || isArray(sup);
  if (!pairOk || !kindOk) {
    throw regoError(
      CODES.evalType,
      'object.subset: both arguments object.subset must be of the same type or array and set',
    );
  }
  if (isArray(sup) && isSet(sub)) {
    for (const elem of sub.values()) {
      if (!sup.some((item) => equal(item, elem))) return false;
    }
    return true;
  }
  return subset(sup, sub);
}

defineBuiltin('object.subset', { fn: ([sup, sub]) => objectSubset(sup, sub) });
