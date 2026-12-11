// L026-array-compr: Array comprehensions through the public API.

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
  assert.deepEqual(value('[x | x := 1]'), [1]);
});

test('collects input and transforms data in array order, including duplicates', () => {
  assert.deepEqual(value('[v | v := input[_]]', { input: '[3,1,3]' }), [3, 1, 3]);
  assert.deepEqual(value('[[v, v] | v = data.xs[_]]', { data: '{"xs":[2,1]}' }), [[2, 2], [1, 1]]);
});

test('iterates a set and an object', () => {
  assert.deepEqual(value('[v | s := {3, 1, 2}; v = s[_]]'), [1, 2, 3]);
  assert.deepEqual(value('[[k, v] | v = input[k]]', { input: '{"b":2,"a":1}' }), [['a', 1], ['b', 2]]);
});

test('filters solutions with a second body literal', () => {
  const input = '[{"keep":true,"v":3},{"keep":false,"v":1},{"keep":true,"v":2}]';
  assert.deepEqual(value('[item.v | item := input[_]; item.keep]', { input }), [3, 2]);
});

test('skips undefined term results', () => {
  const input = '[{"v":1},{},{"v":null}]';
  assert.deepEqual(value('[item.v | item := input[_]]', { input }), [1, null]);
});

test('evaluates a nested comprehension with the surrounding binding', () => {
  assert.deepEqual(value('[[v | v := row[_]] | row := input[_]]', { input: '[[1,2],[],[3]]' }), [[1, 2], [], [3]]);
});

test('evaluates a comprehension in a rule', () => {
  const modules = ['package example\n\nvalues := [v | v := input[_]]'];
  assert.deepEqual(value('data.example.values', { modules, input: '[4,2]' }), [4, 2]);
});

test('keeps comprehension bindings local when the outer query reuses a name', () => {
  const rows = run('xs := [x | x := 2; y := x]; x := 1; x');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].bindings, { x: 1, xs: [2] });
  assert.equal(rows[0].expressions[2].value, 1);
});

test('returns a defined empty array when the body never holds', () => {
  assert.deepEqual(value('[1 | false]'), []);
});

test('rejects an empty body', () => {
  assert.throws(() => rego({ query: '[x | ]' }), { name: 'RegoError', code: 'rego_parse_error' });
});
