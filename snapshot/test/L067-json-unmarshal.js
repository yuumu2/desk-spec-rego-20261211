import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const builtinFailure = (source, message, opts) => failure(source, 'eval_builtin_error', message, opts);

test('json.unmarshal: scalars and nested structures, numbers keep their value', () => {
  assert.deepEqual(value('p := json.unmarshal(`{"a": [1, 2.5, "x", true, null], "b": {"c": []}}`)'), {
    a: [1, 2.5, 'x', true, null],
    b: { c: [] },
  });
  assert.equal(value('p := json.unmarshal("42")'), 42);
  assert.equal(value('p := json.unmarshal(`"hi"`)'), 'hi');
  assert.equal(value('p := json.unmarshal("true")'), true);
  assert.equal(value('p := json.unmarshal("null")'), null);
  assert.deepEqual(value('p := json.unmarshal("  [1 , 2]  ")'), [1, 2]);
  assert.equal(value('p := json.unmarshal("9007199254740993") == 9007199254740993'), true);
  assert.equal(value('p := json.unmarshal("1.50") == 1.5'), true);
  assert.equal(value('p := json.unmarshal("1e2") == 100'), true);
});

test('json.unmarshal: a repeated key keeps its last value, escapes decode', () => {
  assert.deepEqual(value('p := json.unmarshal(`{"a": 1, "a": 2}`)'), { a: 2 });
  assert.equal(value('p := json.unmarshal(`"a\\nb\\u0041\\/"`)'), 'a\nbA/');
  assert.equal(value('p := json.unmarshal(`"\\u00e9"`)'), 'é');
});

test('json.unmarshal: lone surrogates become U+FFFD, a proper pair combines (the public examples)', () => {
  assert.deepEqual(
    value('p := [json.unmarshal("\\"\\\\ud800\\""), json.unmarshal("\\"a\\\\ud800b\\""), json.unmarshal("\\"\\\\ude00\\""), json.unmarshal("\\"\\\\ud83d\\\\ude00\\"")]'),
    ['�', 'a�b', '�', '😀'],
  );
  assert.deepEqual(value('p := json.unmarshal("{\\"\\\\ud800\\": 1}")'), { '�': 1 });
});

test('json.unmarshal: output-argument form, as the public examples call it', () => {
  assert.deepEqual(value('p := x if { json.unmarshal("[{\\"foo\\":[1,2,3]}]", x) }'), [{ foo: [1, 2, 3] }]);
});

test('json.unmarshal: a trailing null token is dropped, anything else after the value is an error', () => {
  assert.equal(value('p := json.unmarshal("1 null")'), 1);
  assert.deepEqual(value('p := json.unmarshal("{} null")'), {});
  builtinFailure('p := json.unmarshal("1 2")', "json.unmarshal: error: invalid character '2' after top-level value");
  builtinFailure('p := json.unmarshal("1 234")', "json.unmarshal: error: invalid character '234' after top-level value");
  builtinFailure('p := json.unmarshal("{} {}")', "json.unmarshal: error: invalid character '{' after top-level value");
  builtinFailure('p := json.unmarshal("1 true")', "json.unmarshal: error: invalid character '%!s(bool=true)' after top-level value");
  builtinFailure('p := json.unmarshal(`1 "xy"`)', "json.unmarshal: error: invalid character 'xy' after top-level value");
  builtinFailure('p := json.unmarshal("1 x")', "json.unmarshal: invalid character 'x' looking for beginning of value");
  builtinFailure('p := json.unmarshal("1 ]")', "json.unmarshal: invalid character ']' looking for beginning of value");
});

test('json.unmarshal: empty and truncated texts are EOF / unexpected EOF', () => {
  builtinFailure('p := json.unmarshal("")', 'json.unmarshal: EOF');
  builtinFailure('p := json.unmarshal("  ")', 'json.unmarshal: EOF');
  builtinFailure('p := json.unmarshal("{")', 'json.unmarshal: unexpected EOF');
  builtinFailure('p := json.unmarshal("nul")', 'json.unmarshal: unexpected EOF');
  builtinFailure('p := json.unmarshal(`"abc`)', 'json.unmarshal: unexpected EOF');
  builtinFailure('p := json.unmarshal("-")', 'json.unmarshal: unexpected EOF');
  builtinFailure('p := json.unmarshal("1e+")', 'json.unmarshal: unexpected EOF');
  builtinFailure('p := json.unmarshal("[1,")', 'json.unmarshal: unexpected EOF');
});

