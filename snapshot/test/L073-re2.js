import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { compileRegex } from '../src/builtins/re2.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const match = (p, t) => value('p := x if { regex.match(input.p, input.t, x) }',
  { input: JSON.stringify({ p, t }) });
const valid = (p) => value('p := x if { regex.is_valid(input.p, x) }',
  { input: JSON.stringify({ p }) });

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const matchFailure = (p, message) => failure(
  'p := x if { regex.match(input.p, input.t, x) }', 'eval_builtin_error', message,
  { input: JSON.stringify({ p, t: 'something' }) });

test('regex.match: the public examples', () => {
  assert.equal(match('^[a-z]+\\[[0-9]+\\]$', 'foo[1]'), true);
  assert.equal(match('^$', ''), true);
  assert.equal(match('', ''), true);
  assert.equal(match('', 'x'), true);
  assert.equal(match('^$', 'something'), false);
  assert.equal(match('$^[[[', 'something'), undefined); // bad pattern: undefined non-strict
});

test('regex.is_valid: the public examples', () => {
  assert.equal(valid(10), false); // bad operand type: false, never an error
  assert.equal(valid('++'), false); // bad pattern
  assert.equal(valid('.+'), true); // good pattern
  assert.equal(valid(null), false);
  assert.equal(valid(['a']), false);
  assert.equal(valid('a{2,1}'), false);
});

test('regex.match: Go syntax — classes, escapes, anchors', () => {
  assert.equal(match('\\d+\\.\\d+', 'pi is 3.14'), true);
  assert.equal(match('\\s', '\v'), false); // Go's \s is [\t\n\f\r ]: no \v
  assert.equal(match('\\s', '\f'), true);
  assert.equal(match('[[:alpha:]]+', 'abc'), true);
  assert.equal(match('[[:^alpha:]]', '1'), true);
  assert.equal(match('\\p{Greek}+', 'αβγ'), true);
  assert.equal(match('\\pL+', 'abc'), true);
  assert.equal(match('\\Qa+b\\E', 'a+b'), true);
  assert.equal(match('\\101', 'A'), true); // octal
  assert.equal(match('\\x{1F600}', '😀'), true);
  assert.equal(match('.', '\n'), false);
  assert.equal(match('(?s).', '\n'), true);
  assert.equal(match('^b', 'a\nb'), false);
  assert.equal(match('(?m)^b', 'a\nb'), true);
  assert.equal(match('a$', 'a\n'), false); // $ is end of text, not before a final \n
  assert.equal(match('\\bfoo\\b', 'a foo bar'), true);
  assert.equal(match('\\Bfoo', 'afoo'), true);
  assert.equal(match('[^a]', '\n'), true); // negated classes match \n in Go
  assert.equal(match('a{2,3}', 'a'), false);
  assert.equal(match('a{2,3}', 'aa'), true);
  assert.equal(match('colou?r', 'color'), true);
});

test('regex.match: flags and groups', () => {
  assert.equal(match('(?i)abc', 'AbC'), true);
  assert.equal(match('(?i)[k]', '\u212a'), true); // Kelvin sign folds with k
  assert.equal(match('(?i)\\p{Lu}', 'a'), true); // Go folds \p classes too
  assert.equal(match('(?U)a+', 'aaa'), true);
  assert.equal(match('(?P<word>[a-z]+)-(?<n>[0-9]+)', 'abc-123'), true);
  assert.equal(match('(?P<1a>a)', 'a'), true); // Go allows digit-led group names
  assert.equal(match('(?:ab)+', 'abab'), true);
  assert.equal(match('(?i:ab)c', 'ABc'), true);
  assert.equal(match('(?-i:abc)', 'abc'), true);
});

