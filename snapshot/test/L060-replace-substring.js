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

test('replace: every occurrence, non-overlapping, no match and empty subject', () => {
  assert.equal(value('p := replace("a/b/c", "/", "_")'), 'a_b_c');
  assert.equal(value('p := replace("aaaa", "aa", "b")'), 'bb');
  assert.equal(value('p := replace("aaa", "aa", "b")'), 'ba');
  assert.equal(value('p := replace("abc", "x", "_")'), 'abc');
  assert.equal(value('p := replace("", "hi", "bye")'), '');
  assert.equal(value('p := replace("a/b/c", "/", "")'), 'abc');
  assert.equal(value('p := replace("héllo wörld", "ö", "o")'), 'héllo world');
});

test('replace: an empty search string inserts at every byte position, as Go\'s replacer does', () => {
  assert.equal(value('p := replace("abc", "", "-")'), '-a-b-c-');
  assert.equal(value('p := replace("", "", "-")'), '-');
  assert.equal(value('p := replace("é", "", "-")'), '-�-�-');
});

test('strings.replace_n: several patterns in one pass, replaced output is not re-scanned', () => {
  assert.equal(
    value('p := strings.replace_n({"/": "_", ":": "-", ".": "_"}, "registry.example.com/team/app:latest")'),
    'registry_example_com_team_app-latest',
  );
  assert.equal(value('p := strings.replace_n({"a": "b", "b": "a"}, "abba")'), 'baab');
  assert.equal(value('p := strings.replace_n({"ab": "b", "b": "Y"}, "baaabbbba")'), 'YaabYYYa');
  assert.equal(value('p := strings.replace_n({}, "abc")'), 'abc');
  assert.equal(value('p := strings.replace_n({"@": "x"}, "a/b/c")'), 'a/b/c');
});

test('strings.replace_n: at one position the shorter pattern wins, written order is irrelevant', () => {
  assert.equal(value('p := strings.replace_n({"f": "x", "foo": "xxx"}, "foobar")'), 'xoobar');
  assert.equal(value('p := strings.replace_n({"aa": "L", "a": "S"}, "aa")'), 'SS');
  assert.equal(value('p := strings.replace_n({"a": "y", "aa": "x"}, "aa")'), 'yy');
  assert.equal(value('p := strings.replace_n({"aaa": "3", "aa": "2", "a": "1"}, "aaaa")'), '1111');
  assert.equal(value('p := strings.replace_n({"info": "X", "anotherinfo": "Y"}, "anotherinfo")'), 'Y');
});

test('strings.replace_n: an empty pattern inserts at every position, beside real matches', () => {
  assert.equal(value('p := strings.replace_n({"": "x"}, "ab")'), 'xaxbx');
  assert.equal(value('p := strings.replace_n({"": "X"}, "")'), 'X');
  assert.equal(value('p := strings.replace_n({"": "X", "a": "Y"}, "ab")'), 'XYXbX');
  assert.equal(value('p := strings.replace_n({"": "-", "é": "e"}, "aéb")'), '-a-e-b-');
  assert.equal(value('p := strings.replace_n({"ab": "Z", "": "X"}, "ab")'), 'XZX');
});

test('substring: rune indexing, remainder lengths and clamping at the end', () => {
  assert.equal(value('p := substring("abcdefgh", 2, 3)'), 'cde');
  assert.equal(value('p := substring("abcdefgh", 2, -1)'), 'cdefgh');
  assert.equal(value('p := substring("abcdefgh", 2, -2)'), 'cdefgh');
  assert.equal(value('p := substring("abcdefgh", 2, 10000)'), 'cdefgh');
  assert.equal(value('p := substring("abcdefgh", 2, 0)'), '');
  assert.equal(value('p := substring("abcdefgh", 8, -1)'), '');
  assert.equal(value('p := substring("abcdefgh", 100, -1)'), '');
  assert.equal(value('p := substring("åäö", 0, 2)'), 'åä');
  assert.equal(value('p := substring("aåäö", 2, -1)'), 'äö');
  assert.equal(value('p := substring("a😀b😀c", 1, 3)'), '😀b😀');
  assert.equal(value('p := substring("abcdefgh", 1.0, 2)'), 'bc');
});

