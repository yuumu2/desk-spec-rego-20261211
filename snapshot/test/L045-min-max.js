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

test('max/min: arrays of numbers — order, duplicates, negatives, fractions', () => {
  assert.equal(value('p := max([1, 2, 3, 4])'), 4);
  assert.equal(value('p := min([1, 2, 3, 4])'), 1);
  assert.equal(value('p := max([3, 2, 1, 4, 6, -7, 10])'), 10);
  assert.equal(value('p := min([3, 2, 1, 4, 6, -7, 10])'), -7);
  assert.equal(value('p := max([1, 2, 1, 3, 4])'), 4);
  assert.equal(value('p := min([1, 2, 1, 3, 4])'), 1);
  assert.equal(value('p := max([1.5, 2, 0.5])'), 2);
  assert.equal(value('p := min([-0.5, 0, 0.5])'), -0.5);
  assert.equal(value('p := max([42])'), 42);
  assert.equal(value('p := min([42])'), 42);
});

test('max/min: sets — after dedup, single element', () => {
  assert.equal(value('p := max({1, 2, 3, 4})'), 4);
  assert.equal(value('p := min({1, 2, 3, 4})'), 1);
  assert.equal(value('p := max({5, 5, 5})'), 5);
  assert.equal(value('p := min({"b", "a", "c"})'), 'a');
  assert.equal(value('p := max({"b", "a", "c"})'), 'c');
});

test('max/min: empty array and empty set are undefined, not errors, in both modes', () => {
  assert.equal(run('p := max([])'), '[]');
  assert.equal(run('p := max(set())'), '[]');
  assert.equal(run('p := min([])'), '[]');
  assert.equal(run('p := min(set())'), '[]');
  assert.equal(run('p := max([])', { strict: true }), '[]');
  assert.equal(run('p := min(set())', { strict: true }), '[]');
  assert.equal(run('p := [max([])]'), '[]');
  assert.equal(run('p := {"a": min([])}'), '[]');
  assert.equal(run('p := count([max([])])'), '[]');
});

test('max/min: mixed types follow the total order null < boolean < number < string < array < object < set', () => {
  assert.equal(value('p := max([1, "a", null, true])'), 'a');
  assert.equal(value('p := min([1, "a", null, true])'), null);
  assert.equal(value('p := max([null, false, true])'), true);
  assert.equal(value('p := min([null, false, true])'), null);
  assert.equal(value('p := max([2, 10, "a"])'), 'a');
  assert.equal(value('p := min([2, 10, "a"])'), 2);
  assert.deepEqual(value('p := max([[1], {"a": 1}])'), { a: 1 });
  assert.deepEqual(value('p := min([[1], {"a": 1}])'), [1]);
  assert.deepEqual(value('p := max([{1, 2}, [9]])'), [1, 2]);
  assert.deepEqual(value('p := min([{1, 2}, [9]])'), [9]);
});

test('max/min: strings compare by code point, numbers exactly however large', () => {
  assert.equal(value('p := max(["b", "a", "å", "z"])'), 'å');
  assert.equal(value('p := min(["😀", "a", "𝄞"])'), 'a');
  assert.equal(value('p := max([100000000000000000000, 2])'), 1e20);
  assert.equal(value('p := min([100000000000000000000, 2])'), 2);
  assert.equal(value('p := max([0.1, 0.30000000000000004])'), 0.30000000000000004);
});

test('max/min: composite elements compare structurally', () => {
  assert.deepEqual(value('p := max([[1, 2], [1, 3], [0, 9]])'), [1, 3]);
  assert.deepEqual(value('p := min([[1, 2], [1, 3], [0, 9]])'), [0, 9]);
  assert.deepEqual(value('p := max([{"a": 1}, {"b": 1}, {"a": 2}])'), { b: 1 });
  assert.deepEqual(value('p := min([{"a": 1}, {"b": 1}, {"a": 2}])'), { a: 1 });
  assert.deepEqual(value('p := max([{1, 2}, {3}, {1}])'), [3]);
  assert.deepEqual(value('p := min([{1, 2}, {3}, {1}])'), [1]);
  assert.deepEqual(value('p := max({[1, 2], [2, 1]})'), [2, 1]);
});

test('max/min: dynamic values from input keep their own semantics', () => {
  assert.equal(value('p := max(input.x)', { input: '{"x": [3, 1, 2]}' }), 3);
  assert.equal(value('p := min(input.x)', { input: '{"x": [3, 1, 2]}' }), 1);
  assert.equal(value('p := max(input.x)', { input: '{"x": []}' }), undefined);
  assert.equal(value('p := max(input.x)', { input: '{"x": ["a", null, 5]}' }), 'a');
  assert.equal(value('p := min(input.x)', { input: '{"x": {"a": 1}}' }), undefined);
});

test('max/min: output-argument form, as the public examples call them', () => {
  assert.equal(value('p := x if { max([1, 2, 3, 4], x) }'), 4);
  assert.equal(value('p := x if { min({1, 2, 3, 4}, x) }'), 1);
  assert.equal(value('p := x if { max({1, 2, 3, 4}, x) }'), 4);
  assert.equal(value('p := x if { min([1, 2, 1, 3, 4], x) }'), 1);
});

test('max/min: composes — nested calls, arithmetic, rule values', () => {
  assert.equal(value('p := max([min([5, 9]), 3])'), 5);
  assert.equal(value('p := min([max([5, 9]), 3])'), 3);
  assert.equal(value('p := max([1, 2]) + min([10, 20])'), 12);
  assert.equal(value('q := [10, 20, 30]\np := max(q) - min(q)'), 20);
  assert.equal(value('p := max([max([1, 2]), max([3, 4])])'), 4);
});

test('max/min: an undefined operand leaves the call undefined in both modes', () => {
  assert.equal(run('p := max(input.missing)', { input: '{"x": 1}' }), '[]');
  assert.equal(run('p := max(input.missing)', { input: '{"x": 1}', strict: true }), '[]');
  assert.equal(run('p := min(input.obj.missing)', { input: '{"obj": {"a": 1}}', strict: true }), '[]');
});

test('max/min: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  const msg = (name, t) => `${name}: operand 1 must be one of {set, array} but got ${t}`;
  failure('p := max(input.x)', msg('max', 'string'), { input: '{"x": "abc"}' });
  failure('p := max(input.x)', msg('max', 'number'), { input: '{"x": 42}' });
  failure('p := max(input.x)', msg('max', 'boolean'), { input: '{"x": true}' });
  failure('p := max(input.x)', msg('max', 'null'), { input: '{"x": null}' });
  failure('p := max(input.x)', msg('max', 'object'), { input: '{"x": {"a": 1}}' });
  failure('p := min(input.x)', msg('min', 'string'), { input: '{"x": "abc"}' });
  failure('p := min(input.x)', msg('min', 'number'), { input: '{"x": 1.5}' });
  failure('p := min(input.x)', msg('min', 'object'), { input: '{"x": {}}' });
});

test('max/min: the result is a plain value usable as an index and a bound', () => {
  assert.equal(value('p := [10, 20, 30][max([0, 2])]'), 30);
  assert.equal(value('p if { min({5, 6}) == 5 }'), true);
  assert.equal(value('p := max(["a", "b"])'), 'b');
});
