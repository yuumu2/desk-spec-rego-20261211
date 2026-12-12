// L052-object-union: object.union, object.union_n (the recursive merge). Its row is in DESIGN.md "Leaves".
//
// Both are OPA v1.23.0's recursive merges, measured case by case against the real binary: the result
// holds every key of the inputs; where two inputs hold the same key and both values are objects, those
// values are merged recursively, and in every other conflict the later value wins whole — arrays and
// sets are replaced, never merged element by element, and a scalar replaces an object (and vice versa)
// just as an object replaces a scalar. object.union(a, b) merges two objects this way; object.union_n(xs)
// folds the same merge over the array `xs` from the left, so object.union_n([]) is {} and
// object.union_n([x]) is x. Neither input is ever mutated, and keys compare by value (a key may be any
// value, e.g. the array [[7]]).
//
// Errors are OPA's words, measured against the real binary with --strict-builtin-errors on dynamic
// (input) values, since literal bad operands are caught earlier by the type checker as
// `<name>: invalid argument(s)` (that check is L035's, queued ahead of this leaf): object.union checks
// operand 1 then operand 2, each `object.union: operand <pos> must be object but got <type>`;
// object.union_n's operand 1 must be an array (`object.union_n: operand 1 must be array but got
// <type>`), and a non-object element reports `object.union_n: operand 1 must be array of objects but
// got array containing <type>`, both eval_type_error. In non-strict mode any of these leaves the call
// undefined, as usual.
//
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap (checked at cee8630: the stopgap
// holds only the comparison, arithmetic, count and member names), so nothing is retired —
// registration alone is reached.

import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isObject, keyOf, objectOf } from '../core/value.js';

/** The recursive merge of objects `a` and `b`: `b` wins every conflict except object/object, which recurses. */
export function objectUnion(a, b) {
  const pairs = new Map(a.entries().map(([k, v]) => [keyOf(k), [k, v]]));
  for (const [k, v] of b.entries()) {
    const prior = pairs.get(keyOf(k));
    const merged = prior !== undefined && isObject(prior[1]) && isObject(v) ? objectUnion(prior[1], v) : v;
    pairs.set(keyOf(k), [prior?.[0] ?? k, merged]);
  }
  // objectOf keeps the first spelling of an equal key and the later value, matching `pairs` here.
  return objectOf([...pairs.values()]);
}

/** object.union(a, b) with OPA's operand checks. */
export function unionChecked(a, b) {
  operandOf('object.union', 1, a, 'object');
  operandOf('object.union', 2, b, 'object');
  return objectUnion(a, b);
}

/** object.union_n(xs): the recursive merge of every object in the array `xs`, from the left. */
export function objectUnionN(xs) {
  operandOf('object.union_n', 1, xs, 'array');
  let result = objectOf();
  for (const elem of xs) {
    if (!isObject(elem)) throw operandElementError('object.union_n', 1, xs, elem, 'object');
    result = objectUnion(result, elem);
  }
  return result;
}

defineBuiltin('object.union', { fn: ([a, b]) => unionChecked(a, b) });
defineBuiltin('object.union_n', { fn: ([xs]) => objectUnionN(xs) });
