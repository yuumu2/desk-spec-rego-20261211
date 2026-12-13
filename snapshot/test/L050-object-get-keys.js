import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}

test('object.get: single key found and not found', () => {
  assert.equal(value('p := object.get({"a": "b"}, "a", "c")'), 'b');
  assert.equal(value('p := object.get({"a": "b"}, "c", "c")'), 'c');
  assert.equal(value('p := object.get({1: 2}, 1, 3)'), 2);
  assert.equal(value('p := object.get({1: 2}, 2, 3)'), 3);
  assert.deepEqual(value('p := object.get({"a": {"b": "c"}}, "a", true)'), { b: 'c' });
  assert.equal(value('p := object.get({"a": {"b": "c"}}, "b", true)'), true);
  assert.deepEqual(value('p := object.get({}, "a", {"d": [1]})'), { d: [1] });
});

test('object.get: any value may be a single key', () => {
  assert.equal(value('p := object.get({{"x": 1}: "objkey"}, {"x": 1}, 99)'), 'objkey');
  assert.equal(value('p := object.get({{1, 2}: "setkey"}, {1, 2}, 99)'), 'setkey');
  assert.equal(value('p := object.get({true: 1, null: 2}, null, 99)'), 2);
  assert.equal(value('p := object.get({true: 1, null: 2}, false, 99)'), 99);
});

test('object.get: empty path returns the object itself', () => {
  assert.deepEqual(value('p := object.get({"a": 1}, [], 2)'), { a: 1 });
  assert.deepEqual(value('p := object.get({}, [], 2)'), {});
});

test('object.get: paths walk nested objects', () => {
  assert.equal(value('p := object.get({"a": 1}, ["a"], 2)'), 1);
  assert.equal(value('p := object.get({"a": {"b": 1}}, ["a", "b"], 2)'), 1);
  assert.equal(value('p := object.get({"a": {"b": {"c": 1}}}, ["a", "b", "c"], 2)'), 1);
  assert.equal(value('p := object.get({"a": 1}, ["b"], 2)'), 2);
  assert.equal(value('p := object.get({"a": {"b": 1}}, ["b", "a"], 2)'), 2);
  assert.equal(value('p := object.get({"a": {"b": {"c": 1}}}, ["a", "b", "a"], 2)'), 2);
});

test('object.get: path segments may be any value, incl. arrays as keys', () => {
  assert.equal(value('p := object.get({1: {"b": {[1, 2, 3]: 1}}}, [1, "b", [1, 2, 3]], 2)'), 1);
  // a bare array key is a path, so the array-keyed entry is reached via a one-element path
  assert.equal(value('p := object.get({[1, 2]: "arrkey"}, [[1, 2]], 99)'), 'arrkey');
  assert.equal(value('p := object.get({[1, 2]: "arrkey"}, [1, 2], 99)'), 99);
});

test('object.get: paths walk into arrays by integer index', () => {
  assert.equal(value('p := object.get({"a": {"b": [{"c": 1}]}}, ["a", "b", 0, "c"], 2)'), 1);
  assert.equal(value('p := object.get({"a": [10, 20, 30]}, ["a", 1], 99)'), 20);
  assert.equal(value('p := object.get({"a": [10, 20, 30]}, ["a", 1.0], 99)'), 20);
  assert.equal(value('p := object.get({"a": [10, 20, 30]}, ["a", -0.0], 99)'), 10);
  assert.equal(value('p := object.get({"a": [[1, 2], [3]]}, ["a", 1, 0], 99)'), 3);
});

test('object.get: bad array indices and non-container intermediates give the default', () => {
  assert.equal(value('p := object.get({"a": [10, 20]}, ["a", -1], 99)'), 99);
  assert.equal(value('p := object.get({"a": [10, 20]}, ["a", 2], 99)'), 99);
  assert.equal(value('p := object.get({"a": [10, 20]}, ["a", 1.5], 99)'), 99);
  assert.equal(value('p := object.get({"a": [10, 20]}, ["a", "1"], 99)'), 99);
  assert.equal(value('p := object.get({"a": {"b": [1, 2, 3]}}, ["a", "b", "a"], 2)'), 2);
  assert.equal(value('p := object.get({"a": 5}, ["a", "b"], 99)'), 99);
  assert.equal(value('p := object.get({"a": null}, ["a", "b"], 99)'), 99);
  assert.equal(value('p := object.get({"a": "str"}, ["a", 0], 99)'), 99);
});

