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

test('sort: arrays of numbers — ascending, duplicates kept, negatives, fractions', () => {
  assert.deepEqual(value('p := sort([4, 3, 2, 1])'), [1, 2, 3, 4]);
  assert.deepEqual(value('p := sort([3, 2, 1, 4, 6, -7, 10])'), [-7, 1, 2, 3, 4, 6, 10]);
  assert.deepEqual(value('p := sort([1, 2, 1, 3, 4])'), [1, 1, 2, 3, 4]);
  assert.deepEqual(value('p := sort([1.5, 2, 0.5])'), [0.5, 1.5, 2]);
  assert.deepEqual(value('p := sort([42])'), [42]);
  assert.deepEqual(value('p := sort([3.5, 3, 3.25, -2.5, 3.50, 1e0, 0.5])'), [-2.5, 0.5, 1, 3, 3.25, 3.5, 3.5]);
});

test('sort: sets become sorted arrays, after dedup', () => {
  assert.deepEqual(value('p := sort({1, 2, 3, 4})'), [1, 2, 3, 4]);
  assert.deepEqual(value('p := sort({4, 3, 2, 1})'), [1, 2, 3, 4]);
  assert.deepEqual(value('p := sort({5, 5, 5})'), [5]);
  assert.deepEqual(value('p := sort({"b", "a", "c"})'), ['a', 'b', 'c']);
  assert.deepEqual(value('p := sort({[1, 2], [2, 1]})'), [[1, 2], [2, 1]]);
});

test('sort: empty array and empty set sort to the empty array, in both modes', () => {
  assert.deepEqual(value('p := sort([])'), []);
  assert.deepEqual(value('p := sort(set())'), []);
  assert.deepEqual(value('p := sort([])', { strict: true }), []);
  assert.deepEqual(value('p := sort(set())', { strict: true }), []);
  assert.equal(value('p := count(sort([]))'), 0);
});

test('sort: mixed types follow the total order null < boolean < number < string < array < object < set', () => {
  assert.deepEqual(value('p := sort([{}, [], "a", 1, true, null, false])'), [null, false, true, 1, 'a', [], {}]);
  assert.deepEqual(value('p := sort([{1}, {"a": 1}])'), [{ a: 1 }, [1]]);
  assert.deepEqual(value('p := sort([1, "a", null, true])'), [null, true, 1, 'a']);
  assert.deepEqual(value('p := sort([{1, 2}, [9], {"a": 1}])'), [[9], { a: 1 }, [1, 2]]);
});

test('sort: strings compare by code point, numbers exactly however large', () => {
  assert.deepEqual(value('p := sort(["b", "a", "å", "z"])'), ['a', 'b', 'z', 'å']);
  assert.deepEqual(value('p := sort(["😀", "a", "𝄞"])'), ['a', '𝄞', '😀']);
  assert.deepEqual(value('p := sort([100000000000000000000, 2, 10])'), [2, 10, 1e20]);
  assert.deepEqual(value('p := sort([0.30000000000000004, 0.1, 0.2])'), [0.1, 0.2, 0.30000000000000004]);
  assert.deepEqual(value('p := sort(["日本語", "日本", "日"])'), ['日', '日本', '日本語']);
});

test('sort: composite elements compare structurally', () => {
  assert.deepEqual(value('p := sort([[1, 2], [1, 3], [0, 9]])'), [[0, 9], [1, 2], [1, 3]]);
  assert.deepEqual(value('p := sort([{"a": 1}, {"b": 1}, {"a": 2}])'), [{ a: 1 }, { a: 2 }, { b: 1 }]);
  assert.deepEqual(value('p := sort([{1, 2}, {3}, {1}])'), [[1], [1, 2], [3]]);
  assert.deepEqual(value('p := sort([[], [1], []])'), [[], [], [1]]);
  assert.deepEqual(value('p := sort([[[1]], [[0, 5]]])'), [[[0, 5]], [[1]]]);
});

test('sort: the operand is not mutated and the result is a fresh array', () => {
  assert.deepEqual(value('q := [3, 1, 2]\np := [q, sort(q)]'), [[3, 1, 2], [1, 2, 3]]);
  assert.deepEqual(value('p := sort(sort([3, 1, 2]))'), [1, 2, 3]);
});

test('sort: dynamic values from input keep their own semantics', () => {
  assert.deepEqual(value('p := sort(input.x)', { input: '{"x": [3, 1, 2]}' }), [1, 2, 3]);
  assert.deepEqual(value('p := sort(input.x)', { input: '{"x": []}' }), []);
  assert.deepEqual(value('p := sort(input.x)', { input: '{"x": ["a", null, 5]}' }), [null, 5, 'a']);
  assert.equal(value('p := sort(input.x)', { input: '{"x": {"a": 1}}' }), undefined);
});

test('sort: output-argument form, as the public examples call it', () => {
  assert.deepEqual(value('p := x if { sort([4, 3, 2, 1], x) }'), [1, 2, 3, 4]);
  assert.deepEqual(value('p := x if { sort({1, 2, 3, 4}, x) }'), [1, 2, 3, 4]);
});

test('sort: composes — nested calls, indexing, count, arithmetic over elements', () => {
  assert.deepEqual(value('p := sort([sort([2, 1])[0], 0])'), [0, 1]);
  assert.equal(value('p := sort([3, 1, 2])[0]'), 1);
  assert.equal(value('p := count(sort([3, 1, 2, 2]))'), 4);
  assert.equal(value('p := sort([1, 2])[1] + sort([10, 20])[0]'), 12);
});

test('sort: an undefined operand leaves the call undefined in both modes', () => {
  assert.equal(run('p := sort(input.missing)', { input: '{"x": 1}' }), '[]');
  assert.equal(run('p := sort(input.missing)', { input: '{"x": 1}', strict: true }), '[]');
  assert.equal(run('p := sort(input.obj.missing)', { input: '{"obj": {"a": 1}}', strict: true }), '[]');
});

test('sort: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  const msg = (t) => `sort: operand 1 must be one of {set, array} but got ${t}`;
  failure('p := sort(input.x)', msg('string'), { input: '{"x": "abc"}' });
  failure('p := sort(input.x)', msg('number'), { input: '{"x": 42}' });
  failure('p := sort(input.x)', msg('boolean'), { input: '{"x": true}' });
  failure('p := sort(input.x)', msg('null'), { input: '{"x": null}' });
  failure('p := sort(input.x)', msg('object'), { input: '{"x": {"a": 1}}' });
});
