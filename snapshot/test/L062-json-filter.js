import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

function failure(source, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'eval_type_error', message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}

test('json.filter: base, multiple roots, set and array path operands', () => {
  assert.deepEqual(
    value('p := json.filter({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {"a/b/c"})'),
    { a: { b: { c: 7 } } },
  );
  assert.deepEqual(
    value('p := json.filter({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {"a/b/c", "e"})'),
    { a: { b: { c: 7 } }, e: 9 },
  );
  assert.deepEqual(
    value('p := json.filter({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, ["a/b/c", "e"])'),
    { a: { b: { c: 7 } }, e: 9 },
  );
});

test('json.filter: shared roots merge, and a parent path wins over a child path in either order', () => {
  assert.deepEqual(
    value('p := json.filter({"a": {"b": {"c": 7, "d": 8}, "e": 9}}, {"a/b/c", "a/e"})'),
    { a: { b: { c: 7 }, e: 9 } },
  );
  assert.deepEqual(value('p := json.filter({"a": {"b": 7}}, {"a", "a/b"})'), { a: { b: 7 } });
  assert.deepEqual(value('p := json.filter({"a": {"b": 7}}, {"a/b", "a"})'), { a: { b: 7 } });
});

test('json.filter: empty path collections and empty objects filter to {}', () => {
  assert.deepEqual(value('p := json.filter({"a": 7}, set())'), {});
  assert.deepEqual(value('p := json.filter({"a": 7}, [])'), {});
  assert.deepEqual(value('p := json.filter({}, {"a/b"})'), {});
});

test('json.filter: string path parsing — leading slashes dropped, "" selects nothing, "/" is the empty key', () => {
  assert.deepEqual(value('p := json.filter({"a": 1}, {"/a"})'), { a: 1 });
  assert.deepEqual(value('p := json.filter({"a": 1}, {"//a"})'), { a: 1 });
  assert.deepEqual(value('p := json.filter({"": 7, "a": 1}, {""})'), {});
  assert.deepEqual(value('p := json.filter({"": 7}, {"/"})'), { '': 7 });
  assert.deepEqual(value('p := json.filter({"a": {"": 3}}, {"a/"})'), { a: { '': 3 } });
  assert.deepEqual(value('p := json.filter({"a": {"": {"b": 1}}}, {"a//b"})'), { a: { '': { b: 1 } } });
  assert.deepEqual(value('p := json.filter({"a": {"b": 1}}, {"a//b"})'), { a: {} });
});

test('json.filter: string segments are unescaped (~1 then ~0); array-form segments are literal values', () => {
  assert.deepEqual(value('p := json.filter({"a/b": 1, "a~1b": 2}, {"a~1b"})'), { 'a/b': 1 });
  assert.deepEqual(value('p := json.filter({"a~b": 1}, {"a~0b"})'), { 'a~b': 1 });
  assert.deepEqual(value('p := json.filter({"~1": 1}, {"~01"})'), { '~1': 1 });
  assert.deepEqual(value('p := json.filter({"a~1b": 1, "a/b": 2}, {["a~1b"]})'), { 'a~1b': 1 });
});

test('json.filter: missing keys contribute nothing; a scalar is kept whole past the path end', () => {
  assert.deepEqual(value('p := json.filter({"a": 1}, {"x/y"})'), {});
  assert.deepEqual(value('p := json.filter({"a": {"b": 1}}, {"a/x/y"})'), { a: {} });
  assert.deepEqual(value('p := json.filter({"a": 5}, {"a/b"})'), { a: 5 });
  assert.deepEqual(value('p := json.filter({"a": {"b": 5}}, {"a/b/c"})'), { a: { b: 5 } });
  assert.deepEqual(value('p := json.filter({"a": null}, {"a/b"})'), { a: null });
});

test('json.filter: arrays keep only the named elements, filtered, in index order, compacted', () => {
  assert.deepEqual(
    value('p := json.filter({"a": [{"b": 7, "c": 8}, {"d": 9}]}, {"a/0/b", "a/1"})'),
    { a: [{ b: 7 }, { d: 9 }] },
  );
  assert.deepEqual(value('p := json.filter({"a": [10, 20, 30]}, {"a/2", "a/0"})'), { a: [10, 30] });
  assert.deepEqual(value('p := json.filter({"a": {"b": [10, 20, 30]}}, {"a/b/1"})'), { a: { b: [20] } });
  // Out-of-range and non-canonical indices name nothing.
  assert.deepEqual(value('p := json.filter({"a": [1, 2]}, {"a/5", "a/-1", "a/-", "a/01", "a/x"})'), { a: [] });
  // An element filtered down to an empty composite still stands in the array.
  assert.deepEqual(value('p := json.filter({"a": [{"b": 1}]}, {"a/0/x/y"})'), { a: [{}] });
  assert.deepEqual(value('p := json.filter({"a": [[1, 2]]}, {"a/0/5"})'), { a: [[]] });
});