test('regex.match: operand type errors are eval_type_error in OPA\'s words', () => {
  failure('p := x if { regex.match(input.p, input.t, x) }', 'eval_type_error',
    'regex.match: operand 1 must be string but got number',
    { input: JSON.stringify({ p: 10, t: 'x' }) });
  failure('p := x if { regex.match(input.p, input.t, x) }', 'eval_type_error',
    'regex.match: operand 2 must be string but got number',
    { input: JSON.stringify({ p: 'a', t: 10 }) });
});

test('regex.match: bad patterns are eval_builtin_error with Go\'s parse message', () => {
  matchFailure('++', 'regex.match: error parsing regexp: missing argument to repetition operator: `+`');
  matchFailure('$^[[[', 'regex.match: error parsing regexp: missing closing ]: `[[[`');
  matchFailure('(a', 'regex.match: error parsing regexp: missing closing ): `(a`');
  matchFailure('a**', 'regex.match: error parsing regexp: invalid nested repetition operator: `**`');
  matchFailure('a{2,1}', 'regex.match: error parsing regexp: invalid repeat count: `{2,1}`');
  matchFailure('a{1001}', 'regex.match: error parsing regexp: invalid repeat count: `{1001}`');
  matchFailure('(a{100}){100}', 'regex.match: error parsing regexp: invalid repeat count: `{100}`');
  matchFailure('(a)\\1', 'regex.match: error parsing regexp: invalid escape sequence: `\\1`');
  matchFailure('a(?=b)', 'regex.match: error parsing regexp: invalid or unsupported Perl syntax: `(?=`');
  matchFailure('(?x)a', 'regex.match: error parsing regexp: invalid or unsupported Perl syntax: `(?x`');
  matchFailure('(?P<>a)', 'regex.match: error parsing regexp: invalid named capture: `(?P<>`');
  matchFailure('[z-a]', 'regex.match: error parsing regexp: invalid character class range: `z-a`');
  matchFailure('\\p{Foo}', 'regex.match: error parsing regexp: invalid character class range: `\\p{Foo}`');
  matchFailure('a\\', 'regex.match: error parsing regexp: trailing backslash at end of expression: ``');
  matchFailure('x)', 'regex.match: error parsing regexp: unexpected ): `x)`');
});

test('compileRegex: exec returns leftmost-first submatches', () => {
  const re = compileRegex('(?P<word>[a-z]+)([0-9]*)');
  const m = re.exec('  abc123 x');
  assert.equal(m.index, 2);
  assert.equal(m.end, 8);
  assert.equal(m.match, 'abc123');
  assert.deepEqual(m.groups.map((g) => g && g.text), ['abc123', 'abc', '123']);
  assert.equal(m.names.word.text, 'abc');
  assert.equal(re.exec('!!!'), null);
  assert.equal(re.exec('abc', 10), null); // from past the end
});

test('compileRegex: greedy and lazy captures follow Go preference order', () => {
  assert.deepEqual(compileRegex('(a+)(a*)').exec('aaa').groups.map((g) => g.text), ['aaa', 'aaa', '']);
  assert.deepEqual(compileRegex('(a+?)(a*)').exec('aaa').groups.map((g) => g.text), ['aaa', 'a', 'aa']);
  assert.deepEqual(compileRegex('(a|ab)(c|bcd)').exec('abcd').groups.map((g) => g.text), ['abcd', 'a', 'bcd']);
  assert.deepEqual(compileRegex('(a*)(a*)').exec('aaa').groups.map((g) => g.text), ['aaa', 'aaa', '']);
  const none = compileRegex('(a)|(b)').exec('b');
  assert.equal(none.groups[1], null);
  assert.equal(none.groups[2].text, 'b');
});

test('compileRegex: a bad pattern throws a RegoError with Go\'s parse message', () => {
  assert.throws(() => compileRegex('('), (error) => {
    assert.equal(error.name, 'RegoError');
    assert.equal(error.code, 'eval_builtin_error');
    assert.equal(error.message, 'error parsing regexp: missing closing ): `(`');
    return true;
  });
});
