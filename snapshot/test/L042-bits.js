import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const q = (text, opts = {}) => {
  const rows = JSON.parse(rego({ query: `x = ${text}`, ...opts }));
  return rows.length === 0 ? undefined : rows[0].bindings.x;
};
const raw = (text) => rego({ query: `x = ${text}` });

function failure(call, input, code, message) {
  assert.throws(
    () => rego({ query: `x = ${call}`, input, strict: true }),
    (error) => {
      assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
      return true;
    },
  );
  assert.equal(rego({ query: `x = ${call}`, input }), '[]');
}

test('bits.and/or/xor: basic values, zero identities', () => {
  assert.equal(q('bits.and(7, 9)'), 1);
  assert.equal(q('bits.and(50, 0)'), 0);
  assert.equal(q('bits.or(7, 9)'), 15);
  assert.equal(q('bits.or(50, 0)'), 50);
  assert.equal(q('bits.xor(42, 3)'), 41);
  assert.equal(q('bits.xor(42, 42)'), 0);
});

test('bits.negate: ~x is -x - 1', () => {
  assert.equal(q('bits.negate(42)'), -43);
  assert.equal(q('bits.negate(0)'), -1);
  assert.equal(q('bits.negate(-1)'), 0);
  assert.equal(q('bits.negate(-43)'), 42);
});

test('bits.and/or/xor: negative operands are infinite two\'s complement', () => {
  assert.equal(q('bits.and(-1, 255)'), 255);
  assert.equal(q('bits.and(-8, 7)'), 0);
  assert.equal(q('bits.or(-8, 7)'), -1);
  assert.equal(q('bits.xor(-1, 255)'), -256);
  assert.equal(q('bits.xor(-8, 7)'), -1);
  assert.equal(q('bits.and(-16, -17)'), -32);
});

test('bits: integer-valued texts of any form are integers', () => {
  assert.equal(q('bits.and(7.0, 9)'), 1);
  assert.equal(q('bits.and(1e3, 7)'), 0);
  assert.equal(q('bits.and(100.0, 7)'), 4);
  assert.equal(q('bits.and(1.5e1, 7)'), 7);
  assert.equal(q('bits.negate(2.0)'), -3);
  assert.equal(q('bits.lsh(7, 1.0)'), 14);
  // A computed result prints in canonical integer text.
  assert.equal(raw('bits.and(7.0, 9)').includes('"x":1'), true);
});

test('bits: arbitrary precision beyond float64 and int64', () => {
  assert.equal(raw('bits.and(18446744073709551617, 340282366920938463463374607431768211457)').includes('"x":1'), true);
  assert.equal(raw('bits.or(18446744073709551616, 1)').includes('"x":18446744073709551617'), true);
  assert.equal(raw('bits.xor(340282366920938463463374607431768211457, 1)').includes('"x":340282366920938463463374607431768211456'), true);
  assert.equal(raw('bits.negate(18446744073709551617)').includes('"x":-18446744073709551618'), true);
  assert.equal(raw('bits.lsh(9223372036854775807, 1)').includes('"x":18446744073709551614'), true);
  assert.equal(raw('bits.lsh(1, 100)').includes('"x":1267650600228229401496703205376'), true);
});

test('bits.lsh/rsh: basic shifts', () => {
  assert.equal(q('bits.lsh(1, 3)'), 8);
  assert.equal(q('bits.lsh(1, 0)'), 1);
  assert.equal(q('bits.lsh(2147483647, 1)'), 4294967294);
  assert.equal(q('bits.lsh(-1, 3)'), -8);
  assert.equal(q('bits.rsh(8, 3)'), 1);
  assert.equal(q('bits.rsh(7, 1)'), 3);
  assert.equal(q('bits.rsh(1, 100)'), 0);
});

test('bits.rsh: arithmetic shift on negatives rounds toward negative infinity', () => {
  assert.equal(q('bits.rsh(-8, 1)'), -4);
  assert.equal(q('bits.rsh(-7, 1)'), -4);
  assert.equal(q('bits.rsh(-7, 3)'), -1);
  assert.equal(q('bits.rsh(-1, 100)'), -1);
  assert.equal(raw('bits.rsh(-1, 99999999999999999999)').includes('"x":-1'), true);
  assert.equal(q('bits.rsh(7, 99999999999999999999)'), 0);
});