test('json.filter: array-form segments are values — keys of any type, and only strings index arrays', () => {
  assert.deepEqual(
    value('p := json.filter({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {["a", "b", "c"], ["e"]})'),
    { a: { b: { c: 7 } }, e: 9 },
  );
  assert.deepEqual(value('p := json.filter({1: "one", 2: "two"}, {[1]})'), { 1: 'one' });
  assert.deepEqual(value('p := json.filter({true: "yes"}, {[true]})'), { true: 'yes' });
  assert.deepEqual(value('p := json.filter({[1, 2]: "x", "a": 1}, {[[1, 2]]})'), { '[1,2]': 'x' });
  // A number segment never indexes an array; the string of the number does.
  assert.deepEqual(value('p := json.filter({"a": [10, 20]}, {["a", 0]})'), { a: [] });
  assert.deepEqual(value('p := json.filter({"a": [10, 20]}, {["a", "0"]})'), { a: [10] });
  // An empty array path selects nothing.
  assert.deepEqual(value('p := json.filter({"a": 1, "b": 2}, {[]})'), {});
});

test('json.filter: sets as values keep the elements the segments equal, each filtered', () => {
  assert.deepEqual(value('p := json.filter({"a": {1, 2, 3}}, {"a"})'), { a: [1, 2, 3] });
  assert.deepEqual(value('p := json.filter({"a": {1, 2, 3}}, {["a", 1]})'), { a: [1] });
  // A string segment "1" does not equal the number 1.
  assert.deepEqual(value('p := json.filter({"a": {1, 2, 3}}, {"a/1"})'), { a: [] });
  assert.deepEqual(value('p := json.filter({"a": {"x", "y"}}, {"a/x"})'), { a: ['x'] });
  assert.deepEqual(
    value('p := json.filter({"a": {{"b": 1, "c": 9}, {"b": 2}}}, {["a", {"b": 1, "c": 9}, "b"]})'),
    { a: [{ b: 1 }] },
  );
  // A set filtered to nothing still stands as an empty set.
  assert.deepEqual(value('p := json.filter({"a": {"b": {1, 2}}}, {"a/b/9"})'), { a: { b: [] } });
});

test('json.filter: the object with number keys example, and filtering never mutates its input', () => {
  assert.deepEqual(
    value('p := json.filter({"a": [{"1": ["b", "c", "d"]}, {"x": "y"}]}, {"a/0/1/2"})'),
    { a: [{ 1: ['d'] }] },
  );
  assert.deepEqual(value(`p if {
    x := {"a": {"b": 2, "c": 3}}
    json.filter(x, {"a/b"}) == {"a": {"b": 2}}
    json.filter(x, {"a/c"}) == {"a": {"c": 3}}
    x == {"a": {"b": 2, "c": 3}}
  }`), true);
});

test('json.filter: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := x if { json.filter(input.obj, input.paths, x) }',
    'json.filter: operand 1 must be object but got array', { input: '{"obj": [1], "paths": ["a"]}' });
  failure('p := x if { json.filter(input.obj, input.paths, x) }',
    'json.filter: operand 1 must be object but got number', { input: '{"obj": 5, "paths": 42}' });
  failure('p := x if { json.filter(input.obj, input.paths, x) }',
    'json.filter: operand 2 must be one of {set, array} but got string', { input: '{"obj": {"a": 1}, "paths": "a"}' });
  failure('p := x if { json.filter(input.obj, input.paths, x) }',
    'json.filter: operand 2 must be one of {set, array} containing string paths or array of path segments but got number',
    { input: '{"obj": {"a": 1}, "paths": [42]}' });
  failure('p := x if { json.filter(input.obj, input.paths, x) }',
    'json.filter: operand 2 must be one of {set, array} containing string paths or array of path segments but got boolean',
    { input: '{"obj": {"a": 1}, "paths": [true, 42]}' });
});