test('json.unmarshal: scanner errors carry Go contexts, rewritten to the v1 wording', () => {
  builtinFailure('p := json.unmarshal("x")', "json.unmarshal: invalid character 'x' looking for beginning of value");
  builtinFailure('p := json.unmarshal("[1,]")', "json.unmarshal: invalid character ']' looking for beginning of value");
  builtinFailure('p := json.unmarshal("{,}")', "json.unmarshal: invalid character ',' looking for beginning of object key string");
  builtinFailure('p := json.unmarshal("{\\"a\\" 1}")', "json.unmarshal: invalid character '1' after object key");
  builtinFailure('p := json.unmarshal("{\\"a\\":1 x}")', "json.unmarshal: invalid character 'x' after object key:value pair");
  builtinFailure('p := json.unmarshal("[1 2]")', "json.unmarshal: invalid character '2' after array element");
  builtinFailure('p := json.unmarshal("trux")', "json.unmarshal: invalid character 'x' in literal true (expecting 'e')");
  builtinFailure('p := json.unmarshal("nulx")', "json.unmarshal: invalid character 'x' in literal null (expecting 'l')");
  builtinFailure('p := json.unmarshal("1e 2")', "json.unmarshal: invalid character ' ' in numeric literal");
  builtinFailure('p := json.unmarshal("1.x")', "json.unmarshal: invalid character 'x' in numeric literal");
  builtinFailure('p := json.unmarshal(`"a\\q"`)', 'json.unmarshal: invalid escape sequence `\\q` in string');
  builtinFailure('p := json.unmarshal(`"\\u12g4"`)', 'json.unmarshal: invalid escape sequence `\\u12g4` in string');
});

test('json.unmarshal: number range — 1e400 is fine, past the AST bound is invalid number', () => {
  assert.equal(value('p := json.unmarshal("{\\"a\\": 1e400}").a > 1'), true);
  assert.equal(value('p := json.unmarshal("0e999999999")'), 0);
  builtinFailure('p := json.unmarshal("{\\"a\\": 1e40000}")', 'json.unmarshal: invalid number: number too big');
  builtinFailure('p := json.unmarshal("1e-40000")', 'json.unmarshal: invalid number: number too big');
  builtinFailure('p := json.unmarshal("{\\"a\\": 1e2147483648}")', 'json.unmarshal: invalid number: invalid float');
  assert.equal(run('p := json.unmarshal("1e40000")'), '[]');
  // Go's int64 wraparound in the AST's small-exponent fast path accepts the maximum int64 exponent.
  assert.equal(value('p := json.unmarshal("1e9223372036854775807") == 1e9223372036854775807'), true);
  builtinFailure('p := json.unmarshal("1e9223372036854775806")', 'json.unmarshal: invalid number: invalid float');
});

test('json.unmarshal: nesting past 10000 containers exceeds the max depth', () => {
  const ok = `[${'['.repeat(9999)}${']'.repeat(9999)}]`;
  assert.equal(value(`p := json.unmarshal(${JSON.stringify(ok)}) == json.unmarshal(${JSON.stringify(ok)})`), true);
  builtinFailure(`p := json.unmarshal(${JSON.stringify('['.repeat(10001) + ']'.repeat(10001))})`, 'json.unmarshal: exceeded max depth');
});

test('json.unmarshal: a non-string operand is an OPA operand error (strict) and undefined (non-strict)', () => {
  failure('p := json.unmarshal(input.x)', 'eval_type_error', 'json.unmarshal: operand 1 must be string but got number', { input: '{"x": 1}' });
  failure('p := json.unmarshal(input.x)', 'eval_type_error', 'json.unmarshal: operand 1 must be string but got array', { input: '{"x": [1]}' });
  failure('p := json.unmarshal(input.x)', 'eval_type_error', 'json.unmarshal: operand 1 must be string but got null', { input: '{"x": null}' });
});

test('json.is_valid: Go json.Valid semantics, and a non-string operand is false, never an error', () => {
  assert.equal(value('p := json.is_valid("")'), false);
  assert.equal(value('p := json.is_valid("  ")'), false);
  assert.equal(value('p := json.is_valid("{\\"json\\": \\"ok\\"}")'), true);
  assert.equal(value('p := json.is_valid("plainstring")'), false);
  assert.equal(value('p := json.is_valid("{")'), false);
  assert.equal(value('p := json.is_valid("1e40000")'), true);
  assert.equal(value('p := json.is_valid("1e2147483648")'), true);
  assert.equal(value('p := json.is_valid("null null")'), false);
  assert.equal(value('p := json.is_valid("  {}  ")'), true);
  assert.equal(value('p := json.is_valid(input.x)', { input: '{"x": 1}', strict: true }), false);
  assert.equal(value('p := x if { json.is_valid("{\\"json\\": \\"ok\\"}", x) }'), true);
  assert.equal(value('p := x if { json.is_valid("plainstring", x) }'), false);
  assert.equal(value('p := x if { json.is_valid("{", x) }'), false);
});
