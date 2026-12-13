import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

const KINDS = [
  ['null', 'null'],
  ['true', 'boolean'],
  ['false', 'boolean'],
  ['0', 'number'],
  ['-42.0', 'number'],
  ['100.1', 'number'],
  ['""', 'string'],
  ['"Hello"', 'string'],
  ['[]', 'array'],
  ['[1, 2, 3]', 'array'],
  ['{}', 'object'],
  ['{"a": 1}', 'object'],
  ['set()', 'set'],
  ['{1, 2, 3}', 'set'],
];

const PREDICATES = [
  ['is_array', 'array'],
  ['is_boolean', 'boolean'],
  ['is_null', 'null'],
  ['is_number', 'number'],
  ['is_object', 'object'],
  ['is_set', 'set'],
  ['is_string', 'string'],
];

test('type_name: every kind by its OPA name', () => {
  for (const [literal, name] of KINDS) {
    assert.equal(value(`p := type_name(${literal})`), name, literal);
    assert.equal(value(`p := x if { type_name(${literal}, x) }`), name, literal);
  }
});

test('is_*: output-argument form, true exactly for its own kind', () => {
  for (const [fn, kind] of PREDICATES) {
    for (const [literal, name] of KINDS) {
      assert.equal(value(`p := x if { ${fn}(${literal}, x) }`), name === kind, `${fn}(${literal})`);
    }
  }
});

test('is_*: statement form filters, as in the public examples', () => {
  assert.deepEqual(
    value('p contains x if { arr = [true, 1, "Hey"]; arr[_] = x; is_number(x) }'),
    [1],
  );
  assert.deepEqual(
    value('p contains x if { arr = [false, 1, "Hey"]; arr[_] = x; is_string(x) }'),
    ['Hey'],
  );
  assert.equal(value('p if { is_array([1, 2]) }'), true);
  assert.equal(value('p if { is_string("x") }'), true);
  assert.equal(run('p if { is_number("x") }'), '[]');
  assert.equal(run('p if { is_set([1, 2]) }'), '[]');
  assert.equal(run('p if { is_object("foo") }'), '[]');
});

test('is_*: near-miss kinds stay distinct', () => {
  assert.equal(value('p := is_array({1, 2, 3})'), false);
  assert.equal(value('p := is_set([1, 2, 3])'), false);
  assert.equal(value('p := is_object({1, 2})'), false);
  assert.equal(value('p := is_number(true)'), false);
  assert.equal(value('p := is_boolean(1)'), false);
  assert.equal(value('p := is_null(false)'), false);
  assert.equal(value('p := is_null(0)'), false);
  assert.equal(value('p := is_string(1)'), false);
});

test('dynamic (input) operands, plain and strict: no error, ever', () => {
  const inputs = ['null', 'true', '42', '"s"', '[1]', '{"a": 1}'];
  for (const input of inputs) {
    for (const strict of [false, true]) {
      assert.equal(typeof value('p := is_number(input.x)', { input: `{"x": ${input}}`, strict }), 'boolean');
      assert.equal(typeof value('p := type_name(input.x)', { input: `{"x": ${input}}`, strict }), 'string');
    }
  }
  assert.equal(value('p := type_name(input.x)', { input: '{"x": [1, 2]}' }), 'array');
  assert.equal(value('p := is_null(input.x)', { input: '{"x": null}' }), true);
});

test('undefined operand leaves the call undefined in both modes', () => {
  for (const strict of [false, true]) {
    assert.equal(run('p := is_number(input.missing)', { input: '{}', strict }), '[]');
    assert.equal(run('p := type_name(input.missing)', { input: '{}', strict }), '[]');
    assert.equal(run('p := x if { is_string(input.missing, x) }', { input: '{}', strict }), '[]');
  }
});
