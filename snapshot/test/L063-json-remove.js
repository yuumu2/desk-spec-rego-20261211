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

test('json.remove: base, multiple roots, set and array path operands', () => {
  assert.deepEqual(
    value('p := json.remove({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {"a/b/c"})'),
    { a: { b: { d: 8 } }, e: 9 },
  );
  assert.deepEqual(
    value('p := json.remove({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {"a/b/c", "e"})'),
    { a: { b: { d: 8 } } },
  );
  assert.deepEqual(
    value('p := json.remove({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, ["a/b/c", "e"])'),
    { a: { b: { d: 8 } } },
  );
});

test('json.remove: shared roots merge, and a parent path wins over a child path in either order', () => {
  assert.deepEqual(
    value('p := json.remove({"a": {"b": {"c": 7, "d": 8}, "e": 9}}, {"a/b/c", "a/e"})'),
    { a: { b: { d: 8 } } },
  );
  assert.deepEqual(value('p := json.remove({"a": {"b": 7}, "c": 1}, {"a", "a/b"})'), { c: 1 });
  assert.deepEqual(value('p := json.remove({"a": {"b": 7}, "c": 1}, {"a/b", "a"})'), { c: 1 });
});

test('json.remove: empty path collections remove nothing; deleting everything leaves {}', () => {
  assert.deepEqual(value('p := json.remove({"a": 7}, set())'), { a: 7 });
  assert.deepEqual(value('p := json.remove({"a": 7}, [])'), { a: 7 });
  assert.deepEqual(value('p := json.remove({}, {"a/b"})'), {});
  assert.deepEqual(value('p := json.remove({"a": {"b": 7}, "c": 1}, {"a", "c"})'), {});
  // A key emptied by the removal still stands.
  assert.deepEqual(value('p := json.remove({"a": {"b": 7}, "c": 1}, {"a/b", "c"})'), { a: {} });
});

test('json.remove: string path parsing — leading slashes dropped, "" removes nothing, "/" is the empty key', () => {
  assert.deepEqual(value('p := json.remove({"a": 1, "b": 2}, {"/a"})'), { b: 2 });
  assert.deepEqual(value('p := json.remove({"a": 1, "b": 2}, {"//a"})'), { b: 2 });
  assert.deepEqual(value('p := json.remove({"": 7, "a": 1}, {""})'), { '': 7, a: 1 });
  assert.deepEqual(value('p := json.remove({"": 7, "a": 1}, {"/"})'), { a: 1 });
  assert.deepEqual(value('p := json.remove({"a": {"": 3, "b": 1}}, {"a/"})'), { a: { b: 1 } });
  assert.deepEqual(value('p := json.remove({"a": {"": {"b": 1}, "c": 2}}, {"a//b"})'), { a: { '': {}, c: 2 } });
  assert.deepEqual(value('p := json.remove({"a": {"b": 1}}, {"a//b"})'), { a: { b: 1 } });
});

test('json.remove: string segments are unescaped (~1 then ~0); array-form segments are literal values', () => {
  assert.deepEqual(value('p := json.remove({"a/b": 1, "a~1b": 2}, {"a~1b"})'), { 'a~1b': 2 });
  assert.deepEqual(value('p := json.remove({"a~b": 1, "c": 2}, {"a~0b"})'), { c: 2 });
  assert.deepEqual(value('p := json.remove({"~1": 1, "a": 2}, {"~01"})'), { a: 2 });
  assert.deepEqual(value('p := json.remove({"a~1b": 1, "a/b": 2}, {["a~1b"]})'), { 'a/b': 2 });
});

test('json.remove: missing keys contribute nothing; a scalar is left whole past the path end', () => {
  assert.deepEqual(value('p := json.remove({"a": 1}, {"x/y"})'), { a: 1 });
  assert.deepEqual(value('p := json.remove({"a": {"b": 1}}, {"a/x/y"})'), { a: { b: 1 } });
  assert.deepEqual(value('p := json.remove({"a": 5}, {"a/b"})'), { a: 5 });
  assert.deepEqual(value('p := json.remove({"a": {"b": 5}}, {"a/b/c"})'), { a: { b: 5 } });
  assert.deepEqual(value('p := json.remove({"a": null}, {"a/b"})'), { a: null });
});

