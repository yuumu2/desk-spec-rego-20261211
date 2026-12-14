// L022-some: declaration behavior through the public Rego API.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

function assertRegoError(options, code, message) {
  const expected = message === undefined ? { code } : { code, message };
  assert.throws(() => rego(options), expected);
}

test('a declared local is bound by unification and shown by its source name', () => {
  assert.equal(
    rego({ query: 'some x; x = 1; x' }),
    '[{"bindings":{"x":1},"expressions":[{"text":"some x","value":true},'
      + '{"text":"x = 1","value":true},{"text":"x","value":1}]}]',
  );
  assert.equal(
    rego({ query: 'some x, y; x = input.a[0]; y = input.a[1]; y', input: '{"a":[3,4]}' }),
    '[{"bindings":{"x":3,"y":4},"expressions":[{"text":"some x, y","value":true},'
      + '{"text":"x = input.a[0]","value":true},{"text":"y = input.a[1]","value":true},'
      + '{"text":"y","value":4}]}]',
  );
});

test('a declared local takes each value of a ref in turn', () => {
  assert.equal(
    rego({ query: 'some i; input.a[i] == 2', input: '{"a":[1,2]}' }),
    '[{"bindings":{"i":1},"expressions":[{"text":"some i","value":true},'
      + '{"text":"input.a[i] == 2","value":true}]}]',
  );
});

test('a declared var cannot be assigned with :=', () => {
  assertRegoError({ query: 'some x; x := 1' }, 'rego_compile_error', 'var x declared above');
});

test('a declared var nothing uses is a compile error', () => {
  assertRegoError({ query: 'some x; 1' }, 'rego_compile_error', 'declared var x unused');
  assertRegoError(
    { modules: ['package t\np if { some x; true }'], query: 'data.t.p' },
    'rego_compile_error',
    'declared var x unused',
  );
});

test('the same name declared in two rules is two locals', () => {
  const modules = [
    'package t\np contains x if { some x; x = input.a[_] }\n'
      + 'q contains x if { some x; x = input.b[_] }',
  ];
  const input = '{"a":[1],"b":[2]}';
  assert.deepEqual(JSON.parse(rego({ modules, input, query: 'data.t.p = x' }))[0].bindings, { x: [1] });
  assert.deepEqual(JSON.parse(rego({ modules, input, query: 'data.t.q = x' }))[0].bindings, { x: [2] });
});

test('some … in is handed over and iterates', () => {
  const input = '{"a":[1,2,3]}';
  const values = JSON.parse(rego({ query: 'some x in input.a; x == 2', input }));
  assert.deepEqual(values.map(({ bindings }) => bindings), [{ x: 2 }]);

  const pairs = JSON.parse(rego({ query: 'some i, v in input.a; v == 3', input }));
  assert.deepEqual(pairs.map(({ bindings }) => bindings), [{ i: 2, v: 3 }]);
});

test('a wildcard may be declared', () => {
  assert.equal(
    rego({ query: 'some _; input.a[_] == 1', input: '{"a":[1]}' }),
    '[{"expressions":[{"text":"some _","value":true},{"text":"input.a[_] == 1","value":true}]}]',
  );
});

test('what is not a variable cannot be declared', () => {
  assertRegoError({ query: 'some 1' }, 'rego_parse_error');
  assertRegoError({ query: 'some x.y' }, 'rego_parse_error');
});
