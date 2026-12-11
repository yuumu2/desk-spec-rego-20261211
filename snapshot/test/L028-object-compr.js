import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, extra = {}) => rego({ query, input: '{"a":[1,2]}', ...extra });

test('a comprehension gathers entries without exposing body bindings', () => {
  assert.equal(
    run('x := {k: v | k = "a"; v = 1}'),
    '[{"bindings":{"x":{"a":1}},"expressions":[{"text":"x := {k: v | k = \\"a\\"; v = 1}","value":true}]}]',
  );
  assert.equal(
    run('{i: x | x = input.a[i]}'),
    '[{"expressions":[{"text":"{i: x | x = input.a[i]}","value":{"0":1,"1":2}}]}]',
  );
});

test('the body can use an enclosing binding', () => {
  assert.equal(
    run('outer := "a"; x := {k: v | k = outer; v = 1}'),
    '[{"bindings":{"outer":"a","x":{"a":1}},"expressions":[{"text":"outer := \\"a\\"","value":true},{"text":"x := {k: v | k = outer; v = 1}","value":true}]}]',
  );
});

test('a comprehension can produce another comprehension as a value', () => {
  assert.equal(
    run('{"a": {"b": v | v = 1} | true}'),
    '[{"expressions":[{"text":"{\\"a\\": {\\"b\\": v | v = 1} | true}","value":{"a":{"b":1}}}]}]',
  );
});

test('keys can be arrays', () => {
  assert.equal(
    run('{[i]: x | x = input.a[i]}'),
    '[{"expressions":[{"text":"{[i]: x | x = input.a[i]}","value":{"[0]":1,"[1]":2}}]}]',
  );
});

test('equal keys with equal values contribute just one entry', () => {
  assert.equal(
    run('{[1]: [2] | i = input.a[_]}'),
    '[{"expressions":[{"text":"{[1]: [2] | i = input.a[_]}","value":{"[1]":[2]}}]}]',
  );
});

test('equal keys with different values cause an evaluation conflict', () => {
  assert.throws(() => run('{"a": x | x = input.a[_]}'), (err) => {
    assert.deepEqual(
      [err.name, err.code, err.message],
      ['RegoError', 'eval_conflict_error', 'object keys must be unique'],
    );
    return true;
  });
});

test('a body that never holds yields an empty object', () => {
  assert.equal(
    run('{"a": 1 | false}'),
    '[{"expressions":[{"text":"{\\"a\\": 1 | false}","value":{}}]}]',
  );
});

test('undefined keys or values contribute no entry', () => {
  assert.equal(
    run('{input.missing: 1 | true}'),
    '[{"expressions":[{"text":"{input.missing: 1 | true}","value":{}}]}]',
  );
  assert.equal(
    run('{"a": input.missing | true}'),
    '[{"expressions":[{"text":"{\\"a\\": input.missing | true}","value":{}}]}]',
  );
});

test('an empty comprehension body is a parse error', () => {
  assert.throws(() => run('x := {"a": 1 | }'), { name: 'RegoError', code: 'rego_parse_error' });
});

test('a module rule can build an object from data', () => {
  const modules = ['package example\nlookup := {i: name | name = data.items[i]}'];
  assert.equal(
    run('data.example.lookup', { modules, data: '{"items":["a","b"]}' }),
    '[{"expressions":[{"text":"data.example.lookup","value":{"0":"a","1":"b"}}]}]',
  );
});
