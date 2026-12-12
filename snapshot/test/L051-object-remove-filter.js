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

test('object.remove: set of keys, values untouched below the top level', () => {
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}}, {"a"})'), { b: { c: 3 } });
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}, "d": 4}, {"b", "d"})'), { a: 1 });
  assert.deepEqual(value('p := object.remove({"a": {"b": {"c": 2}}, "x": 123}, {"a"})'), { x: 123 });
});

test('object.remove: array of keys, duplicates and missing keys are fine', () => {
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}, "d": 4}, ["d", "b", "d"])'), { a: 1 });
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}}, {"z"})'), { a: 1, b: { c: 3 } });
  assert.deepEqual(value('p := object.remove({}, {"a", "b"})'), {});
});

test('object.remove: object keys operand contributes only its keys', () => {
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}, "d": 4}, {"b": 1, "d": ""})'), { a: 1 });
  // The nested object under "a" is not a path: the whole "a" entry is removed (measured in OPA).
  assert.deepEqual(value('p := object.remove({"a": {"b": {"c": 2}}, "x": 123}, {"a": {"b": {"foo": "bar"}}})'), { x: 123 });
  assert.deepEqual(value('p := object.remove({"a": {"b": 1, "c": 2}}, {"a": {"b": 5}})'), {});
});

test('object.remove: empty keys of every shape keep the object; non-string keys compare by value', () => {
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}}, set())'), { a: 1, b: { c: 3 } });
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}}, [])'), { a: 1, b: { c: 3 } });
  assert.deepEqual(value('p := object.remove({"a": 1, "b": {"c": 3}}, {})'), { a: 1, b: { c: 3 } });
  assert.deepEqual(value('p := object.remove({"a": 1, [[7]]: 2}, {[[7]]})'), { a: 1 });
  assert.deepEqual(value('p := object.remove({1: "a", true: "b", "s": "c"}, {1, true})'), { s: 'c' });
});

test('object.remove: idempotent and the input object is not mutated', () => {
  assert.equal(value(`p if {
    x := {"a": 1, "b": 2, "c": 3}
    object.remove(x, {"a"}) == {"b": 2, "c": 3}
    object.remove(x, {"b"}) == {"a": 1, "c": 3}
    object.remove(object.remove(x, {"a"}), {"a"}) == {"b": 2, "c": 3}
    x == {"a": 1, "b": 2, "c": 3}
  }`), true);
});

test('object.filter: set, array and object keys operands keep only the named keys', () => {
  assert.deepEqual(value('p := object.filter({"a": 1, "b": 2, "c": 3, "e": 9}, {"a", "e"})'), { a: 1, e: 9 });
  assert.deepEqual(value('p := object.filter({"a": 1, "b": 2, "c": 3, "e": 9}, ["a", "e"])'), { a: 1, e: 9 });
  assert.deepEqual(value('p := object.filter({"a": 1, "b": 2, "c": 3, "e": 9}, {"a": "foo", "e": ""})'), { a: 1, e: 9 });
  assert.deepEqual(value('p := object.filter({"a": 1}, {"a", "z"})'), { a: 1 });
});

test('object.filter: kept values are whole, empty roots and empty object give {}', () => {
  assert.deepEqual(value('p := object.filter({"a": {"b": {"c": 7, "d": 8}}, "e": 9}, {"a"})'), { a: { b: { c: 7, d: 8 } } });
  // An object keys operand names top-level keys only; the value under "a" in the keys is ignored.
  assert.deepEqual(value('p := object.filter({"a": {"b": 1, "c": 2}, "d": 3}, {"a": {"b": 0}})'), { a: { b: 1, c: 2 } });
  assert.deepEqual(value('p := object.filter({"a": 7}, set())'), {});
  assert.deepEqual(value('p := object.filter({"a": 7}, [])'), {});
  assert.deepEqual(value('p := object.filter({"a": 7}, {})'), {});
  assert.deepEqual(value('p := object.filter({}, {"a"})'), {});
  assert.deepEqual(value('p := object.filter({"a": 1, [[7]]: 2}, {[[7]]})'), { '[[7]]': 2 });
});

test('object.filter: idempotent and the input object is not mutated', () => {
  assert.equal(value(`p if {
    x := {"a": 1, "b": 2, "c": 3}
    object.filter(x, {"a"}) == {"a": 1}
    object.filter(object.filter(x, {"a", "b"}), {"b"}) == {"b": 2}
    x == {"a": 1, "b": 2, "c": 3}
  }`), true);
});

test('output-argument form, as the public examples call them', () => {
  assert.deepEqual(value('p := x if { object.remove({"a": 1, "b": 2}, {"a"}, x) }'), { b: 2 });
  assert.deepEqual(value('p := x if { object.filter({"a": 1, "b": 2}, {"a"}, x) }'), { a: 1 });
});

test('object.remove: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := object.remove(input.x, {"a"})', 'object.remove: operand 1 must be object but got array', { input: '{"x": ["a"]}' });
  failure('p := object.remove(input.x, {"a"})', 'object.remove: operand 1 must be object but got boolean', { input: '{"x": false}' });
  failure('p := object.remove(input.x, {"a"})', 'object.remove: operand 1 must be object but got number', { input: '{"x": 123}' });
  failure('p := object.remove(input.x, {"a"})', 'object.remove: operand 1 must be object but got string', { input: '{"x": "foo"}' });
  failure('p := object.remove(input.x, {"a"})', 'object.remove: operand 1 must be object but got null', { input: '{"x": null}' });
  failure('p := object.remove({"a": 1}, input.x)', 'object.remove: operand 2 must be one of {object, set, array} but got string', { input: '{"x": "foo"}' });
  failure('p := object.remove({"a": 1}, input.x)', 'object.remove: operand 2 must be one of {object, set, array} but got boolean', { input: '{"x": true}' });
  failure('p := object.remove({"a": 1}, input.x)', 'object.remove: operand 2 must be one of {object, set, array} but got number', { input: '{"x": 22}' });
  failure('p := object.remove({"a": 1}, input.x)', 'object.remove: operand 2 must be one of {object, set, array} but got null', { input: '{"x": null}' });
});

test('object.filter: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := object.filter(input.x, {"a"})', 'object.filter: operand 1 must be object but got array', { input: '{"x": ["a"]}' });
  failure('p := object.filter(input.x, {"a"})', 'object.filter: operand 1 must be object but got boolean', { input: '{"x": false}' });
  failure('p := object.filter(input.x, {"a"})', 'object.filter: operand 1 must be object but got number', { input: '{"x": 123}' });
  failure('p := object.filter(input.x, {"a"})', 'object.filter: operand 1 must be object but got string', { input: '{"x": "foo"}' });
  failure('p := object.filter(input.x, {"a"})', 'object.filter: operand 1 must be object but got null', { input: '{"x": null}' });
  failure('p := object.filter({"a": 1}, input.x)', 'object.filter: operand 2 must be one of {object, set, array} but got string', { input: '{"x": "foo"}' });
  failure('p := object.filter({"a": 1}, input.x)', 'object.filter: operand 2 must be one of {object, set, array} but got boolean', { input: '{"x": true}' });
  failure('p := object.filter({"a": 1}, input.x)', 'object.filter: operand 2 must be one of {object, set, array} but got number', { input: '{"x": 22}' });
  failure('p := object.filter({"a": 1}, input.x)', 'object.filter: operand 2 must be one of {object, set, array} but got null', { input: '{"x": null}' });
});
