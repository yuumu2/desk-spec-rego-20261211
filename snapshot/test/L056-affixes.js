import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const strictError = (source, opts) => {
  try {
    run(source, { ...opts, strict: true });
  } catch (e) {
    return `${e.code}: ${e.message}`;
  }
  throw new Error('expected an error');
};

test('startswith / endswith: plain affix tests', () => {
  assert.equal(value('p := startswith("acmecorp.com/webapp", "acmecorp.com/")'), true);
  assert.equal(value('p := startswith("bitcoin-miner", "acmecorp.com/")'), false);
  assert.equal(value('p := endswith("report.txt", ".txt")'), true);
  assert.equal(value('p := endswith("report.txt", ".md")'), false);
  assert.equal(value('p := startswith("", "")'), true);
  assert.equal(value('p := endswith("", "")'), true);
  assert.equal(value('p := startswith("ab", "abc")'), false);
  assert.equal(value('p := endswith("😀x😀", "😀")'), true);
  assert.equal(value('p if { startswith(input.s, "/") }', { input: '{"s": "/etc/hosts"}' }), true);
});

test('startswith / endswith: operand errors, OPA wording', () => {
  const dyn = { input: '{"a": 1, "b": true}' };
  assert.equal(
    strictError('p := startswith(input.a, "x")', dyn),
    'eval_type_error: startswith: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := startswith("x", input.b)', dyn),
    'eval_type_error: startswith: operand 2 must be string but got boolean',
  );
  assert.equal(
    strictError('p := endswith(input.a, "x")', dyn),
    'eval_type_error: endswith: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := endswith("x", input.a)', dyn),
    'eval_type_error: endswith: operand 2 must be string but got number',
  );
  assert.equal(run('p := startswith(input.a, "x")', dyn), '[]');
});

test('strings.any_prefix_match: arrays, single strings, sets, empties', () => {
  const q = 'p := strings.any_prefix_match(input.strings, input.prefixes)';
  const t = (input) => value(q, { input: JSON.stringify(input) });
  assert.equal(t({ strings: ['a/b/c', 'e/f/g'], prefixes: ['a/', 'd/'] }), true);
  assert.equal(t({ strings: ['a/b/c', 'e/f/g'], prefixes: ['f/', 'd/'] }), false);
  assert.equal(t({ strings: [], prefixes: ['a/'] }), false);
  assert.equal(t({ strings: ['a/b/c'], prefixes: [] }), false);
  assert.equal(t({ strings: [], prefixes: [] }), false);
  assert.equal(t({ strings: 'a/b/c', prefixes: ['d/', 'a/'] }), true);
  assert.equal(t({ strings: ['a/b/c'], prefixes: 'a/' }), true);
  assert.equal(t({ strings: ['a/b/c', ''], prefixes: ['z/', ''] }), true);
  assert.equal(value('p := strings.any_prefix_match("a/b/c", {"d/", "a/"})'), true);
  assert.equal(value('p := strings.any_prefix_match({"a/b/c"}, {"d/"})'), false);
});

test('strings.any_suffix_match: arrays, single strings, sets, empties', () => {
  const q = 'p := strings.any_suffix_match(input.strings, input.suffixes)';
  const t = (input) => value(q, { input: JSON.stringify(input) });
  assert.equal(t({ strings: ['a/b/c', 'e/f/g'], suffixes: ['/c', '/a'] }), true);
  assert.equal(t({ strings: ['a/b/c', 'e/f/g'], suffixes: ['/f', '/a'] }), false);
  assert.equal(t({ strings: [], suffixes: ['/c'] }), false);
  assert.equal(t({ strings: ['a/b/c'], suffixes: [] }), false);
  assert.equal(t({ strings: 'a/b/c', suffixes: ['/c', '/a'] }), true);
  assert.equal(t({ strings: ['a/b/c'], suffixes: '' }), true);
  assert.equal(value('p := strings.any_suffix_match("a/b/c", {"/c", "/a"})'), true);
  assert.equal(value('p := strings.any_suffix_match({"a/b/c"}, {"/a"})'), false);
});

test('any_*_match: operand type errors, OPA wording', () => {
  const dyn = { input: '{"a": 1, "o": {"k": 1}, "n": null}' };
  assert.equal(
    strictError('p := strings.any_prefix_match(input.a, ["x"])', dyn),
    'eval_type_error: strings.any_prefix_match: operand 1 must be one of {string, set, array} but got number',
  );
  assert.equal(
    strictError('p := strings.any_prefix_match(["x"], input.o)', dyn),
    'eval_type_error: strings.any_prefix_match: operand 2 must be one of {string, set, array} but got object',
  );
  assert.equal(
    strictError('p := strings.any_suffix_match(input.n, [])', dyn),
    'eval_type_error: strings.any_suffix_match: operand 1 must be one of {string, set, array} but got null',
  );
  assert.equal(
    strictError('p := strings.any_suffix_match([], input.a)', dyn),
    'eval_type_error: strings.any_suffix_match: operand 2 must be one of {string, set, array} but got number',
  );
});

test('any_*_match: element errors, validated fully before matching', () => {
  const dyn = { input: '{"bad": [1, 2], "mixed": ["a/b", 1], "late": ["a/", 1]}' };
  assert.equal(
    strictError('p := strings.any_prefix_match(input.bad, ["x"])', dyn),
    'eval_type_error: strings.any_prefix_match: operand 1 must be array of strings but got array containing number',
  );
  assert.equal(
    strictError('p := strings.any_prefix_match(input.mixed, ["a/"])', dyn),
    'eval_type_error: strings.any_prefix_match: operand 1 must be array of strings but got array containing number',
  );
  assert.equal(
    strictError('p := strings.any_prefix_match("a/b", input.late)', dyn),
    'eval_type_error: strings.any_prefix_match: operand 2 must be array of strings but got array containing number',
  );
  assert.equal(
    strictError('p := strings.any_suffix_match([], input.bad)', dyn),
    'eval_type_error: strings.any_suffix_match: operand 2 must be array of strings but got array containing number',
  );
  assert.equal(
    strictError('p := strings.any_prefix_match({input.x, "b"}, ["x"])', { input: '{"x": 1}' }),
    'eval_type_error: strings.any_prefix_match: operand 1 must be set of strings but got set containing number',
  );
  assert.equal(run('p := strings.any_prefix_match(input.mixed, ["a/"])', dyn), '[]');
});

test('undefined operands leave every call undefined in both modes', () => {
  for (const strict of [false, true]) {
    const opts = { input: '{}', strict };
    assert.equal(run('p := startswith(input.missing, "x")', opts), '[]');
    assert.equal(run('p := endswith("x", input.missing)', opts), '[]');
    assert.equal(run('p := strings.any_prefix_match(input.missing, ["x"])', opts), '[]');
    assert.equal(run('p := strings.any_suffix_match(["x"], input.missing)', opts), '[]');
  }
});
