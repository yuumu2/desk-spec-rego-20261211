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

test('and (&): intersection of two sets', () => {
  assert.deepEqual(value('p := {1, 2, 3} & {2, 3, 4}'), [2, 3]);
  assert.deepEqual(value('p := {1, 2} & {3, 4}'), []);
  assert.deepEqual(value('p := {"a", "b"} & {"b", "c"}'), ['b']);
  assert.deepEqual(value('p := {1, {2, 3}} & {{2, 3}, 4}'), [[2, 3]]);
});

test('and (&): empty sets', () => {
  assert.deepEqual(value('p := set() & {1, 2}'), []);
  assert.deepEqual(value('p := {1, 2} & set()'), []);
  assert.deepEqual(value('p := set() & set()'), []);
});

test('or (|): union of two sets', () => {
  assert.deepEqual(value('p := {1, 2} | {2, 3}'), [1, 2, 3]);
  assert.deepEqual(value('p := {"a"} | {"b", "a"}'), ['a', 'b']);
  assert.deepEqual(value('p := set() | {1}'), [1]);
  assert.deepEqual(value('p := {1} | set()'), [1]);
  assert.deepEqual(value('p := set() | set()'), []);
});

test('intersection: zero, one and many sets', () => {
  assert.deepEqual(value('p := intersection(set())'), []);
  assert.deepEqual(value('p := intersection({{1, 2, 3}})'), [1, 2, 3]);
  assert.deepEqual(value('p := intersection({{1, 2, 3}, {2, 3, 4}})'), [2, 3]);
  assert.deepEqual(value('p := intersection({{1, 2, 3}, {2, 3, 4}, {3, 4, 5}})'), [3]);
  assert.deepEqual(value('p := intersection({{1, 2}, set(), {1}})'), []);
  assert.deepEqual(value('p := intersection({set(), {1, 2}})'), []);
});

test('union: zero, one and many sets', () => {
  assert.deepEqual(value('p := union(set())'), []);
  assert.deepEqual(value('p := union({{1, 2}})'), [1, 2]);
  assert.deepEqual(value('p := union({{1, 2}, {2, 3}})'), [1, 2, 3]);
  assert.deepEqual(value('p := union({{1}, {2}, {3}, set()})'), [1, 2, 3]);
  assert.deepEqual(value('p := union({set(), {1, 2}})'), [1, 2]);
});

test('output-argument form, as the public examples call them', () => {
  assert.deepEqual(value('p := x if { intersection({{1, 2}, {2}}, x) }'), [2]);
  assert.deepEqual(value('p := x if { union({{1}, {2}}, x) }'), [1, 2]);
});

test('and/or: non-set operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := input.x & {1}', 'and: operand 1 must be set but got string', { input: '{"x": "hi"}' });
  failure('p := {1} & input.x', 'and: operand 2 must be set but got string', { input: '{"x": "hi"}' });
  failure('p := input.x | {1}', 'or: operand 1 must be set but got number', { input: '{"x": 1}' });
  failure('p := {1} | input.x', 'or: operand 2 must be set but got array', { input: '{"x": [1]}' });
  failure('p := {1} & input.x', 'and: operand 2 must be set but got object', { input: '{"x": {"a": 1}}' });
});

test('intersection/union: non-set operand and non-set elements', () => {
  failure('p := intersection(input.x)', 'intersection: operand 1 must be set but got number', { input: '{"x": 1}' });
  failure('p := union(input.x)', 'union: operand 1 must be set but got string', { input: '{"x": "hi"}' });
  failure('p := intersection({input.x})', 'intersection: operand 1 must be set but got string', { input: '{"x": "hi"}' });
  failure('p := union({input.x, {1}})', 'union: operand 1 must be set but got number', { input: '{"x": 1}' });
  failure('p := intersection(input.x)', 'intersection: operand 1 must be set but got array', { input: '{"x": []}' });
});
