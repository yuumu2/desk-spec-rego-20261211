// L068-walk: `walk(x)`: every [path, value] of a document, as a relation. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's walk builtin (v1/topdown's builtinWalk over ast.Walk), measured case by case against the
// real binary: walk(x) yields one [path, value] pair for every node of x, the node itself included —
// the root's path is the empty array — in pre-order: a node is yielded before its children, and the
// children follow in the node's own iteration order. An array's children are its elements in index
// order, the path segment the element's index (a number); an object's children are its values in
// key order (OPA's total order of values, the order RegoObject.entries() iterates), the segment the
// key itself, which may be any value; a set's children are its elements in that same total order,
// the segment the element itself (a set is walked as if keyed by its elements, so walking {{1, 2, 3}}
// yields the path [[1, 2, 3], 1] for the element 1). A scalar (null, boolean, number, string) has no
// children, so walking one yields only its own pair. Every path is a fresh array; no yielded path is
// ever mutated or shared with a later pair, so a caller that binds a path (the L013-unify machinery,
// e.g. [[path, value] := walk(x)] destructuring in a comprehension) keeps it intact.
//
// walk takes any value and never fails: there is no operand type to check (the catalogue declaration
// is `(any) => [array[any], any]`), so this leaf throws nothing — a wrong-arity or literal bad call is
// the compiler's business, as usual. It is a relation, not a function: the evaluator matches each
// yielded pair against the call's output term, which is how a partially ground path such as
// [["a", k1, "b", k2], x] selects only the pairs under it, and how walk(x, [_, v]) binds every value.
//
// `walk` is not in the evaluator's SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap holds only
// the comparison, arithmetic, count and member names), so registering the relation below is
// sufficient; nothing is retired.

import { num } from '../core/number.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet } from '../core/value.js';

/**
 * Every [path, value] pair of `value`, pre-order, as walk yields them: the pair for `value` itself
 * (under `path`) first, then the pairs of each child under its extended path.
 */
export function* walkPairs(value, path = arrayOf()) {
  yield arrayOf([path, value]);
  if (isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      yield* walkPairs(value[i], arrayOf([...path, num(i)]));
    }
  } else if (isObject(value)) {
    for (const [key, child] of value.entries()) {
      yield* walkPairs(child, arrayOf([...path, key]));
    }
  } else if (isSet(value)) {
    for (const element of value.values()) {
      yield* walkPairs(element, arrayOf([...path, element]));
    }
  }
}

defineBuiltin('walk', { relation: ([x]) => walkPairs(x) });
