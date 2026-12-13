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

test('array.concat: concatenates two arrays, in order, duplicates kept', () => {
  assert.deepEqual(value('p := array.concat([1, 2], [3, 4])'), [1, 2, 3, 4]);
  assert.deepEqual(value('p := array.concat([1, 2, 1], [2])'), [1, 2, 1, 2]);
  assert.deepEqual(value('p := array.concat(["a"], ["b", "c"])'), ['a', 'b', 'c']);
  assert.deepEqual(value('p := array.concat([[1], {"a": 1}], [{1, 2}, null])'), [[1], { a: 1 }, [1, 2], null]);
});

test('array.concat: empty operands', () => {
  assert.deepEqual(value('p := array.concat([], [])'), []);
  assert.deepEqual(value('p := array.concat([1], [])'), [1]);
  assert.deepEqual(value('p := array.concat([], [2])'), [2]);
  assert.deepEqual(value('p := array.concat([], [])', { strict: true }), []);
});

test('array.concat: operands are not mutated and the result is fresh', () => {
  assert.deepEqual(value('q := [1, 2]\np := [q, array.concat(q, [3]), q]'), [[1, 2], [1, 2, 3], [1, 2]]);
  assert.deepEqual(value('p := array.concat(array.concat([1], [2]), array.concat([3], [4]))'), [1, 2, 3, 4]);
});

test('array.concat: dynamic values from input, output-argument form', () => {
  assert.deepEqual(value('p := array.concat(input.x, [3])', { input: '{"x": [1, 2]}' }), [1, 2, 3]);
  assert.deepEqual(value('p := x if { array.concat([1, 2], [3, 4], x) }'), [1, 2, 3, 4]);
  assert.equal(value('p := count(array.concat([1, 2], [3]))'), 3);
});

test('array.slice: basic ranges, stop exclusive', () => {
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], 1, 3)'), [2, 3]);
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], 0, 5)'), [1, 2, 3, 4, 5]);
  assert.deepEqual(value('p := array.slice([1, 2, 3], 0, 0)'), []);
  assert.deepEqual(value('p := array.slice([1, 2, 3], 2, 2)'), []);
  assert.deepEqual(value('p := array.slice(["a", "b", "c"], 1, 2)'), ['b']);
});

test('array.slice: negative indices clamp to 0, never count from the end', () => {
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], -4, -1)'), []);
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], -1, 2)'), [1, 2]);
  assert.deepEqual(value('p := array.slice([1, 2, 3], -100, 2)'), [1, 2]);
  assert.deepEqual(value('p := array.slice([1, 2, 3], -9223372036854775808, 2)'), [1, 2]);
});

test('array.slice: indices past the end clamp to the length; stop before start is empty', () => {
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], 3, 6)'), [4, 5]);
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], 4, 1)'), []);
  assert.deepEqual(value('p := array.slice([], 1000, 2000)'), []);
  assert.deepEqual(value('p := array.slice([1, 2, 3], 1000, 2000)'), []);
  assert.deepEqual(value('p := array.slice([1, 2, 3], 0, 9223372036854775807)'), [1, 2, 3]);
});

test('array.slice: integer-valued numbers — 1.0 and -0.0 are integers', () => {
  assert.deepEqual(value('p := array.slice([1, 2, 3, 4, 5], 1.0, 3.0)'), [2, 3]);
  assert.deepEqual(value('p := array.slice([1, 2, 3], -0, 2)'), [1, 2]);
  assert.deepEqual(value('p := array.slice([1, 2, 3], -0.0, 2)'), [1, 2]);
  assert.deepEqual(value('p := array.slice([1, 2, 3], input.x, 2)', { input: '{"x": 1.0}' }), [2]);
});

test('array.slice: composes — nested calls, indexing, count, concat', () => {
  assert.deepEqual(value('p := array.slice(array.concat([1, 2], [3, 4]), 1, 3)'), [2, 3]);
  assert.deepEqual(value('p := array.concat(array.slice([1, 2, 3], 0, 1), array.slice([1, 2, 3], 2, 3))'), [1, 3]);
  assert.equal(value('p := array.slice([1, 2, 3], 0, 2)[1]'), 2);
  assert.equal(value('p := count(array.slice([1, 2, 3, 4], 1, 3))'), 2);
  assert.deepEqual(value('p := x if { array.slice([1, 2, 3, 4, 5], 1, 3, x) }'), [2, 3]);
});

test('array.concat / array.slice: undefined operands leave the call undefined in both modes', () => {
  for (const strict of [false, true]) {
    assert.equal(run('p := array.concat(input.missing, [1])', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := array.concat([1], input.missing)', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := array.slice(input.missing, 0, 1)', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := array.slice([1], input.missing, 1)', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := array.slice([1], 0, input.missing)', { input: '{"x": 1}', strict }), '[]');
  }
});

test('array.concat: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := array.concat(input.x, [1])', 'eval_type_error', 'array.concat: operand 1 must be array but got string', { input: '{"x": "abc"}' });
  failure('p := array.concat(input.x, [1])', 'eval_type_error', 'array.concat: operand 1 must be array but got object', { input: '{"x": {"a": 1}}' });
  failure('p := array.concat([1], input.x)', 'eval_type_error', 'array.concat: operand 2 must be array but got string', { input: '{"x": "abc"}' });
  failure('p := array.concat([1], input.x)', 'eval_type_error', 'array.concat: operand 2 must be array but got number', { input: '{"x": 42}' });
  failure('p := array.concat([1], input.x)', 'eval_type_error', 'array.concat: operand 2 must be array but got null', { input: '{"x": null}' });
});

test('array.slice: bad operands and bad indices are OPA errors (strict) and undefined (non-strict)', () => {
  failure('p := array.slice(input.x, 0, 1)', 'eval_type_error', 'array.slice: operand 1 must be array but got object', { input: '{"x": {"a": 1}}' });
  failure('p := array.slice(input.x, 0, 1)', 'eval_type_error', 'array.slice: operand 1 must be array but got string', { input: '{"x": "abc"}' });
  failure('p := array.slice([1, 2], input.x, 2)', 'eval_type_error', 'array.slice: operand 2 must be number but got string', { input: '{"x": "a"}' });
  failure('p := array.slice([1, 2], 0, input.x)', 'eval_type_error', 'array.slice: operand 3 must be number but got boolean', { input: '{"x": true}' });
  failure('p := array.slice([1, 2], input.x, 2)', 'eval_type_error', 'array.slice: operand 2 must be integer number but got floating-point number', { input: '{"x": 1.5}' });
  failure('p := array.slice([1, 2], 0, input.x)', 'eval_type_error', 'array.slice: operand 3 must be integer number but got floating-point number', { input: '{"x": 2.5}' });
  failure('p := array.slice([1, 2], input.x, 2)', 'eval_type_error', 'array.slice: operand 2 must be integer number but got floating-point number', { input: '{"x": 1e0}' });
  failure('p := array.slice([1, 2], 0, input.x)', 'eval_type_error', 'array.slice: operand 3 must be integer number but got floating-point number', { input: '{"x": 9223372036854775808}' });
});
