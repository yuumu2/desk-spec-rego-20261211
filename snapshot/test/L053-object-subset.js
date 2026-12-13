import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

const MSG = 'object.subset: both arguments object.subset must be of the same type or array and set';
function failure(source, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'eval_type_error', MSG]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}

test('object.subset: simple objects', () => {
  assert.equal(value('p := object.subset({"a": 5, "b": 7, "c": 15}, {"a": 5})'), true);
  assert.equal(value('p := object.subset({"a": 5}, {"a": 5, "b": 7})'), false);
  assert.equal(value('p := object.subset({"a": 5, "b": 7}, {"a": 5, "b": 10})'), false);
  assert.equal(value('p := object.subset({"a": 5}, {})'), true);
  assert.equal(value('p := object.subset({}, {})'), true);
  assert.equal(value('p := object.subset({}, {"a": 5})'), false);
  assert.equal(value('p := object.subset({1: "a", 2: "b"}, {2: "b"})'), true);
  assert.equal(value('p := object.subset({[1, 2]: 1}, {[1, 2]: 1})'), true);
});

test('object.subset: nested objects recurse', () => {
  assert.equal(value('p := object.subset({"a": {"b": 1, "c": 2}}, {"a": {"b": 1}})'), true);
  assert.equal(value('p := object.subset({"a": {"b": 1}}, {"a": {"b": 1, "c": 2}})'), false);
  assert.equal(value('p := object.subset({"a": {"b": 1}}, {"a": 1})'), false);
  assert.equal(value('p := object.subset({"a": 1}, {"a": {"b": 1}})'), false);
  assert.equal(value('p := object.subset({"a": 1.0}, {"a": 1})'), true);
  assert.equal(value('p := object.subset({"a": null}, {"a": null})'), true);
  assert.equal(value('p := object.subset({"a": 1}, {"a": "x"})'), false);
});

test('object.subset: sets by exact element membership, no nested matching', () => {
  assert.equal(value('p := object.subset({1, 2, 3}, {3, 2})'), true);
  assert.equal(value('p := object.subset({3, 2}, {1, 2, 3})'), false);
  assert.equal(value('p := object.subset({1, 2, 3, {"a", "b", "c"}}, {3, 2, {"a", "b", "c"}})'), true);
  assert.equal(value('p := object.subset({1, 2, 3, {"a", "b", "c"}}, {3, 2, {"a", "b"}})'), false);
  assert.equal(value('p := object.subset({"a": {1, 2, 3}}, {"a": {3, 1}})'), true);
  assert.equal(value('p := object.subset({"a": {1, 2, 3}}, {"a": {4}})'), false);
});

test('object.subset: arrays are contiguous runs of equal elements', () => {
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], [3, 4, 5])'), true);
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], [1, 2, 3])'), true);
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], [4, 5, 6])'), true);
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5, 6])'), true);
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], [5, 3])'), false);
  assert.equal(value('p := object.subset([1, 2, 3, 4], [2, 4])'), false);
  assert.equal(value('p := object.subset([1, 2, 3, 4], [3, 2])'), false);
  assert.equal(value('p := object.subset([1, 1, 2], [1, 1])'), true);
  assert.equal(value('p := object.subset([1, 1, 2], [1, 2, 1])'), false);
  assert.equal(value('p := object.subset([1, 2], [])'), true);
  assert.equal(value('p := object.subset([], [])'), true);
  assert.equal(value('p := object.subset([], [1])'), false);
});

test('object.subset: array elements compare by equality, not subset recursion', () => {
  assert.equal(value('p := object.subset([{"a": 1, "b": 2}], [{"a": 1}])'), false);
  assert.equal(value('p := object.subset([[1, 2], [3, 4]], [[1, 2]])'), true);
  assert.equal(value('p := object.subset([[1, 2], [3, 4]], [[2]])'), false);
  assert.equal(value('p := object.subset([{1, 2, 3}], [{1, 2}])'), false);
  assert.equal(value('p := object.subset({"a": [1, 2, 3]}, {"a": [2]})'), true);
  assert.equal(value('p := object.subset({"a": [[1, 2], [3]]}, {"a": [[2]]})'), false);
});

test('object.subset: array super with set sub is the one cross-type pair', () => {
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], {4, 3, 2})'), true);
  assert.equal(value('p := object.subset([1, 2, 3, 4, 5, 6], {9, 8, 7})'), false);
  assert.equal(value('p := object.subset([1, 2, 3], {2})'), true);
  assert.equal(value('p := object.subset([[1, 2], [3, 4]], {[3, 4]})'), true);
});

test('object.subset: nested mismatched kinds are simply unequal', () => {
  assert.equal(value('p := object.subset({"a": {1, 2}}, {"a": [1, 2]})'), false);
  assert.equal(value('p := object.subset({"a": [1, 2]}, {"a": {1, 2}})'), false);
  assert.equal(value('p := object.subset({"a": {"b": [1, 2, 3]}}, {"a": {"b": [2, 3]}})'), true);
  assert.equal(value('p := object.subset({"a": {"b": [1, 2, 3]}}, {"a": {"b": [3, 2]}})'), false);
});

test('object.subset: dynamic operands and output-argument form', () => {
  assert.equal(value('p := object.subset(input.x, input.y)', { input: '{"x": {"a": 1, "b": 2}, "y": {"a": 1}}' }), true);
  assert.equal(value('p := object.subset(input.x, input.y)', { input: '{"x": [1, 2, 3], "y": [2, 3]}' }), true);
  assert.equal(value('p := x if { object.subset({"a": 1}, {"a": 1}, x) }'), true);
});

test('object.subset: undefined operands leave the call undefined in both modes', () => {
  for (const strict of [false, true]) {
    assert.equal(run('p := object.subset(input.missing, {"a": 1})', { input: '{"x": 1}', strict }), '[]');
    assert.equal(run('p := object.subset({"a": 1}, input.missing)', { input: '{"x": 1}', strict }), '[]');
  }
});

test('object.subset: bad top-level pairs are OPA type error (strict) and undefined (non-strict)', () => {
  failure('p := object.subset(input.x, input.y)', { input: '{"x": 1, "y": 1}' });
  failure('p := object.subset(input.x, input.y)', { input: '{"x": "a", "y": "a"}' });
  failure('p := object.subset(input.x, input.y)', { input: '{"x": null, "y": null}' });
  failure('p := object.subset(input.x, input.y)', { input: '{"x": true, "y": false}' });
  failure('p := object.subset(input.x, input.y)', { input: '{"x": {"a": 1}, "y": 1}' });
  failure('p := object.subset(input.x, input.y)', { input: '{"x": [1, 2], "y": {"a": 1}}' });
  failure('p := object.subset(input.x, input.y)', { input: '{"x": {"a": 1}, "y": [1]}' });
});

test('object.subset: set super with array sub is NOT the accepted cross-type pair', () => {
  // sets cannot travel through JSON input, so the pair is built by rules in the module;
  // in non-strict mode the error leaves the call undefined, so the negated form holds
  assert.equal(value('a := {1, 2, 3}\nb := [1, 2]\np := object.subset(a, b)'), undefined);
  // the public examples' shape: the failed assignment is undefined, and `not` of it holds
  assert.equal(value('a := {1, 2, 3}\nb := [1, 2]\nc := object.subset(a, b)\np if { not c }'), true);
});
