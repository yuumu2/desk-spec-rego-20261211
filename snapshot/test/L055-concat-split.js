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

test('concat: arrays join in order, sets in value order', () => {
  assert.equal(value('p := concat("/", ["", "foo", "bar", "0", "baz"])'), '/foo/bar/0/baz');
  assert.equal(value('p := concat(",", {"b", "a", "c"})'), 'a,b,c');
  assert.equal(value('p := concat("-", [])'), '');
  assert.equal(value('p := concat("-", set())'), '');
  assert.equal(value('p := concat("-", ["only"])'), 'only');
  assert.equal(value('p := x if { concat("", ["f", "o", "o"], x) }'), 'foo');
});

test('concat: operand and element errors, OPA wording', () => {
  const dyn = { input: '{"a": 1, "b": ["x", 2], "c": "s"}' };
  assert.equal(
    strictError('p := concat(input.a, ["x"])', dyn),
    'eval_type_error: concat: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := concat(",", input.a)', dyn),
    'eval_type_error: concat: operand 2 must be one of {set, array} but got number',
  );
  assert.equal(
    strictError('p := concat(",", input.b)', dyn),
    'eval_type_error: concat: operand 2 must be array of strings but got array containing number',
  );
  assert.equal(
    strictError('p := concat(",", {input.a, "b"})', dyn),
    'eval_type_error: concat: operand 2 must be set of strings but got set containing number',
  );
  assert.equal(run('p := concat(",", input.b)', dyn), '[]');
});

test('split: Go strings.Split semantics', () => {
  assert.deepEqual(value('p := split("foo.bar.baz", ".")'), ['foo', 'bar', 'baz']);
  assert.deepEqual(value('p := split("a..b", ".")'), ['a', '', 'b']);
  assert.deepEqual(value('p := split("abc", "x")'), ['abc']);
  assert.deepEqual(value('p := split("", ".")'), ['']);
  assert.deepEqual(value('p := x if { split("foo.bar", ".", [x, "bar"]) }'), 'foo');
});

test('split: empty separator splits by code point', () => {
  assert.deepEqual(value('p := split("test", "")'), ['t', 'e', 's', 't']);
  assert.deepEqual(value('p := split("", "")'), []);
  assert.deepEqual(value('p := split("😀x", "")'), ['😀', 'x']);
  assert.deepEqual(value('p := split("a😀b😀c", "😀")'), ['a', 'b', 'c']);
});

test('split: operand errors, OPA wording', () => {
  const dyn = { input: '{"a": 1, "b": 2}' };
  assert.equal(
    strictError('p := split(input.a, ",")', dyn),
    'eval_type_error: split: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := split("x", input.b)', dyn),
    'eval_type_error: split: operand 2 must be string but got number',
  );
  assert.equal(run('p := split(input.a, ",")', dyn), '[]');
});

test('strings.split_n: positive n keeps the first n parts', () => {
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", 2)'), ['a', 'b']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", 1)'), ['a']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", 4)'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", 10)'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", 0)'), []);
  assert.deepEqual(value('p := strings.split_n("abc", ".", 2)'), ['abc']);
  assert.deepEqual(value('p := strings.split_n("", ".", 2)'), ['']);
});

test('strings.split_n: negative n keeps the last -n parts', () => {
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", -2)'), ['c', 'd']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", -1)'), ['d']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", -4)'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(value('p := strings.split_n("a.b.c.d", ".", -10)'), ['a', 'b', 'c', 'd']);
  assert.deepEqual(value('p := strings.split_n("", ".", -1)'), ['']);
});

test('strings.split_n: empty separator and empty subject', () => {
  assert.deepEqual(value('p := strings.split_n("abc", "", 2)'), ['a', 'b']);
  assert.deepEqual(value('p := strings.split_n("abc", "", -2)'), ['b', 'c']);
  assert.deepEqual(value('p := strings.split_n("", "", 2)'), []);
  assert.deepEqual(value('p := strings.split_n("", "", 0)'), []);
});

test('strings.split_n: operand and integer errors, OPA wording', () => {
  const dyn = { input: '{"a": 1, "b": 2, "n": "2"}' };
  assert.equal(
    strictError('p := strings.split_n(input.a, ".", 2)', dyn),
    'eval_type_error: strings.split_n: operand 1 must be string but got number',
  );
  assert.equal(
    strictError('p := strings.split_n("x", input.b, 2)', dyn),
    'eval_type_error: strings.split_n: operand 2 must be string but got number',
  );
  assert.equal(
    strictError('p := strings.split_n("x", ".", input.n)', dyn),
    'eval_type_error: strings.split_n: operand 3 must be number but got string',
  );
  assert.equal(
    strictError('p := strings.split_n("a.b.c", ".", 1.5)', {}),
    'eval_type_error: strings.split_n: operand 3 must be integer number but got floating-point number',
  );
  assert.deepEqual(value('p := strings.split_n("a.b", ".", 2.0)'), ['a', 'b']);
});

test('undefined operands leave every call undefined in both modes', () => {
  for (const strict of [false, true]) {
    const opts = { input: '{}', strict };
    assert.equal(run('p := concat(",", input.missing)', opts), '[]');
    assert.equal(run('p := split(input.missing, ",")', opts), '[]');
    assert.equal(run('p := strings.split_n("a.b", ".", input.missing)', opts), '[]');
  }
});
