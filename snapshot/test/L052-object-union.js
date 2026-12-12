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

test('object.union: disjoint keys, empty operands, scalar conflict won by the right', () => {
  assert.deepEqual(value('p := object.union({"a": 1}, {"b": 2})'), { a: 1, b: 2 });
  assert.deepEqual(value('p := object.union({}, {})'), {});
  assert.deepEqual(value('p := object.union({}, {"a": 1})'), { a: 1 });
  assert.deepEqual(value('p := object.union({"a": 1}, {})'), { a: 1 });
  assert.deepEqual(value('p := object.union({"a": 1}, {"a": 2})'), { a: 2 });
});

test('object.union: object/object conflicts merge recursively, three levels deep', () => {
  assert.deepEqual(
    value('p := object.union({"a": {"x": 1, "y": 2}}, {"a": {"y": 3, "z": 4}})'),
    { a: { x: 1, y: 3, z: 4 } },
  );
  assert.deepEqual(
    value('p := object.union({"a": {"b": {"c": 1, "d": 2}}}, {"a": {"b": {"d": 3, "e": 4}}})'),
    { a: { b: { c: 1, d: 3, e: 4 } } },
  );
  assert.deepEqual(value('p := object.union({"a": {}}, {"a": {"x": 1}})'), { a: { x: 1 } });
});

test('object.union: non-object conflicts are replaced whole — arrays, sets, scalars, null', () => {
  assert.deepEqual(value('p := object.union({"a": [1, 2]}, {"a": [3]})'), { a: [3] });
  assert.deepEqual(value('p := object.union({"a": {1, 2}}, {"a": {2, 3}})'), { a: [2, 3] });
  assert.deepEqual(value('p := object.union({"a": 1}, {"a": {"x": 1}})'), { a: { x: 1 } });
  assert.deepEqual(value('p := object.union({"a": {"x": 1}}, {"a": 1})'), { a: 1 });
  assert.deepEqual(value('p := object.union({"a": null}, {"a": {"x": 1}})'), { a: { x: 1 } });
  assert.deepEqual(value('p := object.union({"a": [{"x": 1}]}, {"a": [{"y": 2}]})'), { a: [{ y: 2 }] });
});

test('object.union: non-string keys compare by value and inputs are not mutated', () => {
  assert.deepEqual(value('p := object.union({[1]: "x", "s": 0}, {[1]: "y"})'), { '[1]': 'y', s: 0 });
  assert.equal(value(`p if {
    x := {"a": {"n": 1}, "b": 2}
    y := {"a": {"m": 3}}
    object.union(x, y) == {"a": {"n": 1, "m": 3}, "b": 2}
    x == {"a": {"n": 1}, "b": 2}
    y == {"a": {"m": 3}}
  }`), true);
});

test('object.union_n: empty list is {}, single element is that object, fold is left to right', () => {
  assert.deepEqual(value('p := object.union_n([])'), {});
  assert.deepEqual(value('p := object.union_n([{"foo": "bar"}])'), { foo: 'bar' });
  assert.deepEqual(value('p := object.union_n([{"foo": "bar"}, {"x": "y"}])'), { foo: 'bar', x: 'y' });
  assert.deepEqual(value('p := object.union_n([{"foo": "bar"}, {"foo": "baz"}])'), { foo: 'baz' });
  assert.deepEqual(
    value('p := object.union_n([{"a": 1, "b": 2, "c": 3}, {"foo": "baz", "a": "a", "b": 2, "d": 4}, {"a": "final A!", "e": 5}])'),
    { a: 'final A!', b: 2, c: 3, d: 4, e: 5, foo: 'baz' },
  );
});

test('object.union_n: the fold merges recursively at every step', () => {
  assert.deepEqual(
    value('p := object.union_n([{"a": {"x": 1, "y": 2}}, {"a": {"y": 3}}, {"a": {"z": 4}, "b": 1}])'),
    { a: { x: 1, y: 3, z: 4 }, b: 1 },
  );
  assert.deepEqual(value('p := object.union_n([{"a": [1, 2]}, {"a": [3]}])'), { a: [3] });
  assert.deepEqual(value('p := object.union_n([{"a": {1, 2}}, {"a": {2, 3}}])'), { a: [2, 3] });
  assert.deepEqual(value('p := object.union_n([{"a": 1}, {"a": {"x": 1}}])'), { a: { x: 1 } });
  assert.deepEqual(value('p := object.union_n([{"a": {"x": 1}}, {"a": 1}])'), { a: 1 });
});

test('output-argument form, as the public examples call object.union', () => {
  assert.deepEqual(value('p := x if { object.union({"a": 1}, {"b": 2}, x) }'), { a: 1, b: 2 });
  assert.deepEqual(value('p := x if { object.union({"a": {"x": 1}}, {"a": {"y": 2}}, x) }'), { a: { x: 1, y: 2 } });
});

test('object.union: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := object.union(input.x, {"b": 2})', 'object.union: operand 1 must be object but got array', { input: '{"x": [1, 2, 3]}' });
  failure('p := object.union(input.x, {"b": 2})', 'object.union: operand 1 must be object but got string', { input: '{"x": "foo"}' });
  failure('p := object.union(input.x, {"b": 2})', 'object.union: operand 1 must be object but got number', { input: '{"x": 42}' });
  failure('p := object.union(input.x, {"b": 2})', 'object.union: operand 1 must be object but got boolean', { input: '{"x": true}' });
  failure('p := object.union(input.x, {"b": 2})', 'object.union: operand 1 must be object but got null', { input: '{"x": null}' });
  failure('p := object.union({"a": 1}, input.x)', 'object.union: operand 2 must be object but got array', { input: '{"x": [1]}' });
  failure('p := object.union({"a": 1}, input.x)', 'object.union: operand 2 must be object but got string', { input: '{"x": "s"}' });
});

test('object.union: operand 1 is reported first when both operands are bad', () => {
  failure('p := object.union(input.x, input.y)', 'object.union: operand 1 must be object but got array', { input: '{"x": [1], "y": "s"}' });
});

test('object.union_n: a non-array operand is an OPA operand error', () => {
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array but got object', { input: '{"x": {}}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array but got string', { input: '{"x": "s"}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array but got number', { input: '{"x": 7}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array but got null', { input: '{"x": null}' });
});

test('object.union_n: a non-object element is an OPA element error, wherever it sits', () => {
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array of objects but got array containing string', { input: '{"x": [{"foo": 1}, {"bar": 2}, "baz"]}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array of objects but got array containing number', { input: '{"x": [42, {"a": 1}]}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array of objects but got array containing array', { input: '{"x": [{"a": 1}, [1]]}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array of objects but got array containing boolean', { input: '{"x": [{"a": 1}, true]}' });
  failure('p := object.union_n(input.x)', 'object.union_n: operand 1 must be array of objects but got array containing null', { input: '{"x": [{"a": 1}, null]}' });
});
