// L062-json-filter: json.filter. Its row is in DESIGN.md "Leaves".
//
// json.filter(obj, paths) is OPA v1.23.0's builtin: the object `obj` rebuilt holding only what the
// given paths reach. A path is a string or an array of segments. A string path is parsed the way
// the binary measures out: the empty string is a path of no segments (and selects nothing), any
// run of leading '/' characters is dropped, and the rest is split on '/' — so "/a" and "a" are
// both the one segment "a", "/" is the one empty segment, "a/" is "a" then the empty segment, and
// "a//b" descends through the empty key. After the split each segment is unescaped JSON-Pointer
// style ('~1' to '/', then '~0' to '~'), measured: the path "a~1b" selects the key "a/b", not the
// key "a~1b", and "a~0b" selects "a~b". Array-form segments are values and are never unescaped.
// An array path's segments are Rego values themselves: a string segment is an object key of that
// name or an array index, and any other value is the key or set element it equals.
//
// The walk is a merge over all paths at once (a trie of segments), measured case by case against
// the real binary: an object keeps, for each first segment it actually holds as a key, that key
// with the filtered value (a missing key contributes nothing, not even an empty shell); an array
// keeps only the elements the paths name — a segment names an element only when it is a string
// holding a canonical non-negative integer ("0", "1", "12"; not "01", "-1", "-" or a number
// segment) inside the array — filtered, in index order, compacted with no holes; a set keeps the
// elements the segments equal, each filtered; and a scalar (null, boolean, number, string) is
// kept whole even when the path continues past it ({"a": 5} filtered by {"a/b"} is {"a": 5}).
// When one path is a prefix of another the shorter wins whole, in either order. A path that ends
// exactly at a node keeps that node whole. The input is never mutated.
//
// Errors are OPA's words, measured against the real binary with --strict-builtin-errors on
// dynamic (input) values, since literal bad operands are caught earlier by the type checker as
// `json.filter: invalid argument(s)` (that check is L035's): operand 1 must be an object
// (`json.filter: operand 1 must be object but got <type>`, checked first), operand 2 a set or an
// array (`json.filter: operand 2 must be one of {set, array} but got <type>`), and every element
// of operand 2 a string or an array (`json.filter: operand 2 must be one of {set, array}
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

const NAME = 'json.filter';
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

/** The segment lists of the paths operand, every element validated before any filtering happens. */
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
    if (segs.length === 0) continue; // a path of no segments selects nothing, not even the root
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

/** `node` filtered by the trie: only what the paths below this point reach, per the header's walk. */
function filterValue(node, trie) {
  if (trie.terminal || isScalar(node)) return node;
  if (isObject(node)) {
    const pairs = [];
    for (const [seg, sub] of trie.children.values()) {
      if (node.has(seg)) pairs.push([seg, filterValue(node.get(seg), sub)]);
    }
    return objectOf(pairs);
  }
  if (isArray(node)) {
    const picked = [];
    for (const [seg, sub] of trie.children.values()) {
      if (typeof seg !== 'string' || !INDEX.test(seg)) continue;
      const idx = BigInt(seg);
      if (idx < BigInt(node.length)) picked.push([Number(idx), filterValue(node[Number(idx)], sub)]);
    }
    picked.sort((a, b) => a[0] - b[0]);
    return arrayOf(picked.map(([, v]) => v));
  }
  if (isSet(node)) {
    const byKey = new Map(node.values().map((v) => [keyOf(v), v]));
    const elems = [];
    for (const [k, [, sub]] of trie.children) {
      if (byKey.has(k)) elems.push(filterValue(byKey.get(k), sub));
    }
    return setOf(elems);
  }
  return node;
}

/** json.filter(obj, paths): `obj` holding only what `paths` reach. */
export function jsonFilter(obj, paths) {
  operandOf(NAME, 1, obj, 'object');
  operandOf(NAME, 2, paths, 'set', 'array');
  return filterValue(obj, trieOf(segmentLists(paths)));
}

defineBuiltin('json.filter', { fn: ([obj, paths]) => jsonFilter(obj, paths) });
