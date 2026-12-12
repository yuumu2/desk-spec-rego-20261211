import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { num } from '../src/core/number.js';
import { setOf } from '../src/core/value.js';
import { add, subtract, multiply, divide } from '../src/builtins/arith.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => JSON.parse(run(source, opts))[0].expressions[0].value;
const valueText = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? null : rows[0].expressions[0].value;
};

function builtinFailure(source, code, message) {
  assert.throws(() => run(source, { strict: true }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
}

test('integer + - * are exact at any size', () => {
  assert.equal(value('p := 9007199254740993 + 1'), 9007199254740994);
  assert.equal(run('p := 123456789123456789 * 987654321987654321'), '[{"expressions":[{"text":"data.test.p","value":121932631356500531347203169112635269}]}]');
  assert.equal(value('p := 1e100 + 1'), JSON.parse('10000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001'));
  assert.equal(value('p := 40 - 55'), -15);
  assert.equal(value('p := 2147483647 + 1'), 2147483648);
  assert.equal(value('p := 2.5 + 2.5'), 5);
  assert.equal(value('p := 100 / 8'), 12.5);
  assert.equal(value('p := 6 / 3'), 2);
});

test('remainder is truncated, in the dividend sign, and exact for big integers', () => {
  assert.equal(value('p := 7 % 4'), 3);
  assert.equal(value('p := -7 % 4'), -3);
  assert.equal(value('p := 7 % -4'), 3);
  assert.equal(value('p := -7 % -4'), -3);
  assert.equal(value('p := 5.0 % 2.0'), 1);
  assert.equal(value('p := 1e40 % 3'), 1);
  assert.equal(value('p := 10 % 18446744073709551616'), 10);
});

test('the float path prints the shortest 64-bit-mantissa text, as OPA does', () => {
  const cases = [
    ['1 / 3', '0.33333333333333333334'],
    ['2 / 3', '0.6666666666666666667'],
    ['100 / 7', '14.285714285714285714'],
    ['1 / 81', '0.012345679012345679012'],
    ['0.1 * 0.1', '0.010000000000000000001'],
    ['0.1 + 0.2', '0.3'],
    ['0.30000000000000004 * 1', '0.30000000000000004'],
    ['3.141592653589793238462643383279 + 0', '3.1415926535897932385'],
    ['1234567.8 + 0', '1.2345678e+06'],
    ['123456.7 + 0', '123456.7'],
    ['123456789.5 + 0', '1.234567895e+08'],
    ['1e15 + 0.5', '1.0000000000000005e+15'],
    ['0.000001 + 0', '1e-06'],
    ['0.0001 + 0', '0.0001'],
    ['0.0000123 + 0', '1.23e-05'],
    ['1e30 + 0.5', '1000000000000000000000000000000'],
    ['0 / -1', '-0'],
    ['0 / 5', '0'],
    ['0.0 * -1', '0'],
  ];
  for (const [expr, text] of cases) {
    const rows = run(`p := ${expr}`);
    assert.equal(rows, `[{"expressions":[{"text":"data.test.p","value":${text}}]}]`, expr);
  }
});

test('div and rem errors are OPA words in strict mode and undefined otherwise', () => {
  builtinFailure('p := 1 / 0', 'eval_builtin_error', 'div: divide by zero');
  builtinFailure('p := 1 / 0.0', 'eval_builtin_error', 'div: divide by zero');
  builtinFailure('p := 7 % 0', 'eval_builtin_error', 'rem: modulo by zero');
  builtinFailure('p := 1.1 % 1', 'eval_builtin_error', 'rem: modulo on floating-point number');
  builtinFailure('p := 1 % 0.5', 'eval_builtin_error', 'rem: modulo on floating-point number');
  builtinFailure('p := 1.1 % 0', 'eval_builtin_error', 'rem: modulo on floating-point number');
  assert.equal(run('p := 1 / 0'), '[]');
  assert.equal(run('p := 7 % 0'), '[]');
});

test('operand type errors name the operand, via input so no checker sees them', () => {
  const withInput = (expr, input) => () => run(`p := ${expr}`, { strict: true, input });
  assert.throws(withInput('input + 1', '"a"'), (e) => e.code === 'eval_type_error' && e.message === 'plus: operand 1 must be number but got string');
  assert.throws(withInput('1 - input', '"a"'), (e) => e.code === 'eval_type_error' && e.message === 'minus: operand 2 must be number but got string');
  assert.throws(withInput('input - 1', '"a"'), (e) => e.code === 'eval_type_error' && e.message === 'minus: operand 1 must be one of {number, set} but got string');
  assert.throws(() => run('p if { {1, 2} - 1 }', { strict: true }), (e) => e.code === 'eval_type_error' && e.message === 'minus: operand 2 must be set but got number');
  assert.throws(() => run('p if { 1 - {1, 2} }', { strict: true }), (e) => e.code === 'eval_type_error' && e.message === 'minus: operand 2 must be number but got set');
});

test('minus on two sets is set difference', () => {
  assert.deepEqual(valueText('p := {1, 2, 3} - {2}'), [1, 3]);
  assert.deepEqual(valueText('p := {1} - {1, 2}'), []);
  assert.deepEqual(valueText('p := s - {2} if { s := {1, 2, 3} }'), [1, 3]);
});

test('unary minus is minus(0, x)', () => {
  assert.equal(value('p := -input.x', { input: '{"x": 5}' }), -5);
  assert.equal(value('p := -input.x', { input: '{"x": 2.5}' }), -2.5);
  assert.equal(value('p := y if { x := 3; y := -x }'), -3);
});

test('the exports compute directly and throw the builtin errors', () => {
  assert.equal(add(num('2'), num('3')).text, '5');
  assert.equal(multiply(num('0.1'), num('0.1')).text, '0.010000000000000000001');
  assert.equal(divide(num('1'), num('3')).text, '0.33333333333333333334');
  assert.throws(() => divide(num('1'), num('0')), (e) => e.code === 'eval_builtin_error' && e.message === 'div: divide by zero');
  const diff = subtract(setOf([num('1'), num('2')]), setOf([num('2')]));
  assert.deepEqual(diff.values().map((v) => v.text), ['1']);
});
