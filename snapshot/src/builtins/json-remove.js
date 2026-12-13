// L063-json-remove: json.remove. Its row is in DESIGN.md "Leaves".
//
// json.remove(obj, paths) is OPA v1.23.0's builtin: the object `obj` with everything the given
// paths reach taken out — json.filter's walk inverted. A path is a string or an array of
// segments, parsed exactly as json.filter parses (measured against the real binary, and shared
// with L062): the empty string is a path of no segments (and removes nothing), any run of
// leading '/' characters is dropped, and the rest is split on '/' — so "/a" and "a" are both the
// one segment "a", "/" is the one empty segment, "a/" is "a" then the empty segment, and "a//b"
// descends through the empty key. After the split each segment is unescaped JSON-Pointer style
// ('~1' to '/', then '~0' to '~'): the path "a~1b" removes the key "a/b", not the key "a~1b".
// Array-form segments are values and are never unescaped.
//
// The walk is a merge over all paths at once (a trie of segments), measured case by case against
// the real binary: an object drops each key a path ends at and recurses into the keys a path
// passes through (a key whose value is emptied by the removal still stands: removing "a/b" from
// {"a": {"b": 7}} leaves {"a": {}}); a missing key contributes nothing. An array drops the
// elements the paths end at and recurses into the rest — a segment names an element only when
// it is a string holding a canonical non-negative integer ("0", "1", "12"; not "01", "-1", "-"
// or a number segment) inside the array — with every index naming an element of the original
// array, and the survivors compacted in order with no holes (removing "a/0" and "a/2" from
// [10, 20, 30] leaves [20]). A set drops the elements the segments equal when a path ends there
// and recurses into the elements a path passes through (the string segment "1" does not equal
// the number 1). A scalar (null, boolean, number, string) is left whole even when the path
// continues past it ({"a": 5} with "a/b" removed is {"a": 5}). When one path is a prefix of
// another the shorter wins whole, in either order. The input is never mutated.
//
// Errors are OPA's words, measured against the real binary with --strict-builtin-errors on
// dynamic (input) values, since literal bad operands are caught earlier by the type checker as
// `json.remove: invalid argument(s)` (that check is L035's): operand 1 must be an object
// (`json.remove: operand 1 must be object but got <type>`, checked first), operand 2 a set or an
// array (`json.remove: operand 2 must be one of {set, array} but got <type>`), and every element
// of operand 2 a string or an array (`json.remove: operand 2 must be one of {set, array}
// containing string paths or array of path segments but got <type of the first bad element>`),
// all eval_type_error. In non-strict mode any of these leaves the call undefined, as usual.
//
// This name is not in the evaluator's SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap
// holds only the comparison, arithmetic, count and member names), so nothing is retired —
// registration alone is reached.

import { CODES, regoError } from '../core/errors.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import {
  arrayOf, isArray, isObject, isScalar, isSet, keyOf, objectOf, setOf, typeName,
} from '../core/value.js';

const NAME = 'json.remove';
const INDEX = /^(0|[1-9][0-9]*)$/;

/** The segments of a string path: '' is no segments; leading '/'s are dropped, the rest split on '/'. */
function parseStringPath(path) {
  if (path === '') return [];
  return path.replace(/^\/+/, '').split('/').map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));
}

function elementError(got) {
  return regoError(
    CODES.evalType,
    `${NAME}: operand 2 must be one of {set, array} containing string paths or array of path segments but got ${typeName(got)}`,
  );
}

/** The segment lists of the paths operand, every element validated before any removal happens. */
function segmentLists(paths) {
  const lists = [];
  for (const el of isSet(paths) ? paths.values() : paths) {
    if (typeof el === 'string') lists.push(parseStringPath(el));
    else if (isArray(el)) lists.push([...el]);
    else throw elementError(el);
  }
  return lists;
}

/** A trie node: `terminal` when a path ends here, `children` mapping keyOf(segment) to [segment, node]. */
function trieOf(lists) {
  const root = { terminal: false, children: new Map() };
  for (const segs of lists) {
    if (segs.length === 0) continue; // a path of no segments removes nothing, not even the root
    let node = root;
    for (const seg of segs) {
      const k = keyOf(seg);
      if (!node.children.has(k)) node.children.set(k, [seg, { terminal: false, children: new Map() }]);
      node = node.children.get(k)[1];
    }
    node.terminal = true;
  }
  return root;
}

/** `node` with the trie's paths taken out: what no path ends at, per the header's walk. */
function removeValue(node, trie) {
  if (isScalar(node)) return node;
  if (isObject(node)) {
    const pairs = [];
    for (const [key, val] of node.entries()) {
      const child = trie.children.get(keyOf(key));
      if (child === undefined) pairs.push([key, val]);
      else if (!child[1].terminal) pairs.push([key, removeValue(val, child[1])]);
    }
    return objectOf(pairs);
  }
  if (isArray(node)) {
    const kept = [];
    for (let i = 0; i < node.length; i += 1) {
      const child = trie.children.get(keyOf(String(i)));
      if (child === undefined) kept.push(node[i]);
      else if (!child[1].terminal) kept.push(removeValue(node[i], child[1]));
    }
    return arrayOf(kept);
  }
  if (isSet(node)) {
    const elems = [];
    for (const el of node.values()) {
      const child = trie.children.get(keyOf(el));
      if (child === undefined) elems.push(el);
      else if (!child[1].terminal) elems.push(removeValue(el, child[1]));
    }
    return setOf(elems);
  }
  return node;
}

/** json.remove(obj, paths): `obj` with everything `paths` reach taken out. */
export function jsonRemove(obj, paths) {
  operandOf(NAME, 1, obj, 'object');
  operandOf(NAME, 2, paths, 'set', 'array');
  return removeValue(obj, trieOf(segmentLists(paths)));
}

defineBuiltin('json.remove', { fn: ([obj, paths]) => jsonRemove(obj, paths) });
