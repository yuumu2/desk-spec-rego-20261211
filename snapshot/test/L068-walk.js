import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, data, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, data, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
// The pairs of walk(input) as a set of [path, value] rows (result sets print sorted).
const pairs = (opts) => value('p contains x if { walk(input, x) }', opts);

test('scalar: only its own pair, path []', () => {
  assert.deepEqual(pairs({ input: '42' }), [[[], 42]]);
  assert.deepEqual(pairs({ input: '"hi"' }), [[[], 'hi']]);
  assert.deepEqual(pairs({ input: 'null' }), [[[], null]]);
  assert.deepEqual(pairs({ input: 'true' }), [[[], true]]);
});

test('array: pre-order, index segments', () => {
  assert.deepEqual(pairs({ input: '[1,2,3,4]' }), [
    [[], [1, 2, 3, 4]],
    [[0], 1],
    [[1], 2],
    [[2], 3],
    [[3], 4],
  ]);
  assert.deepEqual(pairs({ input: '[[1,[2]],3]' }), [
    [[], [[1, [2]], 3]],
    [[0], [1, [2]]],
    [[0, 0], 1],
    [[0, 1], [2]],
    [[0, 1, 0], 2],
    [[1], 3],
  ]);
});

test('object: pre-order, key segments in key order', () => {
  assert.deepEqual(pairs({ input: '{"v1":"hello","v2":"goodbye"}' }), [
    [[], { v1: 'hello', v2: 'goodbye' }],
    [['v1'], 'hello'],
    [['v2'], 'goodbye'],
  ]);
  assert.deepEqual(pairs({ input: '{"a":[{"b":2}]}' }), [
    [[], { a: [{ b: 2 }] }],
    [['a'], [{ b: 2 }]],
    [['a', 0], { b: 2 }],
    [['a', 0, 'b'], 2],
  ]);
});

test('set: the path segment of an element is the element itself', () => {
  assert.deepEqual(value('p contains x if { walk({{1, 2, 3}}, x) }'), [
    [[], [[1, 2, 3]]],
    [[[1, 2, 3]], [1, 2, 3]],
    [[[1, 2, 3], 1], 1],
    [[[1, 2, 3], 2], 2],
    [[[1, 2, 3], 3], 3],
  ]);
});

test('empty composites yield only the root pair', () => {
  assert.deepEqual(pairs({ input: '[]' }), [[[], []]]);
  assert.deepEqual(pairs({ input: '{}' }), [[[], {}]]);
  assert.deepEqual(value('p contains x if { walk(set(), x) }'), [[[], []]]);
});

test('output-argument form and value-only form', () => {
  assert.deepEqual(value('p := x if { walk(input, x) }', { input: '1' }), [[], 1]);
  assert.deepEqual(
    value('p contains v if { walk(input, [_, v]) }', { input: '{"a":1,"b":[2]}' }),
    [1, 2, [2], { a: 1, b: [2] }],
  );
});

test('partially ground path selects only the pairs under it', () => {
  const source = `q := {"a": [{"b": {"foo": 1, "bar": 2}}, {"b": {"baz": 3, "qux": 4}}]}
p contains [k1, k2, x] if { walk(q, [["a", k1, "b", k2], x]) }`;
  assert.deepEqual(value(source), [
    [0, 'bar', 2],
    [0, 'foo', 1],
    [1, 'baz', 3],
    [1, 'qux', 4],
  ]);
});

test('a bound path is not overwritten by later pairs (issue-7656 shape)', () => {
  const source = `p contains [path, value] if { walk(input, [path, value]); path == ["a", 0] }`;
  assert.deepEqual(pairs({ input: '{"a":[1,2]}' }).length, 4);
  assert.deepEqual(value(source, { input: '{"a":[1,2]}' }), [[['a', 0], 1]]);
});

test('walk over data and over a rule value', () => {
  assert.deepEqual(
    value('p contains x if { walk(data.a, x) }', { data: '{"a":[1,2]}', query: 'data.test.p' }),
    [[[], [1, 2]], [[0], 1], [[1], 2]],
  );
});

test('strict mode: walk of any value is defined, no builtin error', () => {
  for (const input of ['42', '"s"', 'true', 'null', '[1]', '{"a":1}']) {
    const rows = JSON.parse(run('p contains x if { walk(input, x) }', { input, strict: true }));
    assert.ok(rows.length === 1 && rows[0].expressions[0].value.length >= 1);
  }
});