test('bits.lsh/rsh: the shift count is taken modulo 2^64, as OPA\'s uint64 conversion does', () => {
  assert.equal(q('bits.lsh(1, 18446744073709551616)'), 1);
  assert.equal(q('bits.lsh(1, 18446744073709551617)'), 2);
  assert.equal(q('bits.rsh(8, 18446744073709551617)'), 4);
  assert.equal(q('bits.lsh(0, 99999999999999999999)'), 0);
});

test('bits: non-integer numbers are the floating-point type error, in position order', () => {
  failure('bits.and(7.2, 42)', undefined, 'eval_type_error', 'bits.and: operand 1 must be integer number but got floating-point number');
  failure('bits.and(7, 2.5)', undefined, 'eval_type_error', 'bits.and: operand 2 must be integer number but got floating-point number');
  failure('bits.negate(7.2)', undefined, 'eval_type_error', 'bits.negate: operand 1 must be integer number but got floating-point number');
  failure('bits.or(7.2, 42)', undefined, 'eval_type_error', 'bits.or: operand 1 must be integer number but got floating-point number');
  failure('bits.xor(42, 0.5)', undefined, 'eval_type_error', 'bits.xor: operand 2 must be integer number but got floating-point number');
  failure('bits.lsh(7.2, 42)', undefined, 'eval_type_error', 'bits.lsh: operand 1 must be integer number but got floating-point number');
  failure('bits.rsh(7.2, 42)', undefined, 'eval_type_error', 'bits.rsh: operand 1 must be integer number but got floating-point number');
});

test('bits: non-number operands must be integer, naming the actual type', () => {
  failure('bits.and(input.v, 9)', '{"v":"s"}', 'eval_type_error', 'bits.and: operand 1 must be integer but got string');
  failure('bits.and(7, input.v)', '{"v":"s"}', 'eval_type_error', 'bits.and: operand 2 must be integer but got string');
  failure('bits.negate(input.v)', '{"v":true}', 'eval_type_error', 'bits.negate: operand 1 must be integer but got boolean');
  failure('bits.rsh(input.v, 1)', '{"v":[1]}', 'eval_type_error', 'bits.rsh: operand 1 must be integer but got array');
  failure('bits.xor(input.v, 1)', '{"v":null}', 'eval_type_error', 'bits.xor: operand 1 must be integer but got null');
  // Operand 1 is checked fully before operand 2.
  failure('bits.and(input.a, input.b)', '{"a":7.2,"b":"s"}', 'eval_type_error', 'bits.and: operand 1 must be integer number but got floating-point number');
});

test('bits.lsh/rsh: negative shift counts are the unsigned-integer error', () => {
  failure('bits.lsh(7, -1)', undefined, 'eval_type_error', 'bits.lsh: operand 2 must be an unsigned integer number but got a negative integer');
  failure('bits.rsh(7, -1)', undefined, 'eval_type_error', 'bits.rsh: operand 2 must be an unsigned integer number but got a negative integer');
  failure('bits.lsh(7, -2.0)', undefined, 'eval_type_error', 'bits.lsh: operand 2 must be an unsigned integer number but got a negative integer');
  // A negative non-integer reports the floating-point error first.
  failure('bits.lsh(7, -2.5)', undefined, 'eval_type_error', 'bits.lsh: operand 2 must be integer number but got floating-point number');
  failure('bits.lsh(7, input.v)', '{"v":"s"}', 'eval_type_error', 'bits.lsh: operand 2 must be integer but got string');
});

test('bits in rules: relation form and computed operands', () => {
  const rows = JSON.parse(rego({
    modules: ['package test\np if { __local0__ = data.a[1]; bits.and(7, 9, __local0__) }'],
    data: '{"a":[0,1,2]}',
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rows[0].bindings.x, true);
  assert.equal(q('bits.lsh(1, 1 + 2)'), 8);
  assert.equal(q('bits.negate(bits.negate(5))'), 5);
});