test('output-argument form, as the public examples call all three', () => {
  assert.equal(value('p := x if { replace("a/b/c", "/", "_", x) }'), 'a_b_c');
  assert.equal(value('p := x if { strings.replace_n({"<": "&lt;", ">": "&gt;"}, "This is <b>HTML</b>!", x) }'), 'This is &lt;b&gt;HTML&lt;/b&gt;!');
  assert.equal(value('p := x if { substring("abcdefgh", 2, 3, x) }'), 'cde');
});

test('replace: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := replace(input.x, "a", "b")', 'eval_type_error', 'replace: operand 1 must be string but got number', { input: '{"x": 42}' });
  failure('p := replace(input.x, "a", "b")', 'eval_type_error', 'replace: operand 1 must be string but got array', { input: '{"x": [1]}' });
  failure('p := replace("abc", input.x, "b")', 'eval_type_error', 'replace: operand 2 must be string but got boolean', { input: '{"x": true}' });
  failure('p := replace("abc", "a", input.x)', 'eval_type_error', 'replace: operand 3 must be string but got null', { input: '{"x": null}' });
  failure('p := replace("abc", "a", input.x)', 'eval_type_error', 'replace: operand 3 must be string but got object', { input: '{"x": {}}' });
});

test('strings.replace_n: bad operands and bad pattern entries, in OPA\'s order', () => {
  failure('p := strings.replace_n(input.x, "foo")', 'eval_type_error', 'strings.replace_n: operand 1 must be object but got string', { input: '{"x": "s"}' });
  failure('p := strings.replace_n(input.x, "foo")', 'eval_type_error', 'strings.replace_n: operand 1 must be object but got array', { input: '{"x": [1]}' });
  failure('p := strings.replace_n({"a": "b"}, input.x)', 'eval_type_error', 'strings.replace_n: operand 2 must be string but got number', { input: '{"x": 42}' });
  // A bad pattern entry loses to a bad operand 2: the operand checks come first.
  failure('p := strings.replace_n(input.p, input.x)', 'eval_type_error', 'strings.replace_n: operand 2 must be string but got number', { input: '{"p": {"a": 1}, "x": 42}' });
  failure('p := strings.replace_n(input.p, "foo")', 'eval_type_error', 'strings.replace_n: operand 1 non-string value found in pattern object', { input: '{"p": {"a": 1}}' });
  failure('p := strings.replace_n(mk(input.k), "foo")\nmk(k) := {k: "x"}', 'eval_type_error', 'strings.replace_n: operand 1 non-string key found in pattern object', { input: '{"k": true}' });
});

test('substring: bad operand types are OPA operand errors', () => {
  failure('p := substring(input.x, 0, 1)', 'eval_type_error', 'substring: operand 1 must be string but got number', { input: '{"x": 42}' });
  failure('p := substring("abc", input.x, 1)', 'eval_type_error', 'substring: operand 2 must be number but got string', { input: '{"x": "s"}' });
  failure('p := substring("abc", 0, input.x)', 'eval_type_error', 'substring: operand 3 must be number but got null', { input: '{"x": null}' });
});

test('substring: non-integer numbers are floating-point errors, huge ones too', () => {
  failure('p := substring("abc", input.x, 1)', 'eval_type_error', 'substring: operand 2 must be integer number but got floating-point number', { input: '{"x": 1.5}' });
  failure('p := substring("abc", 0, input.x)', 'eval_type_error', 'substring: operand 3 must be integer number but got floating-point number', { input: '{"x": 1.5}' });
  failure('p := substring("abc", input.x, -1)', 'eval_type_error', 'substring: operand 2 must be integer number but got floating-point number', { input: '{"x": 1e2}' });
  failure('p := substring("abc", input.x, -1)', 'eval_type_error', 'substring: operand 2 must be integer number but got floating-point number', { input: '{"x": 9223372036854775808}' });
  // The integer check of operand 3 is reported before the negative-offset check.
  failure('p := substring("abc", -1, input.x)', 'eval_type_error', 'substring: operand 3 must be integer number but got floating-point number', { input: '{"x": 1.5}' });
});

test('substring: a negative offset is a builtin error (strict) and undefined (non-strict)', () => {
  failure('p := substring("aaa", -1, -1)', 'eval_builtin_error', 'substring: negative offset');
  failure('p := substring("åäö", -1, -1)', 'eval_builtin_error', 'substring: negative offset');
  failure('p := substring("abc", input.x, 2)', 'eval_builtin_error', 'substring: negative offset', { input: '{"x": -5}' });
});
