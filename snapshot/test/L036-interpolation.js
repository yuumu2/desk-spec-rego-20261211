import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, data, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, data, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

test('empty and plain templates, escapes in the quoted form', () => {
  assert.equal(value('p := $""'), '');
  assert.equal(value('p := $"foo bar baz"'), 'foo bar baz');
  assert.equal(value('p := $"\\t\\n\\""'), '\t\n"');
  assert.equal(value('p := $"a\\u0041b"'), 'aAb');
});

test('escaped template expressions stay literal, in both forms', () => {
  assert.equal(value('p := $"\\{42}"'), '{42}');
  assert.equal(value('p := $"foo \\{42} bar"'), 'foo {42} bar');
  assert.equal(value('p := $"\\{{42}"'), '{42');
  assert.equal(value('p := $`\\{42}`'), '{42}');
  assert.equal(value('p := $`foo \\{42} bar`'), 'foo {42} bar');
});

test('primitive and collection values render as their Rego text', () => {
  assert.equal(value('p := $"{42}, {13.37}, {true}, {"foo"}, {null}"'), '42, 13.37, true, foo, null');
  assert.equal(
    value('p := $"{[]}, {[42, "foo"]}, {set()}, {{42}}, {{}}, {{"a": "b"}}"'),
    '[], [42, "foo"], set(), {42}, {}, {"a": "b"}',
  );
});

test('variables, refs and nested templates', () => {
  assert.equal(value('a := "foo"\nb := "bar"\np := $"{a} {b}"'), 'foo bar');
  assert.equal(value('a := "foo"\np := $"{data.test.a} {input.c}"', { input: '{"c":"baz"}' }), 'foo baz');
  assert.equal(value('a := "foo"\nb := "bar"\np := $"{$"{a}"} {$"{$"{b}"} baz"}"'), 'foo bar baz');
});

test('undefined parts render as <undefined>, the template stays defined', () => {
  assert.equal(value('p := $"{input.x}, {data.y}"'), '<undefined>, <undefined>');
  assert.equal(value('p := $"{$"{data.a}"} end"', { data: '{"b":1}' }), '<undefined> end');
  assert.equal(value('p := $"{1 / 0}"', { strict: false }), '<undefined>');
  assert.throws(() => run('p := $"{1 / 0}"', { strict: true }), (e) => e.code === 'eval_builtin_error');
});

test('multiline (raw) templates keep newlines and backslashes', () => {
  assert.equal(value('p := $`foo\nbar\nbaz\n`'), 'foo\nbar\nbaz\n');
  assert.equal(value('p := $`a\\nb`'), 'a\\nb');
  assert.equal(value('p := $`{42},\n{13.37}`'), '42,\n13.37');
  assert.equal(value('p := $``'), '');
});

test('templates in queries, collections and function arguments', () => {
  const rows = JSON.parse(rego({ modules: [], query: 'x := $"a {1 + 2} b"' }));
  assert.equal(rows[0].bindings.x, 'a 3 b');
  assert.deepEqual(value('a := "foo"\np := [$"<{a}>", {"k": $"<{a}>"}]'), ['<foo>', { k: '<foo>' }]);
  assert.equal(value('p := f("foo")\nf(a) := $"got {a}" if { true }'), 'got foo');
});

test('with inside a template expression applies to that part only', () => {
  assert.equal(
    value('a := input.a\np := $"foo {a with input as {"a": 42}}"', { input: '{"a": 1}' }),
    'foo 42',
  );
});

test('parse errors: empty expression, bad escape, unterminated', () => {
  assert.throws(() => run('p := $"{}"'), (e) => e.code === 'rego_parse_error' && e.message === 'empty template-string expression');
  assert.throws(() => run('p := $"\\q"'), (e) => e.code === 'rego_parse_error');
  assert.throws(() => run('p := $"abc'), (e) => e.code === 'rego_parse_error');
  assert.throws(() => run('p := $`abc'), (e) => e.code === 'rego_parse_error');
});
