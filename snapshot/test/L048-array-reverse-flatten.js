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

test('array.reverse: reverses the elements, in order', () => {
  assert.deepEqual(value('p := array.reverse([1, 2, 3])'), [3, 2, 1]);
  assert.deepEqual(value('p := array.reverse(["a", "b"])'), ['b', 'a']);
  assert.deepEqual(value('p := array.reverse([1])'), [1]);
  assert.deepEqual(value('p := array.reverse([[1], {"a": 1}, {1, 2}, null, true])'), [true, null, [1, 2], { a: 1 }, [1]]);
});

test('array.reverse: empty and single-element arrays', () => {
  assert.deepEqual(value('p := array.reverse([])'), []);
  assert.deepEqual(value('p := array.reverse([])', { strict: true }), []);
  assert.deepEqual(value('p := array.reverse([42])'), [42]);
});

test('array.reverse: operand is not mutated and the result is fresh', () => {
  assert.deepEqual(value('q := [1, 2, 3]\np := [q, array.reverse(q), q]'), [[1, 2, 3], [3, 2, 1], [1, 2, 3]]);
  assert.deepEqual(value('p := array.reverse(array.reverse([1, 2, 3]))'), [1, 2, 3]);
});

test('array.reverse: dynamic values from input, output-argument form', () => {
  assert.deepEqual(value('p := array.reverse(input.x)', { input: '{"x": [1, 2, 3]}' }), [3, 2, 1]);
  assert.deepEqual(value('p := x if { array.reverse([1, 2, 3], x) }'), [3, 2, 1]);
  assert.equal(value('p := array.reverse([1, 2, 3])[0]'), 3);
});

test('array.flatten: splices one level of nested arrays', () => {
  assert.deepEqual(value('p := array.flatten([[1, 2], [3, 4], [5]])'), [1, 2, 3, 4, 5]);
  assert.deepEqual(value('p := array.flatten([1, 2, [3]])'), [1, 2, 3]);
  assert.deepEqual(value('p := array.flatten([[1, 2], "string", [3, {"a": "b"}], 4.5, [6, [7, 8]]])'), [1, 2, 'string', 3, { a: 'b' }, 4.5, 6, [7, 8]]);
});

test('array.flatten: depth is exactly 1 — deeper nesting is kept', () => {
  assert.deepEqual(value('p := array.flatten([[[1], [2, 3, []]], [[4, 5]]])'), [[1], [2, 3, []], [4, 5]]);
  assert.deepEqual(value('p := array.flatten([[[1]]])'), [[1]]);
  assert.deepEqual(value('p := array.flatten([1, [2, [3, [4]]]])'), [1, 2, [3, [4]]]);
  assert.deepEqual(value('p := array.flatten([[], [[]], 1])'), [[], 1]);
});

test('array.flatten: empty arrays', () => {
  assert.deepEqual(value('p := array.flatten([])'), []);
  assert.deepEqual(value('p := array.flatten([])', { strict: true }), []);
  assert.deepEqual(value('p := array.flatten([[], []])'), []);
  assert.deepEqual(value('p := array.flatten([[], [1], []])'), [1]);
});

test('array.flatten: sets and objects inside are kept as elements, never spliced', () => {
  assert.deepEqual(value('p := array.flatten([{1, 2}, [3]])'), [[1, 2], 3]);
  assert.deepEqual(value('p := array.flatten([{"a": [1, 2]}, [{"b": 1}]])'), [{ a: [1, 2] }, { b: 1 }]);
  assert.deepEqual(value('p := array.flatten([[null, true], [false]])'), [null, true, false]);
});

test('array.flatten: operand is not mutated; composes with reverse and count', () => {
  assert.deepEqual(value('q := [[1], [2]]\np := [q, array.flatten(q), q]'), [[[1], [2]], [1, 2], [[1], [2]]]);
  assert.deepEqual(value('p := array.reverse(array.flatten([[1, 2], [3]]))'), [3, 2, 1]);
  assert.deepEqual(value('p := array.flatten(array.reverse([[1], [2, 3]]))'), [2, 3, 1]);
  assert.equal(value('p := count(array.flatten([[1, 2], [], [3]]))'), 3);
  assert.deepEqual(value('p := x if { array.flatten([[1], [2]], x) }'), [1, 2]);
});

test('array.reverse / array.flatten: undefined operands leave the call undefined in both modes', () => {
  for (const strict of [false, true]) {
    assert.equal(run('p := array.reverse(input.missing)', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := array.flatten(input.missing)', { input: '{"x": 1}', strict }), '[]');
  }
});

test('array.reverse: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := array.reverse(input.x)', 'eval_type_error', 'array.reverse: operand 1 must be array but got string', { input: '{"x": "abc"}' });
  failure('p := array.reverse(input.x)', 'eval_type_error', 'array.reverse: operand 1 must be array but got number', { input: '{"x": 42}' });
  failure('p := array.reverse(input.x)', 'eval_type_error', 'array.reverse: operand 1 must be array but got boolean', { input: '{"x": true}' });
  failure('p := array.reverse(input.x)', 'eval_type_error', 'array.reverse: operand 1 must be array but got null', { input: '{"x": null}' });
  failure('p := array.reverse(input.x)', 'eval_type_error', 'array.reverse: operand 1 must be array but got object', { input: '{"x": {"bar": "baz"}}' });
});

test('array.flatten: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := array.flatten(input.x)', 'eval_type_error', 'array.flatten: operand 1 must be array but got string', { input: '{"x": "abc"}' });
  failure('p := array.flatten(input.x)', 'eval_type_error', 'array.flatten: operand 1 must be array but got number', { input: '{"x": 42}' });
  failure('p := array.flatten(input.x)', 'eval_type_error', 'array.flatten: operand 1 must be array but got boolean', { input: '{"x": false}' });
  failure('p := array.flatten(input.x)', 'eval_type_error', 'array.flatten: operand 1 must be array but got null', { input: '{"x": null}' });
  failure('p := array.flatten(input.x)', 'eval_type_error', 'array.flatten: operand 1 must be array but got object', { input: '{"x": {"a": 1}}' });
});
