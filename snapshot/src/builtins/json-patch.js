// L064-json-patch: json.patch (RFC 6902 over Rego values, sets included), json.pointer_escape. Its row is in
// DESIGN.md "Leaves".
//
// json.patch is OPA v1.23.0's builtin (v1/topdown jsonPatch, over its EditTree): the operations of RFC 6902 —
// add, remove, replace, move, copy, test — applied in order to a deep rebuild of the document, so a failure
// anywhere fails the whole call and the input document is never mutated. A path is either a string, split on
// '/' after a leading '/' is dropped ('' alone is the root) with each segment unescaped ('~1' to '/', then
// '~0' to '~'), or an array of segments, whose elements are Rego values themselves: a string segment is an
// object key of that name (never a number key), a number segment is an array index or a number key, and any
// other value is the key or set element it equals. A set is navigated like an object whose keys are its
// elements and whose value under a key is the element itself: adding to a set therefore inserts the path's
// last segment, and the inserted value must equal it; editing inside a set element swaps the element for
// the edited one. Errors are OPA's own words, measured against the real OPA v1.23.0 binary: a missing object
// key or set element on the way is 'path <seg> does not exist in <kind> term <term>', a missing final key of
// a remove/replace is 'cannot delete child key <seg> that does not exist', an array read past the end is
// 'path <n> does not exist in array term <term>', an array insert past the end is 'index for array insertion
// out of bounds', an array delete past the end is 'index for array delete out of bounds', a non-numeric
// string segment on an array is 'invalid string for indexing', a numeric string with a leading zero is
// 'leading zeros are not allowed in JSON paths', a non-integer number segment is 'invalid number type for
// indexing', any other segment type on an array is 'invalid type for indexing', and descending into a scalar
// is 'expected composite type, found value: <v> (type: ast.<Type>)'. A failed test is
// 'value from EditTree != patch value.\n\nExpected: <value>\n\nFound: <found>' with values in Rego text.

