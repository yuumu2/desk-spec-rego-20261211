import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

function failure(source, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'eval_type_error', message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}

test('count: arrays — length, empty, nested elements count once each', () => {
  assert.equal(value('p := count([1, 2, 3, 4])'), 4);
  assert.equal(value('p := count([])'), 0);
  assert.equal(value('p := count([[1, 2], [3], []])'), 3);
  assert.equal(value('p := count([null, true, "x", {"a": 1}, {1, 2}])'), 5);
});

test('count: objects — number of keys, empty, non-string keys', () => {
  assert.equal(value('p := count({"a": 1, "b": 2})'), 2);
  assert.equal(value('p := count({})'), 0);
  assert.equal(value('p := count({[1, 2]: "x", {3}: "y", 4: "z"})'), 3);
  assert.equal(value('p := count({"a": {"b": {"c": 1}}})'), 1);
});

test('count: sets — size after dedup, empty set, composite elements', () => {
  assert.equal(value('p := count({1, 2, 2, 3, 3, 3})'), 3);
  assert.equal(value('p := count(set())'), 0);
  assert.equal(value('p := count({[1, 2], [2, 1], {"a": 1}, {1, 2}})'), 4);
  assert.equal(value('p := count({[1], [1], [2], [2], [2]})'), 2);
});

test('count: strings — ASCII and empty', () => {
  assert.equal(value('p := count("abcde")'), 5);
  assert.equal(value('p := count("")'), 0);
  assert.equal(value('p := count("a b\\tc\\n")'), 6);
});

test('count: strings are counted in code points, not UTF-16 units or bytes', () => {
  assert.equal(value('p := count("åäö")'), 3);
  assert.equal(value('p := count("日本語")'), 3);
  assert.equal(value('p := count("😀")'), 1);
  assert.equal(value('p := count("😀a")'), 2);
  assert.equal(value('p := count("a😀b")'), 3);
  assert.equal(value('p := count("𝄞𝄞")'), 2);
  assert.equal(value('p := count("𐮷野家")'), 3);
});

test('count: combining marks, flag pairs and ZWJ sequences count per code point', () => {
  assert.equal(value('p := count("é")'), 2);
  assert.equal(value('p := count("🇯🇵")'), 2);
  assert.equal(value('p := count("👨‍👩‍👧")'), 5);
  assert.deepEqual(value('p := [count("😀"), count("😀a"), count("日本語"), count("héllo")]'), [1, 2, 3, 5]);
});

test('count: dynamic values from input keep their own semantics', () => {
  assert.equal(value('p := count(input.x)', { input: '{"x": [1, 2, 3]}' }), 3);
  assert.equal(value('p := count(input.x)', { input: '{"x": {"a": 1, "b": 2, "c": 3}}' }), 3);
  assert.equal(value('p := count(input.x)', { input: '{"x": "😀😀ab"}' }), 4);
  assert.equal(value('p := count(input.x)', { input: '{"x": ""}' }), 0);
});

test('count: output-argument form, as the public examples call count', () => {
  assert.equal(value('p := x if { count([1, 2, 3], x) }'), 3);
  assert.equal(value('p := x if { count("abcde", x) }'), 5);
  assert.equal(value('p := x if { count({"a": 1}, x) }'), 1);
});

test('count: composes — nested calls, arithmetic, rule values', () => {
  assert.equal(value('p := count("abcd") + count([1])'), 5);
  assert.equal(value('p := count([count("ab"), count({1, 2, 3})])'), 2);
  assert.equal(value('q := [10, 20, 30]\np := count(q)'), 3);
  assert.equal(value('q := {"a": 1, "b": 2}\np := count(q)'), 2);
});

test('count: an undefined operand leaves the call undefined in both modes', () => {
  assert.equal(run('p := count(input.missing)', { input: '{"x": 1}' }), '[]');
  assert.equal(run('p := count(input.missing)', { input: '{"x": 1}', strict: true }), '[]');
  assert.equal(run('p := count(input.obj.missing)', { input: '{"obj": {"a": 1}}', strict: true }), '[]');
});

test('count: bad operands are OPA operand errors (strict) and undefined (non-strict)', () => {
  const msg = (t) => `count: operand 1 must be one of {array, object, set, string} but got ${t}`;
  failure('p := count(input.x)', msg('null'), { input: '{"x": null}' });
  failure('p := count(input.x)', msg('number'), { input: '{"x": 42}' });
  failure('p := count(input.x)', msg('number'), { input: '{"x": 1.5}' });
  failure('p := count(input.x)', msg('boolean'), { input: '{"x": true}' });
  failure('p := count(input.x)', msg('boolean'), { input: '{"x": false}' });
});

test('count: the result is a plain number usable as an index and a bound', () => {
  assert.equal(value('p := [10, 20, 30][count("ab")]'), 30);
  assert.equal(value('p if { count({1, 2}) == 2 }'), true);
  assert.equal(value('p := count("𐮷") * 10 + count(set())'), 10);
});
