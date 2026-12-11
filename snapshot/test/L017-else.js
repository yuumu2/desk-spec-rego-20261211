import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (rules, query = 'data.test.p', extra = {}) =>
  rego({ modules: ['package test\n' + rules], query, ...extra });
const result = (text, value) => JSON.stringify([{ expressions: [{ text, value }] }]);
const complete = (value) => result('data.test.p', value);

test('complete chains fall through to the first link that yields a value', () => {
  assert.equal(run('p := 1 if { false } else := 2 if { false } else := 3'), complete(3));
  assert.equal(run('p := 1 if { false } else := 2 if { true } else := 3'), complete(2));
  assert.equal(run('p if { false } else if { false } else if { true }'), complete(true));
});

test('a holding head skips a later link that would raise a conflict', () => {
  const rules = 'p := 1 if { true } else := clash if { true } else := 3\nclash := 2\nclash := 3';
  assert.equal(run(rules), complete(1));
  assert.throws(
    () => run(rules.replace('p := 1 if { true }', 'p := 1 if { false }')),
    { code: 'eval_conflict_error' },
  );
});

test('an undefined head falls through and a winning link can bind its head variable', () => {
  const rules = 'p := 1 if { false } else := input.missing if { true } else := y if { y := 42 }';
  assert.equal(run(rules), complete(42));
});

test('a one-hop complete chain falls through when its body holds and its head is undefined', () => {
  assert.equal(run('p := input.missing if { true } else := 9', 'data.test.p', { input: '{}' }), complete(9));
});

test('a one-hop complete chain falls through when its head binding reads a missing ref', () => {
  const rules = 'p := y if { y := input.missing } else := 9';
  assert.equal(run(rules, 'data.test.p', { input: '{}' }), complete(9));
});

test('a chain agrees or conflicts with a separate definition', () => {
  const chain = 'p := 1 if { false } else := 2 if { false } else := 3';
  assert.equal(run(chain + '\np := 3'), complete(3));
  assert.throws(
    () => run(chain + '\np := 4'),
    {
      code: 'eval_conflict_error',
      message: 'rule data.test.p produced conflicting values:\n  3 at module-0.rego:2\n  4 at module-0.rego:3',
    },
  );
});

test('a winning link contributes every value it yields', () => {
  const rules = 'p := 0 if { false } else := input.values[i] if { true } else := 3';
  assert.throws(
    () => run(rules, 'data.test.p', { input: '{"values":[1,2]}' }),
    { code: 'eval_conflict_error' },
  );
});

test('a complete rule with a multi-segment head can have a chain', () => {
  const query = 'data.test.p.q';
  assert.equal(run('p.q := 1 if { false } else := 2 if { false } else := 3', query), result(query, 3));
});

test('a default answers only when the whole chain is undefined', () => {
  const chain = 'p := 1 if { false } else := 2 if { false } else := 3 if { input.enabled }';
  assert.equal(run(chain), '[]');
  const rules = 'default p := 0\n' + chain;
  assert.equal(run(rules), complete(0));
  assert.equal(run(rules, 'data.test.p', { input: '{"enabled":true}' }), complete(3));
});

const sizes = 'fn(x,y) := "large" if { x > 100 } else := "small" if { y = true } else := "medium"';

test('a one-hop function chain falls through when its body holds and its head is undefined', () => {
  const query = 'data.test.f(1)';
  const rules = 'f(x) := input.missing if { x > 0 } else := 7';
  assert.equal(run(rules, query, { input: '{}' }), result(query, 7));
});

test('function chains use the matched arguments at each link', () => {
  for (const [args, value] of [['101, true', 'large'], ['100, true', 'small'], ['100, false', 'medium']]) {
    const query = `data.test.fn(${args})`;
    assert.equal(run(sizes, query), result(query, value));
  }
});

test('function chains work with an output argument', () => {
  const query = 'data.test.fn(100, false, x)';
  assert.equal(
    run(sizes, query),
    JSON.stringify([{ bindings: { x: 'medium' }, expressions: [{ text: query, value: true }] }]),
  );
});