import { CODES, regoError } from '../core/errors.js';
import { builtinError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { decimalOf } from '../core/number.js';
import {
  arrayOf, equal, isArray, isNumber, isObject, isSet, objectOf, setOf, typeName,
} from '../core/value.js';

const NAME = 'json.patch';
const OPS = new Set(['add', 'remove', 'replace', 'move', 'copy', 'test']);
const AST_TYPES = { null: 'Null', boolean: 'Boolean', number: 'Number', string: 'String', array: 'Array', object: 'Object', set: 'Set' };

const fail = (message) => { throw builtinError(NAME, message); };

function pathTypeError(got) {
  return regoError(
    CODES.evalType,
    `${NAME}: operand 2 must be one of {set, array} containing string paths or array of path segments but got ${typeName(got)}`,
  );
}

/** The segments of a path operand: a string split and unescaped, or an array taken element by element. */
function parsePath(raw) {
  if (typeof raw === 'string') {
    if (raw === '') return [];
    const parts = raw.split('/');
    if (parts[0] === '') parts.shift();
    return parts.map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  }
  if (isArray(raw)) return [...raw];
  throw pathTypeError(raw);
}

/** The exact BigInt of an integer RegoNumber segment, or null when it is not an integer. */
function integerOf(n) {
  const d = decimalOf(n);
  if (d.sign === 0) return 0n;
  const zeros = d.exp - BigInt(d.digits.length);
  if (zeros < 0n) return null;
  return BigInt(d.sign) * BigInt(d.digits) * 10n ** zeros;
}

const NUMERIC_SEGMENT = /^-?(0|[1-9][0-9]*)$/;
const LEADING_ZERO = /^-?0[0-9]/;

/**
 * The array index a segment names: a BigInt, or the string 'end' for '-'. `dash` is only meaningful as a
 * position one past the last element; callers decide what standing there means for their operation.
 */
function arrayIndex(seg) {
  if (isNumber(seg)) {
    const i = integerOf(seg);
    if (i === null) fail('invalid number type for indexing');
    return i;
  }
  if (typeof seg === 'string') {
    if (seg === '-') return 'end';
    if (NUMERIC_SEGMENT.test(seg)) return BigInt(seg);
    if (LEADING_ZERO.test(seg)) fail('leading zeros are not allowed in JSON paths');
    fail('invalid string for indexing');
  }
  fail('invalid type for indexing');
}

function compositeError(node) {
  fail(`expected composite type, found value: ${textOf(node)} (type: ast.${AST_TYPES[typeName(node)]})`);
}

function notExist(seg, node) {
  fail(`path ${textOf(seg)} does not exist in ${typeName(node)} term ${textOf(node)}`);
}

/** The value at `segs` under `node`; every step must exist. */
function getAt(node, segs) {
  if (segs.length === 0) return node;
  const [seg, ...rest] = segs;
  if (isObject(node)) {
    if (!node.has(seg)) notExist(seg, node);
    return getAt(node.get(seg), rest);
  }
  if (isSet(node)) {
    if (!node.has(seg)) notExist(seg, node);
    return getAt(seg, rest);
  }
  if (isArray(node)) {
    let idx = arrayIndex(seg);
    if (idx === 'end') idx = BigInt(node.length);
    if (idx < 0n || idx >= BigInt(node.length)) fail(`path ${idx} does not exist in array term ${textOf(node)}`);
    return getAt(node[Number(idx)], rest);
  }
  return compositeError(node);
}

/** `node` with `value` inserted at `segs` (add, and the landing half of move/copy). */
function insertAt(node, segs, value) {
  if (segs.length === 0) return value;
  const [seg, ...rest] = segs;
  if (isObject(node)) {
    if (rest.length === 0) return objectOf([...node.entries(), [seg, value]]);
    if (!node.has(seg)) notExist(seg, node);
    const child = insertAt(node.get(seg), rest, value);
    return objectOf(node.entries().map(([k, v]) => (equal(k, seg) ? [k, child] : [k, v])));
  }
  if (isSet(node)) {
    if (rest.length === 0) {
      if (!equal(seg, value)) fail(`set key ${textOf(seg)} does not equal value to be inserted ${textOf(value)}`);
      return setOf([...node.values(), value]);
    }
    if (!node.has(seg)) notExist(seg, node);
    const child = insertAt(seg, rest, value);
    return setOf(node.values().map((v) => (equal(v, seg) ? child : v)));
  }
  if (isArray(node)) {
    let idx = arrayIndex(seg);
    if (idx === 'end') idx = BigInt(node.length);
    if (rest.length === 0) {
      if (idx < 0n || idx > BigInt(node.length)) fail('index for array insertion out of bounds');
      const at = Number(idx);
      return arrayOf([...node.slice(0, at), value, ...node.slice(at)]);
    }
    if (idx < 0n || idx >= BigInt(node.length)) fail(`path ${idx} does not exist in array term ${textOf(node)}`);
    const at = Number(idx);
    const child = insertAt(node[at], rest, value);
    return arrayOf(node.map((v, i) => (i === at ? child : v)));
  }
  return compositeError(node);
}

/** `node` with the value at `segs` deleted (remove, and the lifting half of move). */
function removeAt(node, segs) {
  const [seg, ...rest] = segs;
  if (isObject(node)) {
    if (!node.has(seg)) {
      if (rest.length === 0) fail(`cannot delete child key ${textOf(seg)} that does not exist`);
      notExist(seg, node);
    }
    if (rest.length === 0) return objectOf(node.entries().filter(([k]) => !equal(k, seg)));
    const child = removeAt(node.get(seg), rest);
    return objectOf(node.entries().map(([k, v]) => (equal(k, seg) ? [k, child] : [k, v])));
  }
  if (isSet(node)) {
    if (!node.has(seg)) {
      if (rest.length === 0) fail(`cannot delete child key ${textOf(seg)} that does not exist`);
      notExist(seg, node);
    }
    if (rest.length === 0) return setOf(node.values().filter((v) => !equal(v, seg)));
    const child = removeAt(seg, rest);
    return setOf(node.values().map((v) => (equal(v, seg) ? child : v)));
  }
  if (isArray(node)) {
    let idx = arrayIndex(seg);
    if (idx === 'end') idx = BigInt(node.length);
    if (rest.length === 0) {
      if (idx < 0n || idx >= BigInt(node.length)) fail('index for array delete out of bounds');
      const at = Number(idx);
      return arrayOf(node.filter((_, i) => i !== at));
    }
    if (idx < 0n || idx >= BigInt(node.length)) fail(`path ${idx} does not exist in array term ${textOf(node)}`);
    const at = Number(idx);
    const child = removeAt(node[at], rest);
    return arrayOf(node.map((v, i) => (i === at ? child : v)));
  }
  return compositeError(node);
}

/** `node` with the existing value at `segs` replaced by `value`: the target must already stand there. */
function replaceAt(node, segs, value) {
  if (segs.length === 0) return value;
  const [seg, ...rest] = segs;
  if (isObject(node)) {
    if (!node.has(seg)) {
      if (rest.length === 0) fail(`cannot delete child key ${textOf(seg)} that does not exist`);
      notExist(seg, node);
    }
    if (rest.length === 0) return objectOf(node.entries().map(([k, v]) => (equal(k, seg) ? [k, value] : [k, v])));
    const child = replaceAt(node.get(seg), rest, value);
    return objectOf(node.entries().map(([k, v]) => (equal(k, seg) ? [k, child] : [k, v])));
  }
  if (isSet(node)) {
    if (!node.has(seg)) {
      if (rest.length === 0) fail(`cannot delete child key ${textOf(seg)} that does not exist`);
      notExist(seg, node);
    }
    if (rest.length === 0) {
      if (!equal(seg, value)) fail(`set key ${textOf(seg)} does not equal value to be inserted ${textOf(value)}`);
      return node;
    }
    const child = replaceAt(seg, rest, value);
    return setOf(node.values().map((v) => (equal(v, seg) ? child : v)));
  }
  if (isArray(node)) {
    let idx = arrayIndex(seg);
    if (idx === 'end') idx = BigInt(node.length);
    if (idx < 0n || idx >= BigInt(node.length)) {
      if (rest.length === 0) fail('index for array delete out of bounds');
      fail(`path ${idx} does not exist in array term ${textOf(node)}`);
    }
    const at = Number(idx);
    if (rest.length === 0) return arrayOf(node.map((v, i) => (i === at ? value : v)));
    const child = replaceAt(node[at], rest, value);
    return arrayOf(node.map((v, i) => (i === at ? child : v)));
  }
  return compositeError(node);
}

function samePath(a, b) {
  return a.length === b.length && a.every((seg, i) => equal(seg, b[i]));
}

function applyOperation(doc, op) {
  if (!isObject(op)) fail('must be an array of JSON-Patch objects, but at least one element is not an object');
  if (!op.has('path')) fail("missing required attribute 'path'");
  if (!op.has('op')) fail("missing required attribute 'op'");
  const name = op.get('op');
  if (typeof name !== 'string' || !OPS.has(name)) fail(`unrecognized op: '${typeof name === 'string' ? name : textOf(name)}'`);
  const needsValue = name === 'add' || name === 'replace' || name === 'test';
  const needsFrom = name === 'move' || name === 'copy';
  if (needsValue && !op.has('value')) fail("missing required attribute 'value'");
  if (needsFrom && !op.has('from')) fail("missing required attribute 'from'");
  const path = parsePath(op.get('path'));
  if (name === 'add') return insertAt(doc, path, op.get('value'));
  if (name === 'remove') {
    if (path.length === 0) fail('cannot delete the root of the document');
    return removeAt(doc, path);
  }
  if (name === 'replace') return replaceAt(doc, path, op.get('value'));
  if (name === 'test') {
    const found = getAt(doc, path);
    const expected = op.get('value');
    if (!equal(found, expected)) {
      fail(`value from EditTree != patch value.\n\nExpected: ${textOf(expected)}\n\nFound: ${textOf(found)}`);
    }
    return doc;
  }
  const from = parsePath(op.get('from'));
  const lifted = getAt(doc, from);
  if (name === 'copy') return insertAt(doc, path, lifted);
  // move
  if (samePath(from, path)) {
    getAt(doc, from);
    return doc;
  }
  if (path.length > from.length && from.every((seg, i) => equal(seg, path[i]))) {
    if (from.length === 0) fail('deleted node encountered during insert operation');
    fail(`cannot unfold the already deleted composite node for key ${textOf(from[from.length - 1])}`);
  }
  return insertAt(removeAt(doc, from), path, lifted);
}

function jsonPatch(doc, patch) {
  const ops = isArray(patch) ? patch : isSet(patch) ? patch.values() : null;
  if (ops === null) throw operandTypeError(NAME, 2, patch, 'array');
  let result = doc;
  for (const op of ops) result = applyOperation(result, op);
  return result;
}

function pointerEscape(s) {
  operandOf('json.pointer_escape', 1, s, 'string');
  return s.replace(/~/g, '~0').replace(/\//g, '~1');
}

defineBuiltin('json.patch', { fn: ([doc, patch]) => jsonPatch(doc, patch) });
defineBuiltin('json.pointer_escape', { fn: ([s]) => pointerEscape(s) });
