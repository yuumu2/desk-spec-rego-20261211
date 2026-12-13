// L027-set-compr: Set comprehensions through the public API.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, options) => JSON.parse(rego({ query, ...options }));
const value = (query, options) => {
  const rows = run(query, options);
  assert.equal(rows.length, 1);
  return rows[0].expressions[0].value;
};

test('collects a single assignment', () => {
  assert.deepEqual(value('{x | x := 1}'), [1]);
});

test('collects input values deduplicated, in set order', () => {
  assert.deepEqual(value('{v | v := input[_]}', { input: '[3,1,3,2,1]' }), [1, 2, 3]);
  assert.deepEqual(value('{v | v := input[_]}', { input: '["b","a","b"]' }), ['a', 'b']);
});

test('deduplicates composite elements by value', () => {
  assert.deepEqual(value('{[v, v] | v := input[_]}', { input: '[2,1,2]' }), [[1, 1], [2, 2]]);
  assert.deepEqual(value('{o | o := input[_]}', { input: '[{"a":1},{"a":1},{"b":2}]' }), [{ a: 1 }, { b: 2 }]);
});

test('deduplicates set elements produced by a nested comprehension', () => {
  assert.deepEqual(value('{{y | y := x[_]} | x := input[_]}', { input: '[[1,2],[2,1],[3]]' }), [[1, 2], [3]]);
});

test('filters solutions with a second body literal', () => {
  const input = '[{"keep":true,"v":3},{"keep":false,"v":1},{"keep":true,"v":3}]';
  assert.deepEqual(value('{item.v | item := input[_]; item.keep}', { input }), [3]);
});

test('skips undefined term results', () => {
  const input = '[{"v":1},{},{"v":null}]';
  assert.deepEqual(value('{item.v | item := input[_]}', { input }), [null, 1]);
});

test('evaluates a nested comprehension with the surrounding binding', () => {
  assert.deepEqual(value('{y | xs := {1, 2}; y := xs[_]}'), [1, 2]);
  assert.deepEqual(value('{[x, y] | x := input[_]; y := x}', { input: '[2,1,2]' }), [[1, 1], [2, 2]]);
});

test('evaluates a comprehension in a rule and as a set element', () => {
  const modules = ['package example\n\nvalues := {v | v := input[_]}'];
  assert.deepEqual(value('data.example.values', { modules, input: '[4,2,4]' }), [2, 4]);
  assert.deepEqual(value('{{v | v := input[_]}}', { input: '[2,1]' }), [[1, 2]]);
});

test('keeps comprehension bindings local when the outer query reuses a name', () => {
  const rows = run('xs := {x | x := 2; y := x}; x := 1; x');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].bindings, { x: 1, xs: [2] });
  assert.equal(rows[0].expressions[2].value, 1);
});

test('returns a defined empty set when the body never holds', () => {
  assert.deepEqual(value('{1 | false}'), []);
});

test('rejects an empty body', () => {
  assert.throws(() => rego({ query: '{x | }' }), { name: 'RegoError', code: 'rego_parse_error' });
});