test('object.get: paths walk into sets — a held segment steps to itself', () => {
  assert.equal(value('p := object.get({"a": {1, 2}}, ["a", 1], 99)'), 1);
  assert.equal(value('p := object.get({"a": {1, 2}}, ["a", 3], 99)'), 99);
  assert.equal(value('p := object.get({"a": {{"x": 1}, {"y": 2}}}, ["a", {"x": 1}, "x"], 99)'), 1);
  assert.deepEqual(value('p := object.get({"a": {{"x": 1}}}, ["a", {"x": 1}], 99)'), { x: 1 });
});

test('object.get: dynamic operands, output-argument form, no mutation', () => {
  assert.equal(value('p := object.get(input.x, "a", 99)', { input: '{"x": {"a": 1}}' }), 1);
  assert.equal(value('p := object.get(input.x, input.k, 99)', { input: '{"x": {"a": 1}, "k": ["a"]}' }), 1);
  assert.equal(value('p := x if { object.get({"a": 1}, "a", 2, x) }'), 1);
  assert.deepEqual(value('q := {"a": {"b": 1}}\np := [object.get(q, ["a", "b"], 9), q]'), [1, { a: { b: 1 } }]);
  assert.equal(value('p := count(object.keys({"a": 1, "b": 2}))'), 2);
});

test('object.keys: the set of keys, of any type', () => {
  assert.deepEqual(value('p := object.keys({"a": 1, "b": 2})'), ['a', 'b']);
  assert.deepEqual(value('p := object.keys({1: 1, 2: 2})'), [1, 2]);
  assert.deepEqual(value('p := object.keys({{"a": 1}: 1, {"b": 2}: 2})'), [{ a: 1 }, { b: 2 }]);
  assert.deepEqual(value('p := object.keys({{"a"}: 1, {"b"}: 2})'), [['a'], ['b']]);
  assert.deepEqual(value('p := object.keys({["a"]: 1, ["b"]: 2})'), [['a'], ['b']]);
  assert.deepEqual(value('p := object.keys({})'), []);
  assert.deepEqual(value('p := object.keys(input.x)', { input: '{"x": {"z": 1, "a": 2}}' }), ['a', 'z']);
  assert.deepEqual(value('p := x if { object.keys({"a": 1}, x) }'), ['a']);
});

test('object.get / object.keys: undefined operands leave the call undefined in both modes', () => {
  for (const strict of [false, true]) {
    assert.equal(run('p := object.get(input.missing, "a", 1)', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := object.get({"a": 1}, input.missing, 1)', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := object.keys(input.missing)', { input: '{"x": 1}', strict }), '[]');
  }
});

test('object.get: bad first operand is OPA operand error (strict) and undefined (non-strict)', () => {
  failure('p := object.get(input.x, "a", 99)', 'eval_type_error', 'object.get: operand 1 must be object but got string', { input: '{"x": "abc"}' });
  failure('p := object.get(input.x, "a", 99)', 'eval_type_error', 'object.get: operand 1 must be object but got number', { input: '{"x": 42}' });
  failure('p := object.get(input.x, "a", 99)', 'eval_type_error', 'object.get: operand 1 must be object but got boolean', { input: '{"x": true}' });
  failure('p := object.get(input.x, "a", 99)', 'eval_type_error', 'object.get: operand 1 must be object but got null', { input: '{"x": null}' });
  failure('p := object.get(input.x, "a", 99)', 'eval_type_error', 'object.get: operand 1 must be object but got array', { input: '{"x": [1, 2]}' });
});

test('object.keys: bad operand is OPA operand error (strict) and undefined (non-strict)', () => {
  failure('p := object.keys(input.x)', 'eval_type_error', 'object.keys: operand 1 must be object but got string', { input: '{"x": "abc"}' });
  failure('p := object.keys(input.x)', 'eval_type_error', 'object.keys: operand 1 must be object but got number', { input: '{"x": 42}' });
  failure('p := object.keys(input.x)', 'eval_type_error', 'object.keys: operand 1 must be object but got boolean', { input: '{"x": false}' });
  failure('p := object.keys(input.x)', 'eval_type_error', 'object.keys: operand 1 must be object but got null', { input: '{"x": null}' });
  failure('p := object.keys(input.x)', 'eval_type_error', 'object.keys: operand 1 must be object but got array', { input: '{"x": [1]}' });
});