test('json.remove: arrays drop the named elements of the original array, survivors compacted in order', () => {
  assert.deepEqual(
    value('p := json.remove({"a": [{"b": 7, "c": 8}, {"d": 9}]}, {"a/0/b", "a/1"})'),
    { a: [{ c: 8 }] },
  );
  assert.deepEqual(value('p := json.remove({"a": [10, 20, 30]}, {"a/0", "a/2"})'), { a: [20] });
  assert.deepEqual(value('p := json.remove({"a": [10, 20, 30]}, {"a/2", "a/0"})'), { a: [20] });
  assert.deepEqual(value('p := json.remove({"a": {"b": [10, 20, 30]}}, {"a/b/1"})'), { a: { b: [10, 30] } });
  // Out-of-range and non-canonical indices name nothing.
  assert.deepEqual(value('p := json.remove({"a": [1, 2]}, {"a/5", "a/-1", "a/-", "a/01", "a/x"})'), { a: [1, 2] });
  // An element emptied by the removal still stands in the array.
  assert.deepEqual(value('p := json.remove({"a": [{"b": 1}]}, {"a/0/b"})'), { a: [{}] });
  assert.deepEqual(value('p := json.remove({"a": [[1, 2]]}, {"a/0/1"})'), { a: [[1]] });
});

test('json.remove: array-form segments are values — keys of any type, and only strings index arrays', () => {
  assert.deepEqual(
    value('p := json.remove({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {["a", "b", "c"], ["e"]})'),
    { a: { b: { d: 8 } } },
  );
  assert.deepEqual(value('p := json.remove({1: "one", 2: "two"}, {[1]})'), { 2: 'two' });
  assert.deepEqual(value('p := json.remove({true: "yes", false: "no"}, {[true]})'), { false: 'no' });
  assert.deepEqual(value('p := json.remove({[1, 2]: "x", "a": 1}, {[[1, 2]]})'), { a: 1 });
  // A number segment never indexes an array; the string of the number does.
  assert.deepEqual(value('p := json.remove({"a": [10, 20]}, {["a", 0]})'), { a: [10, 20] });
  assert.deepEqual(value('p := json.remove({"a": [10, 20]}, {["a", "0"]})'), { a: [20] });
  // An empty array path removes nothing.
  assert.deepEqual(value('p := json.remove({"a": 1, "b": 2}, {[]})'), { a: 1, b: 2 });
});

test('json.remove: sets as values drop the elements the segments equal, each recursed into', () => {
  assert.deepEqual(value('p := json.remove({"a": {1, 2, 3}}, {"a"})'), {});
  assert.deepEqual(value('p := json.remove({"a": {1, 2, 3}}, {["a", 1]})'), { a: [2, 3] });
  // A string segment "1" does not equal the number 1.
  assert.deepEqual(value('p := json.remove({"a": {1, 2, 3}}, {"a/1"})'), { a: [1, 2, 3] });
  assert.deepEqual(value('p := json.remove({"a": {"x", "y"}}, {"a/x"})'), { a: ['y'] });
  assert.deepEqual(
    value('p := json.remove({"a": {{"b": 1, "c": 9}, {"b": 2}}}, {["a", {"b": 1, "c": 9}, "b"]})'),
    { a: [{ b: 2 }, { c: 9 }] },
  );
  // A set emptied by the removal still stands as an empty set.
  assert.deepEqual(value('p := json.remove({"a": {"b": {1, 2}}}, {["a", "b", 1], ["a", "b", 2]})'), { a: { b: [] } });
});

test('json.remove: the object with number keys example, and removal never mutates its input', () => {
  assert.deepEqual(
    value('p := json.remove({"a": [{"1": ["b", "c", "d"]}, {"x": "y"}]}, {"a/0/1/2"})'),
    { a: [{ 1: ['b', 'c'] }, { x: 'y' }] },
  );
  assert.deepEqual(value(`p if {
    x := {"a": {"b": 2, "c": 3}}
    json.remove(x, {"a"}) == {}
    json.remove(x, {"a/b"}) == {"a": {"c": 3}}
    json.remove(x, {"a/c"}) == {"a": {"b": 2}}
    x == {"a": {"b": 2, "c": 3}}
  }`), true);
});

test('json.remove: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := x if { json.remove(input.obj, input.paths, x) }',
    'json.remove: operand 1 must be object but got array', { input: '{"obj": [1], "paths": ["a"]}' });
  failure('p := x if { json.remove(input.obj, input.paths, x) }',
    'json.remove: operand 1 must be object but got number', { input: '{"obj": 5, "paths": 42}' });
  failure('p := x if { json.remove(input.obj, input.paths, x) }',
    'json.remove: operand 2 must be one of {set, array} but got string', { input: '{"obj": {"a": 1}, "paths": "a"}' });
  failure('p := x if { json.remove(input.obj, input.paths, x) }',
    'json.remove: operand 2 must be one of {set, array} containing string paths or array of path segments but got number',
    { input: '{"obj": {"a": 1}, "paths": [42]}' });
  failure('p := x if { json.remove(input.obj, input.paths, x) }',
    'json.remove: operand 2 must be one of {set, array} containing string paths or array of path segments but got boolean',
    { input: '{"obj": {"a": 1}, "paths": [true, 42]}' });
});
