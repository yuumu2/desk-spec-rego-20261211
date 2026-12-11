import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const moduleText = (rules) => `package test\n${rules}`;
const run = (rules, query = 'data.test.p', input) => rego({ modules: [moduleText(rules)], query, input });

test('complete rules answer with scalar and composite values', () => {
  assert.equal(run('p := 7'), '[{"expressions":[{"text":"data.test.p","value":7}]}]');
  assert.equal(run('p = 7'), '[{"expressions":[{"text":"data.test.p","value":7}]}]');
  assert.equal(run('p = [1, 2]'), '[{"expressions":[{"text":"data.test.p","value":[1,2]}]}]');
  assert.equal(run('p = {"a": 1}'), '[{"expressions":[{"text":"data.test.p","value":{"a":1}}]}]');
});

test('ground rule heads build nested documents', () => {
  assert.equal(run('p.q := 1'), '[{"expressions":[{"text":"data.test.p","value":{"q":1}}]}]');
  assert.equal(run('p.q.r := 1'), '[{"expressions":[{"text":"data.test.p","value":{"q":{"r":1}}}]}]');
  assert.equal(run('p.q.r := 1', 'data.test.p.q.r'), '[{"expressions":[{"text":"data.test.p.q.r","value":1}]}]');
});

test('rule bodies control boolean and explicit values', () => {
  const input = '{"x":1}';
  assert.equal(run('p if { input.x == 1 }', 'data.test.p', input), '[{"expressions":[{"text":"data.test.p","value":true}]}]');
  assert.equal(run('p := 5 if { input.x == 1 }', 'data.test.p', input), '[{"expressions":[{"text":"data.test.p","value":5}]}]');
  assert.equal(run('p := 5 if { input.x == 2 }', 'data.test.p', input), '[]');
});

test('definitions that agree on a value produce one result', () => {
  const rules = 'p := input.x\np = input.y';
  assert.equal(run(rules, 'data.test.p', '{"x":7,"y":7}'), '[{"expressions":[{"text":"data.test.p","value":7}]}]');
});

test('an else branch can answer when the body holds but the head is undefined', () => {
  const rules = 'p := input.missing if { true } else := 9';
  assert.equal(run(rules, 'data.test.p', '{}'), '[{"expressions":[{"text":"data.test.p","value":9}]}]');
});

test('an assigned default answers when every definition is undefined', () => {
  const rules = 'default p := 9\np := input.x';
  assert.equal(run(rules, 'data.test.p', '{}'), '[{"expressions":[{"text":"data.test.p","value":9}]}]');
  assert.equal(run(rules, 'data.test.p', '{"x":1}'), '[{"expressions":[{"text":"data.test.p","value":1}]}]');
});

function conflict(rules, entries, input) {
  const sourceLines = moduleText(rules).split('\n');
  const lines = entries.map(([value, definition]) => {
    const line = sourceLines.indexOf(definition) + 1;
    return `  ${value} at module-0.rego:${line}`;
  });
  assert.throws(() => run(rules, 'data.test.p', input), {
    code: 'eval_conflict_error',
    message: `rule data.test.p produced conflicting values:\n${lines.join('\n')}`,
  });
}

test('conflicting definitions report their values and locations', () => {
  conflict('p := 1\np := 2', [['1', 'p := 1'], ['2', 'p := 2']]);
  conflict('p = [1]\np = [2]', [['[1]', 'p = [1]'], ['[2]', 'p = [2]']]);
});

test('one definition can conflict with itself', () => {
  const rule = 'p := input.x[i]';
  conflict(rule, [['10', rule], ['20', rule]], '{"x":[10,20]}');
});

test('a rule that reads itself reports the recursion cycle', () => {
  assert.throws(() => run('p := data.test.p'), {
    code: 'rego_recursion_error',
    message: 'rule data.test.p is recursive: data.test.p -> data.test.p',
  });
});
