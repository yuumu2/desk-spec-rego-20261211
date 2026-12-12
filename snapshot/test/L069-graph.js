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

test('graph.reachable: empty graph and missing start vertices reach nothing', () => {
  assert.deepEqual(value('p := graph.reachable({}, {"a"})'), []);
  assert.deepEqual(value('p := graph.reachable({"a": {"b"}}, {"x"})'), []);
  assert.deepEqual(value('p := graph.reachable({"a": {"b"}, "b": set()}, set())'), []);
});

test('graph.reachable: cycles, self-loops and components', () => {
  assert.deepEqual(value('p := graph.reachable({"a": {"b"}, "b": {"c"}, "c": {"a"}}, {"a"})'), ['a', 'b', 'c']);
  assert.deepEqual(value('p := graph.reachable({"a": {"a"}}, {"a"})'), ['a']);
  assert.deepEqual(
    value(
      'p := graph.reachable({"a": {"b", "c"}, "b": {"d"}, "c": {"d"}, "d": set(), "e": {"f"}, "f": {"e"}, "x": {"x"}}, {"b", "e"})',
    ),
    ['b', 'd', 'e', 'f'],
  );
});

test('graph.reachable: only keys are vertices; non-collection edge values are no edges', () => {
  // "b" is not a key, so the edge a -> b goes nowhere.
  assert.deepEqual(value('p := graph.reachable({"a": {"b"}}, {"a"})'), ['a']);
  assert.deepEqual(value('p := x if { graph.reachable(input.graph, input.initial, x) }', {
    input: '{"graph": {"a": null}, "initial": ["a"]}',
  }), ['a']);
  assert.deepEqual(value('p := x if { graph.reachable(input.graph, input.initial, x) }', {
    input: '{"graph": {"a": 5}, "initial": ["a"]}',
  }), ['a']);
});

test('graph.reachable: array-form initial vertices and array-form edges', () => {
  assert.deepEqual(value('p := graph.reachable({"a": ["b"], "b": ["c"], "c": ["a"]}, ["a"])'), ['a', 'b', 'c']);
  assert.deepEqual(value('p := graph.reachable({1: {2}, 2: set()}, {1})'), [1, 2]);
});

test('graph.reachable_paths: empty graph, sinks and chains', () => {
  assert.deepEqual(value('p := graph.reachable_paths({}, {"a"})'), []);
  assert.deepEqual(value('p := graph.reachable_paths({"a": set()}, {"a"})'), [['a']]);
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}, "b": {"c"}, "c": set()}, {"a"})'), [['a', 'b', 'c']]);
  // "b" is not a key: the path stops at "a".
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}}, {"a"})'), [['a']]);
});

test('graph.reachable_paths: branching and the shared-ancestor example', () => {
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b", "c"}, "b": set(), "c": set()}, {"a"})'), [
    ['a', 'b'],
    ['a', 'c'],
  ]);
  assert.deepEqual(
    value('p := x if { graph.reachable_paths(input.graph, input.initial, x) }', {
      input: '{"graph": {"1": [], "2": ["1"], "3": ["2"], "4": ["3", "2"], "5": ["4"]}, "initial": ["5"]}',
    }),
    [
      ['5', '4', '2', '1'],
      ['5', '4', '3', '2', '1'],
    ],
  );
  // Diamond: a vertex whose neighbours were all taken emits no prefix path.
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b", "c"}, "b": {"d"}, "c": {"d"}, "d": set()}, {"a"})'), [
    ['a', 'b', 'd'],
    ['a', 'c', 'd'],
  ]);
});

test('graph.reachable_paths: cycles emit the path that runs into the cycle', () => {
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}, "b": {"a"}}, {"a"})'), [['a', 'b']]);
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}, "b": {"c"}, "c": {"a"}}, {"a"})'), [['a', 'b', 'c']]);
  // The edge back to "a" cannot be taken, so ["a", "b"] is a path too.
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}, "b": {"a", "c"}, "c": set()}, {"a"})'), [
    ['a', 'b'],
    ['a', 'b', 'c'],
  ]);
});

test('graph.reachable_paths: self-loops — the initial vertex once, later vertices never', () => {
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"a"}}, {"a"})'), [['a', 'a']]);
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"a", "b"}, "b": set()}, {"a"})'), [
    ['a', 'a'],
    ['a', 'a', 'b'],
    ['a', 'b'],
  ]);
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}, "b": {"b"}}, {"a"})'), [['a', 'b']]);
  assert.deepEqual(value('p := graph.reachable_paths({"x": {"a"}, "a": {"a"}}, {"x"})'), [['x', 'a']]);
});

test('graph.reachable_paths: a non-key neighbour counts as an untakeable edge', () => {
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b", "x"}, "b": set()}, {"a"})'), [['a'], ['a', 'b']]);
  assert.deepEqual(value('p := x if { graph.reachable_paths(input.graph, input.initial, x) }', {
    input: '{"graph": {"a": null}, "initial": ["a"]}',
  }), [['a']]);
});

test('graph.reachable_paths: each initial vertex walks independently', () => {
  assert.deepEqual(value('p := graph.reachable_paths({"a": {"b"}, "b": set()}, {"a", "b"})'), [['a', 'b'], ['b']]);
});

test('bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := x if { graph.reachable(input.graph, input.initial, x) }',
    'graph.reachable: operand 1 must be object but got number', { input: '{"graph": 1, "initial": [1]}' });
  failure('p := x if { graph.reachable(input.graph, input.initial, x) }',
    'graph.reachable: operand 1 must be object but got array', { input: '{"graph": [1], "initial": ["a"]}' });
  failure('p := x if { graph.reachable(input.graph, input.initial, x) }',
    'graph.reachable: operand 2 must be {array, set} but got string', { input: '{"graph": {"a": []}, "initial": "a"}' });
  failure('p := x if { graph.reachable_paths(input.graph, input.initial, x) }',
    'graph.reachable_paths: operand 1 must be object but got number', { input: '{"graph": 1, "initial": [1]}' });
  failure('p := x if { graph.reachable_paths(input.graph, input.initial, x) }',
    'graph.reachable_paths: operand 2 must be {array, set} but got string', { input: '{"graph": {"a": []}, "initial": "a"}' });
});
