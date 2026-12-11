import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { Context, Env } from '../src/core/env.js';
import { parseJSON } from '../src/core/json.js';
import { num } from '../src/core/number.js';
import { specialOf } from '../src/core/registry.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';

const run = (query, options) => JSON.parse(rego({ query, ...options }));
const bindings = (query, options) => run(query, options).map((row) => row.bindings ?? {});

function memberBindings(query, input = 'null') {
  const [{ term }] = parseQuery(query);
  const ctx = new Context({ program: { modules: [], query: [], tree: null }, data: null, input: parseJSON(input) });
  const member = specialOf(term.fn.text);
  return [...member(term, Env.of(ctx))].map((env) => (
    Object.fromEntries(env.names().map((name) => [name, env.lookup(name)]))
  ));
}

test('membership binds an unbound variable once per array element', () => {
  assert.deepEqual(memberBindings('x in [3, 1, 3]'), [{ x: num(3) }, { x: num(1) }, { x: num(3) }]);
});

test('membership checks a bound variable', () => {
  assert.deepEqual(bindings('x = 2; x in [1, 2]'), [{ x: 2 }]);
  assert.deepEqual(bindings('x = 3; x in [1, 2]'), []);
});

test('two-pattern membership uses array indices as keys', () => {
  assert.deepEqual(memberBindings('k, v in ["b", "a"]'), [{ k: num(0), v: 'b' }, { k: num(1), v: 'a' }]);
});

test('object membership matches key-value pairs or values alone', () => {
  assert.deepEqual(memberBindings('k, v in {"b": 1, "a": 2}'), [{ k: 'a', v: num(2) }, { k: 'b', v: num(1) }]);
  assert.deepEqual(memberBindings('x in {"b": 1, "a": 2}'), [{ x: num(2) }, { x: num(1) }]);
});

test('set membership uses each element as both key and value', () => {
  assert.deepEqual(memberBindings('k, v in {2, 1}'), [{ k: num(1), v: num(1) }, { k: num(2), v: num(2) }]);
  assert.deepEqual(memberBindings('x, x in [1, 1]'), [{ x: num(1) }]);
});

test('membership over a scalar is undefined', () => {
  assert.deepEqual(run('1 in 5'), []);
});

test('membership destructures patterns and preserves domain bindings', () => {
  assert.deepEqual(memberBindings('[a, 2] in [[1, 2], [3, 4]]'), [{ a: num(1) }]);
  assert.deepEqual(memberBindings('x in input[i]', '[[7], [8]]'), [{ i: num(0), x: num(7) }, { i: num(1), x: num(8) }]);
});

test('membership yields true as a rule value', () => {
  const modules = ['package example\np := 1 in [1]'];
  assert.deepEqual(bindings('x = data.example.p', { modules }), [{ x: true }]);
});

test('rules check object membership in bodies and nested terms', () => {
  const modules = [`package example
    body if { "foo", 1 in {"foo": 1} }
    nested if { ("foo", 2 in {"foo": 2}) in [true] }
    value if { "foo", (2 in {"bar": 2}) in {"foo": true} }
  `];
  assert.deepEqual(bindings('data.example.body; data.example.nested; data.example.value', { modules }), [{}]);
});

test('a membership chain can match the false value of its first membership', () => {
  const modules = ['package example\np if { 1, 2 in [2] in [false, true] }'];
  assert.deepEqual(bindings('x = data.example.p', { modules }), [{ x: true }]);
});

test('ordinary commas still separate array elements and call arguments', () => {
  assert.deepEqual(bindings('x = [1, 2]'), [{ x: [1, 2] }]);
  const [{ body: [literal] }] = parseModule('package example\np if { f(1, 2) }', 0).rules;
  assert.equal(literal.term.fn.text, 'f');
  assert.deepEqual(literal.term.args.map((arg) => arg.text), ['1', '2']);
});
