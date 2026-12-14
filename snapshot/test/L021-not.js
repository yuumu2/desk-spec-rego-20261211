// L021-not: negation in queries and rule bodies.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, ...extra });

test('negating an input reference holds for undefined and false', () => {
  assert.equal(run('not input.x'), '[{"expressions":[{"text":"not input.x","value":true}]}]');
  assert.equal(run('not input.x', { input: '{"x":false}' }), '[{"expressions":[{"text":"not input.x","value":true}]}]');
  assert.equal(run('not input.x', { input: '{"x":true}' }), '[]');
});

test('negating boolean scalars', () => {
  assert.equal(run('not false'), '[{"expressions":[{"text":"not false","value":true}]}]');
  assert.equal(run('not true'), '[]');
});

test('negating comparisons', () => {
  assert.equal(run('not 1 == 2'), '[{"expressions":[{"text":"not 1 == 2","value":true}]}]');
  assert.equal(run('not 1 == 1'), '[]');
});

// 'negating comparisons' exercises a builtin returning false through comparison calls because plain builtins are still stubs at this head.
test('negating an undefined call result', () => {
  assert.equal(run('not count(input.zzz) > 0'), '[{"expressions":[{"text":"not count(input.zzz) > 0","value":true}]}]');
});

test('negating unification preserves existing bindings', () => {
  assert.equal(
    run('x := 1; not x = 2'),
    '[{"bindings":{"x":1},"expressions":[{"text":"x := 1","value":true},{"text":"not x = 2","value":true}]}]',
  );
  assert.equal(run('x := 1; not x = 1'), '[]');
});

test('negating unification in a rule body', () => {
  const query = 'data.generated.p = x';
  assert.equal(
    run(query, { modules: ['package generated\np if { not true = false }'] }),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.generated.p = x","value":true}]}]',
  );
  assert.equal(run(query, { modules: ['package generated\np if { not true = true }'] }), '[]');
});

test('negating a rule whose value is false', () => {
  assert.equal(
    run('data.generated.p = x', { modules: ['package generated\nq := false\np if { not data.generated.q }'] }),
    '[{"bindings":{"x":true},"expressions":[{"text":"data.generated.p = x","value":true}]}]',
  );
});
