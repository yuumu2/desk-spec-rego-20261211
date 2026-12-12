import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const match = (pattern, delimiters, val, opts) =>
  value(`p := glob.match(${JSON.stringify(pattern)}, ${delimiters}, ${JSON.stringify(val)})`, opts);

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const syntaxFailure = (pattern, offset, reason) =>
  failure(`p := glob.match(${JSON.stringify(pattern)}, null, "a")`, 'eval_builtin_error',
    `glob.match: glob: syntax error at ${offset}: ${reason}`);

test('delimiters: dot, colon, multiple, empty array default, null', () => {
  assert.equal(match('*.github.com', '["."]', 'api.github.com'), true);
  assert.equal(match('*.github.com', '["."]', 'api.not-github.com'), false);
  assert.equal(match('*:github:com', '[":"]', 'api:github:com'), true);
  assert.equal(match('*', '["."]', 'foo'), true);
  assert.equal(match('*', '["."]', 'foo.bar'), false);
  assert.equal(match('*', '[]', 'foo.bar'), false);
  assert.equal(match('*', '[]', 'foo/bar'), true);
  assert.equal(match('?', '[]', '.'), false);
  assert.equal(match('*', 'null', 'foo.bar'), true);
  assert.equal(match('foo*', 'null', 'foo.bar'), true);
  assert.equal(match('*?*', '[".", "/"]', 'api.github.com'), false);
  assert.equal(match('*?*', '[".", "/"]', 'abc'), true);
  assert.equal(match('*', '[".", "/"]', 'a/b'), false);
  assert.equal(match('api.**.com', '["."]', 'api.github.com'), true);
  assert.equal(match('api.**.com', '["."]', 'api.cdn.github.com'), true);
});

test('single wildcard and character classes', () => {
  assert.equal(match('?at', '[]', 'fat'), true);
  assert.equal(match('?at', '[]', 'at'), false);
  assert.equal(match('?', 'null', ''), false);
  assert.equal(match('?at', '["f"]', 'bat'), true);
  assert.equal(match('?at', '["f"]', 'fat'), false);
  assert.equal(match('[abc]at', '[]', 'cat'), true);
  assert.equal(match('[abc]at', '[]', 'fat'), false);
  assert.equal(match('[!abc]at', '[]', 'fat'), true);
  assert.equal(match('[!abc]at', '[]', 'cat'), false);
  assert.equal(match('[a-c]at', '[]', 'bat'), true);
  assert.equal(match('[a-c]at', '[]', 'fat'), false);
  assert.equal(match('[!a-c]at', '[]', 'bat'), false);
  assert.equal(match('[!a-c]at', '[]', 'fat'), true);
  assert.equal(match('[!0-9]', 'null', ''), false);
  // '^' is a literal in a class, not a negation
  assert.equal(match('[^abc]', 'null', 'b'), true);
  assert.equal(match('[^abc]', 'null', 'd'), false);
  assert.equal(match('[^abc]', 'null', '^'), true);
  // no POSIX classes: [:alpha:] is the set {':', 'a', 'l', 'p', 'h'}
  assert.equal(match('[:alpha:]', 'null', ':'), true);
  assert.equal(match('[:alpha:]', 'null', 'x'), false);
  // classes ignore the delimiters entirely
  assert.equal(match('[.]', '["."]', '.'), true);
  assert.equal(match('[!a]', '["."]', '.'), true);
  assert.equal(match('[!.]', '["."]', '.'), false);
  // escapes and literals inside classes
  assert.equal(match('[\\]]', 'null', ']'), true);
  assert.equal(match('[[]', 'null', '['), true);
  assert.equal(match('[-a]', 'null', '-'), true);
  assert.equal(match('[--0]', 'null', '.'), true);
  assert.equal(match('[--0]', 'null', '1'), false);
  assert.equal(match('[a\\-c]', 'null', '-'), true);
  assert.equal(match('[a\\-c]', 'null', 'b'), false);
  assert.equal(match('[?]', 'null', '?'), true);
  assert.equal(match('[*]', 'null', '*'), true);
});

test('pattern alternatives, including nesting and empty branches', () => {
  assert.equal(match('{cat,bat,[fr]at}', '[]', 'cat'), true);
  assert.equal(match('{cat,bat,[fr]at}', '[]', 'bat'), true);
  assert.equal(match('{cat,bat,[fr]at}', '[]', 'fat'), true);
  assert.equal(match('{cat,bat,[fr]at}', '[]', 'rat'), true);
  assert.equal(match('{cat,bat,[fr]at}', '[]', 'at'), false);
  assert.equal(match('{a,{b,c}}', 'null', 'c'), true);
  assert.equal(match('{a,{b,c}}', 'null', '{b,c}'), false);
  assert.equal(match('{}', 'null', ''), true);
  assert.equal(match('{}', 'null', 'a'), false);
  assert.equal(match('{,}', 'null', ''), true);
  assert.equal(match('{a,}', 'null', ''), true);
  assert.equal(match('{a\\,b}', 'null', 'a,b'), true);
  assert.equal(match('{a\\,b}', 'null', 'a'), false);
  assert.equal(match('a{b,c}d', 'null', 'abd'), true);
  assert.equal(match('a{b,c}d', 'null', 'ad'), false);
  assert.equal(match('{*.com,*.org}', '["."]', 'x.org'), true);
  assert.equal(match('{*.com,*.org}', '["."]', 'x.net'), false);
  assert.equal(match('a}', 'null', 'a}'), true);
});

