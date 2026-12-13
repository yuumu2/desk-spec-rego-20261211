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

test('contains: plain substring tests, empty needle', () => {
  assert.equal(value('p := contains("fireplace", "repl")'), true);
  assert.equal(value('p := contains("abcdefgh", "defg")'), true);
  assert.equal(value('p := contains("abcdefgh", "ac")'), false);
  assert.equal(value('p := contains("abc", "")'), true);
  assert.equal(value('p := contains("", "")'), true);
  assert.equal(value('p := contains("", "x")'), false);
  assert.equal(value('p := contains("😀x😀", "😀")'), true);
  assert.equal(value('p if { contains(input.s, "repl") }', { input: '{"s": "fireplace"}' }), true);
});

test('indexof: first occurrence, code point indices, not found', () => {
  assert.equal(value('p := indexof("abcdefgh", "cde")'), 2);
  assert.equal(value('p := indexof("abcabcabcdefgh", "cde")'), 8);
  assert.equal(value('p := indexof("abcdefgh", "xyz")'), -1);
  assert.equal(value('p := indexof("μx", "x")'), 1);
  assert.equal(value('p := indexof("😀ab", "b")'), 2);
  assert.equal(value('p := indexof("🍧🍨🧁🍰🍮", "🍮")'), 4);
  assert.equal(value('p := indexof("skön var våren", "vår")'), 9);
  assert.equal(value('p := indexof("", "x")'), -1);
});

test('indexof / indexof_n: empty search string is an error', () => {
  assert.equal(
    strictError('p := indexof("abc", "")'),
    'eval_builtin_error: indexof: empty search character',
  );
  assert.equal(
    strictError('p := indexof("", "")'),
    'eval_builtin_error: indexof: empty search character',
  );
  assert.equal(
    strictError('p := indexof_n("abc", "")'),
    'eval_builtin_error: indexof_n: empty search character',
  );
  assert.equal(
    strictError('p := indexof_n("", "")'),
    'eval_builtin_error: indexof_n: empty search character',
  );
  assert.equal(run('p := indexof("abc", "")'), '[]');
  assert.equal(run('p := indexof_n("abc", "")'), '[]');
});

test('indexof_n: every occurrence, overlapping, unicode, no match', () => {
  assert.deepEqual(value('p := indexof_n("dogcat", "cat")'), [3]);
  assert.deepEqual(value('p := indexof_n("dogcatdogcat", "cat")'), [3, 9]);
  assert.deepEqual(value('p := indexof_n("dogcat", "rabbit")'), []);
  assert.deepEqual(value('p := indexof_n("😇😀😇😀😇😀", "😀")'), [1, 3, 5]);
  assert.deepEqual(value('p := indexof_n("aaaa", "aa")'), [0, 1, 2]);
  assert.deepEqual(value('p := indexof_n("aaaa", "a")'), [0, 1, 2, 3]);
  assert.deepEqual(value('p := indexof_n("", "a")'), []);
});

test('strings.count: non-overlapping counts and empty needle', () => {
  assert.equal(value('p := strings.count("cheese", "e")'), 3);
  assert.equal(value('p := strings.count("hello hello hello world", "hello")'), 3);
  assert.equal(value('p := strings.count("dummy", "x")'), 0);
  assert.equal(value('p := strings.count("dummy", "")'), 6);
  assert.equal(value('p := strings.count("", "")'), 1);
  assert.equal(value('p := strings.count("", "x")'), 0);
  assert.equal(value('p := strings.count("11111", "11")'), 2);
  assert.equal(value('p := strings.count("11111", "11111")'), 1);
  assert.equal(value('p := strings.count("aaaa", "aa")'), 2);
  assert.equal(value('p := strings.count("😀a😀", "😀")'), 2);
  assert.equal(value('p := strings.count("éé", "")'), 3);
});

test('operand errors, OPA wording, operand order before empty check', () => {
  const dyn = { input: '{"a": 1, "b": true, "n": null, "o": {"k": 1}, "arr": [1]}' };
  assert.equal(
    strictError('p := contains(input.a, "x")', dyn),
    'eval_type_error: contains: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := contains("x", input.b)', dyn),
    'eval_type_error: contains: operand 2 must be string but got boolean',
  );
  assert.equal(
    strictError('p := indexof(input.a, "x")', dyn),
    'eval_type_error: indexof: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := indexof("x", input.a)', dyn),
    'eval_type_error: indexof: operand 2 must be string but got number',
  );
  assert.equal(
    strictError('p := indexof(input.a, "")', dyn),
    'eval_type_error: indexof: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := indexof_n(input.n, "x")', dyn),
    'eval_type_error: indexof_n: operand 1 must be string but got null',
  );
  assert.equal(
    strictError('p := indexof_n("abc", input.b)', dyn),
    'eval_type_error: indexof_n: operand 2 must be string but got boolean',
  );
  assert.equal(
    strictError('p := strings.count(input.o, "x")', dyn),
    'eval_type_error: strings.count: operand 1 must be string but got object',
  );
  assert.equal(
    strictError('p := strings.count("x", input.arr)', dyn),
    'eval_type_error: strings.count: operand 2 must be string but got array',
  );
  assert.equal(run('p := contains(input.a, "x")', dyn), '[]');
});

test('undefined operands leave every call undefined in both modes', () => {
  for (const strict of [false, true]) {
    const opts = { input: '{}', strict };
    assert.equal(run('p := contains(input.missing, "x")', opts), '[]');
    assert.equal(run('p := indexof("x", input.missing)', opts), '[]');
    assert.equal(run('p := indexof_n(input.missing, "x")', opts), '[]');
    assert.equal(run('p := strings.count("x", input.missing)', opts), '[]');
  }
});
