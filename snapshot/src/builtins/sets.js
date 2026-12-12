// L049-sets: `&`, `|`, intersection, union. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's set operations (v1/topdown's builtinAnd / builtinOr and the set
// intersection / union of v1/topdown/query.go's helpers, over ast.Set): `&` is
// the intersection of two sets, `|` their union, intersection(xs) the
// intersection of every set in the set-of-sets xs, and union(xs) their union.
// The intersection of no sets and the union of no sets are both the empty set;
// the intersection of one set is that set and the union of one set is that set.
//
// Every operand must be a set, and every element of xs must be a set. A bad
// operand is OPA's eval_type_error `<name>: operand <pos> must be set but got
// <type>`, measured against the real binary with --strict-builtin-errors on
// dynamic (input) values, since literal bad operands are caught earlier by the
// type checker as `<name>: invalid argument(s)`. For intersection and union
// a non-set element reports the same words at position 1 with the element's
// type (`intersection({input.x})` with x a string reports
// `intersection: operand 1 must be set but got string`). In non-strict mode
// any of these failures leaves the call undefined, as usual: that is the
// evaluator's business, never this file's — a builtin always throws.
//
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap (checked at
// cee8630: the stopgap holds only equal/neq/gt/gte/lt/lte/plus/minus/mul/div/
// rem/count/internal.member_2/internal.member_3), so registering the table
// entries below is sufficient; nothing is retired.

import { operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isSet, setOf } from '../core/value.js';

/** `value` when it is a set, else OPA's operand error for builtin `name` at `pos`. */
function setOperand(name, pos, value) {
  if (!isSet(value)) throw operandTypeError(name, pos, value, 'set');
  return value;
}

/** The intersection of two sets: the elements of `a` that `b` also holds. */
export function intersect(a, b) {
  return setOf([...a.values()].filter((v) => b.has(v)));
}

/** The union of two sets: every element either holds. */
export function unite(a, b) {
  return setOf([...a.values(), ...b.values()]);
}

/** intersection(xs): the elements common to every set in the set-of-sets `xs` (empty for no sets). */
export function intersectionOf(xs) {
  setOperand('intersection', 1, xs);
  let result = null;
  for (const member of xs.values()) {
    setOperand('intersection', 1, member);
    result = result === null ? member : intersect(result, member);
  }
  return result ?? setOf();
}

/** union(xs): every element of every set in the set-of-sets `xs` (empty for no sets). */
export function unionOf(xs) {
  setOperand('union', 1, xs);
  let result = setOf();
  for (const member of xs.values()) {
    setOperand('union', 1, member);
    result = unite(result, member);
  }
  return result;
}

defineBuiltin('and', {
  fn: ([a, b]) => intersect(setOperand('and', 1, a), setOperand('and', 2, b)),
});
defineBuiltin('or', {
  fn: ([a, b]) => unite(setOperand('or', 1, a), setOperand('or', 2, b)),
});
defineBuiltin('intersection', { fn: ([xs]) => intersectionOf(xs) });
defineBuiltin('union', { fn: ([xs]) => unionOf(xs) });
