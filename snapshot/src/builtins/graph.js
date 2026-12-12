// L069-graph: `graph.reachable`, `graph.reachable_paths`. Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's graph traversal builtins (v1/topdown's builtinReachable /
// builtinReachablePaths over ast.Object graphs), measured case by case against
// the real binary. The graph is an object whose keys are the vertices; a key's
// value is that vertex's outgoing neighbours as a set or an array. Only keys of
// the graph are vertices at all: an initial vertex that is not a key reaches
// nothing (graph.reachable({}, {"a"}) is the empty set, and reachable_paths
// there is the empty set), and an edge to a value that is not a key goes
// nowhere — it is never added to a reachable set and never extends a path. An
// edge value that is neither a set nor an array (null, a number, ...) is not an
// error, even in strict mode: the vertex simply has no outgoing edges that way
// (measured: {"a": 5} with initial ["a"] reaches {"a"}). Neighbour duplicates
// in an array value count once.
//
// graph.reachable(graph, initial) is the set of keys reachable from the
// initial vertices (a set or an array) following edges, the initial vertices
// themselves included when they are keys; cycles and self-loops add nothing
// twice, as the result is a set.
//
// graph.reachable_paths(graph, initial) is the set of paths the binary's
// depth-first walk produces, measured exhaustively on small graphs (cycles,
// self-loops, shared ancestors, non-key neighbours). From each initial vertex
// that is a key, the walk extends the current path by a neighbour that is a
// key and not already on the path — with one exception: at the very first
// step the initial vertex's self-loop is taken once, so {"a": {"a"}} yields
// the single path ["a", "a"], while a self-loop on any later vertex is never
// taken ({"a": {"b"}, "b": {"b"}} yields only ["a", "b"]). A path is emitted
// when the walk finishes at its last vertex and that vertex either has no
// neighbours at all or has at least one neighbour the walk could not take —
// one already on the path, a self-loop past the first step, or one that is
// not a key of the graph. A vertex whose neighbours were all taken does not
// emit its own prefix path: the diamond {"a": {"b", "c"}, "b": {"d"},
// "c": {"d"}, "d": set()} yields exactly ["a", "b", "d"] and ["a", "c", "d"],
// while {"a": {"b"}, "b": {"a", "c"}, "c": set()} yields ["a", "b"] (the edge
// back to "a" could not be taken) alongside ["a", "b", "c"]. Each initial
// vertex walks independently, so a vertex that starts a walk also appears as
// the whole of its own one-vertex path when it qualifies.
//
// Errors are OPA's words, measured against the real binary with
// --strict-builtin-errors on dynamic (input) values, since literal bad
// operands are caught earlier by the type checker as
// `graph.reachable: invalid argument(s)`: operand 1 must be an object
// (`graph.reachable: operand 1 must be object but got number`) and operand 2
// a set or an array (`graph.reachable: operand 2 must be {array, set} but
// got string`), operand 1 checked first; the same words with the
// graph.reachable_paths name for that builtin. In non-strict mode either
// failure leaves the call undefined, as usual: that is the evaluator's
// business, never this file's — a builtin always throws.
//
// These names are not in the evaluator's SIMPLE_BUILTINS stopgap at cee8630
// (checked: the stopgap holds only the comparison, arithmetic, count and
// member names), so registering the table entries below is sufficient;
// nothing is retired.

import { CODES, regoError } from '../core/errors.js';
import { operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { arrayOf, isArray, isObject, isSet, keyOf, setOf, typeName } from '../core/value.js';

/** `value` when it is an object (the graph), else OPA's operand error for builtin `name`. */
function graphOperand(name, value) {
  if (!isObject(value)) throw operandTypeError(name, 1, value, 'object');
  return value;
}

/** `value` when it is a set or an array (the initial vertices), else OPA's operand error. */
function initialOperand(name, value) {
  if (!isArray(value) && !isSet(value)) {
    throw regoError(CODES.evalType, `${name}: operand 2 must be {array, set} but got ${typeName(value)}`);
  }
  return value;
}

/** The distinct values of a set or an array operand, in its own iteration order. */
function elementsOf(value) {
  const seen = new Set();
  const out = [];
  for (const v of isSet(value) ? value.values() : value) {
    const k = keyOf(v);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(v);
    }
  }
  return out;
}

/**
 * The distinct neighbours of `vertex` in `graph`: the elements of the set or
 * array stored under the vertex. Any other stored value (or no entry) means
 * no neighbours; neighbours are listed whether or not they are keys.
 */
function neighboursOf(graph, vertex) {
  const edges = graph.get(vertex);
  if (!isSet(edges) && !isArray(edges)) return [];
  return elementsOf(edges);
}

/** graph.reachable: the keys of `graph` reachable from the initial vertices, themselves included. */
export function reachable(graph, initial) {
  const seen = new Map();
  const queue = [];
  for (const start of elementsOf(initial)) {
    if (graph.has(start) && !seen.has(keyOf(start))) {
      seen.set(keyOf(start), start);
      queue.push(start);
    }
  }
  for (let i = 0; i < queue.length; i += 1) {
    for (const next of neighboursOf(graph, queue[i])) {
      if (graph.has(next) && !seen.has(keyOf(next))) {
        seen.set(keyOf(next), next);
        queue.push(next);
      }
    }
  }
  return setOf(seen.values());
}

/** graph.reachable_paths: the paths of the binary's depth-first walk, as described above. */
export function reachablePaths(graph, initial) {
  const paths = [];
  const walk = (vertex, path, onPath) => {
    let blocked = false;
    let extended = false;
    for (const next of neighboursOf(graph, vertex)) {
      const k = keyOf(next);
      // The one exception to "not already on the path": the initial vertex's
      // self-loop, taken only as the walk's first step (path length 1).
      const selfLoopAtStart = path.length === 1 && k === keyOf(vertex) && onPath.has(k);
      if (!graph.has(next) || (onPath.has(k) && !selfLoopAtStart)) {
        blocked = true;
      } else {
        extended = true;
        walk(next, [...path, next], new Set([...onPath, k]));
      }
    }
    if (!extended || blocked) paths.push(arrayOf(path));
  };
  for (const start of elementsOf(initial)) {
    if (graph.has(start)) walk(start, [start], new Set([keyOf(start)]));
  }
  return setOf(paths);
}

defineBuiltin('graph.reachable', {
  fn: ([graph, initial]) => reachable(graphOperand('graph.reachable', graph), initialOperand('graph.reachable', initial)),
});
defineBuiltin('graph.reachable_paths', {
  fn: ([graph, initial]) =>
    reachablePaths(graphOperand('graph.reachable_paths', graph), initialOperand('graph.reachable_paths', initial)),
});