test('wildcard runs and the globstar idiom (gobwas is not globstar)', () => {
  assert.equal(match('a/*/b', 'null', 'a/b'), false);
  assert.equal(match('a/*/b', 'null', 'a/x/b'), true);
  assert.equal(match('a/**/b', 'null', 'a/b'), false);
  assert.equal(match('a/**/b', 'null', 'a//b'), true);
  assert.equal(match('**/x', 'null', 'x'), false);
  assert.equal(match('{**/,}x', 'null', 'x'), true);
  assert.equal(match('***', '["."]', ''), true);
  assert.equal(match('***', '["."]', 'a.b'), true);
  assert.equal(match('**', '["."]', 'a.b'), true);
  assert.equal(match('', 'null', ''), true);
  assert.equal(match('', 'null', 'a'), false);
});

test('escaped meta characters are literals', () => {
  assert.equal(match('\\*', 'null', '*'), true);
  assert.equal(match('\\*', 'null', 'a'), false);
  assert.equal(match('\\?', 'null', '?'), true);
  assert.equal(match('\\a', 'null', 'a'), true);
  assert.equal(match('\\\\', 'null', '\\'), true);
  assert.equal(match('\\.', 'null', '.'), true);
});

test('captured results: a false match is a value, not undefined', () => {
  assert.equal(value('p := glob.match("*.github.com", ["."], input)', { input: '"api.example.com"' }), false);
  assert.equal(value('p if { glob.match("*.github.com", ["."], input, false) }', { input: '"api.example.com"' }), true);
});

test('unicode: wildcards, classes and delimiters count runes', () => {
  assert.equal(match('?', 'null', 'é'), true);
  assert.equal(match('?', 'null', '😀'), true);
  assert.equal(match('??', 'null', 'é'), false);
  assert.equal(match('[a-ü]', 'null', 'é'), true);
  assert.equal(match('*', '["é"]', 'aéb'), false);
  assert.equal(match('**', '["é"]', 'aéb'), true);
  assert.equal(match('*', '["😀"]', 'a😀b'), false);
});

test('glob.quote_meta escapes exactly the meta characters', () => {
  const quote = (s) => value(`p := glob.quote_meta(${JSON.stringify(s)})`);
  assert.equal(quote(''), '');
  assert.equal(quote('abc'), 'abc');
  assert.equal(quote('*.github.com'), '\\*.github.com');
  assert.equal(quote('a*b?c[d]e{f,g}h\\i'), 'a\\*b\\?c\\[d\\]e\\{f,g\\}h\\\\i');
  assert.equal(quote('.-/^!~$% é'), '.-/^!~$% é');
  // and the quoted text matches itself literally
  assert.equal(match(quote('*.github.com'), 'null', '*.github.com'), true);
  assert.equal(match(quote('a{b,c}'), 'null', 'a{b,c}'), true);
});

test('syntax errors are OPA-worded builtin errors in strict mode, undefined otherwise', () => {
  syntaxFailure('[', 1, 'unexpected end of input');
  syntaxFailure('[a', 2, 'unexpected end of input');
  syntaxFailure('[a-', 3, 'unexpected end of input');
  syntaxFailure('[a-]', 4, 'unexpected end of input');
  syntaxFailure('[]', 2, 'could not parse range');
  syntaxFailure('[]]', 2, 'could not parse range');
  syntaxFailure('[!]', 3, 'could not parse range');
  syntaxFailure('[z-a]', 5, 'range hi character is less than lo');
  syntaxFailure('[a-c-e]', 5, 'expected close range character');
  syntaxFailure('{a', 2, 'unclosed `{`');
  syntaxFailure('{', 1, 'unclosed `{`');
  syntaxFailure('{a,b', 4, 'unclosed `{`');
  syntaxFailure('a\\', 2, 'trailing backslash');
  syntaxFailure('\\', 1, 'trailing backslash');
  // byte offsets, not character counts: 'é' is two bytes
  syntaxFailure('é[a', 4, 'unexpected end of input');
});

test('operand type errors are OPA-worded eval_type_errors in strict mode', () => {
  failure('p := glob.match(input, null, "a")', 'eval_type_error', 'glob.match: operand 1 must be string but got number', { input: '1' });
  failure('p := glob.match("a", null, input)', 'eval_type_error', 'glob.match: operand 3 must be string but got number', { input: '1' });
  failure('p := glob.match("a", input, "a")', 'eval_type_error', 'glob.match: operand 2 must be one of {array, null} but got string', { input: '"."' });
  failure('p := glob.match("*", {"."}, "a")', 'eval_type_error', 'glob.match: operand 2 must be one of {array, null} but got set');
  failure('p := glob.match("*", [1], "a")', 'eval_type_error', 'glob.match: operand 2 must be array of strings but got array containing number');
  failure('p := glob.match("*", ["ab"], "a")', 'eval_type_error', 'glob.match: operand 2 must be array of runes but got array containing string');
  failure('p := glob.match("*", [""], "a")', 'eval_type_error', 'glob.match: operand 2 must be array of runes but got array containing string');
  failure('p := glob.quote_meta(input)', 'eval_type_error', 'glob.quote_meta: operand 1 must be string but got number', { input: '1' });
});

// The dynamic-type failures above need their values to arrive via input.
test('operand failures via input are undefined in non-strict mode', () => {
  assert.equal(run('p := glob.match(input, null, "a")', { input: '1' }), '[]');
  assert.equal(run('p := glob.match("[", null, "a")'), '[]');
});
