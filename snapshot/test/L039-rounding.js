import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const q = (text, opts = {}) => {
  const rows = JSON.parse(rego({ query: `x = ${text}`, ...opts }));
  return rows.length === 0 ? undefined : rows[0].bindings.x;
};
const raw = (text) => rego({ query: `x = ${text}` });

function failure(call, message) {
  assert.throws(
    () => rego({ query: `x = ${call}`, input: '{"v":"a"}', strict: true }),
    (error) => {
      assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'eval_type_error', message]);
      return true;
    },
  );
  assert.equal(rego({ query: `x = ${call}`, input: '{"v":"a"}' }), '[]');
}

test('abs: sign cleared, integers and fractions', () => {
  assert.equal(q('abs(-10)'), 10);
  assert.equal(q('abs(10)'), 10);
  assert.equal(q('abs(-1.5)'), 1.5);
  assert.equal(q('abs(0)'), 0);
  assert.equal(q('abs(-0)'), 0);
  assert.equal(q('abs(-0.25)'), 0.25);
});

test('abs: the precision-64 float is what prints', () => {
  assert.equal(raw('abs(-1e30)').includes('"x":1000000000000000000000000000000'), true);
  assert.equal(raw('abs(-1.23456789012345678901234567890123456789)').includes('"x":1.234567890123456789'), true);
  assert.equal(raw('abs(-1.0)').includes('"x":1'), true);
  assert.equal(raw('abs(-100.50)').includes('"x":100.5'), true);
});

test('ceil: rounds toward +inf', () => {
  assert.equal(q('ceil(1.1)'), 2);
  assert.equal(q('ceil(1.5)'), 2);
  assert.equal(q('ceil(2)'), 2);
  assert.equal(q('ceil(-0.5)'), 0);
  assert.equal(q('ceil(-1.5)'), -1);
  assert.equal(q('ceil(1e-100)'), 1);
  assert.equal(q('ceil(1.0000000000000000001)'), 2);
});

test('floor: rounds toward -inf', () => {
  assert.equal(q('floor(1.9)'), 1);
  assert.equal(q('floor(2.5)'), 2);
  assert.equal(q('floor(2)'), 2);
  assert.equal(q('floor(-0.5)'), -1);
  assert.equal(q('floor(-1.5)'), -2);
  assert.equal(q('floor(-1.0000000000000000001)'), -2);
});

test('round: nearest, ties away from zero', () => {
  assert.equal(q('round(2.5)'), 3);
  assert.equal(q('round(3.5)'), 4);
  assert.equal(q('round(-2.5)'), -3);
  assert.equal(q('round(-0.5)'), -1);
  assert.equal(q('round(0.4)'), 0);
  assert.equal(q('round(-0.4)'), 0);
  assert.equal(q('round(0.4999999999999999999999999)'), 1);
});

test('ceil/floor/round: the integer is the precision-64 float exact value', () => {
  assert.equal(raw('round(1e30)').includes('"x":1000000000000000000024696061952'), true);
  assert.equal(
    raw('floor(1e100)').includes('"x":9999999999999999999669353532207342619498699019828496079271391541752018669482644324418977840117055488'),
    true,
  );
  assert.equal(q('ceil(9007199254740993.5)'), 9007199254740994);
  assert.equal(q('round(9007199254740992.5)'), 9007199254740993);
});

test('in rules: round over a division, abs as a call result', () => {
  const rows = JSON.parse(rego({
    modules: ['package test\np contains z if { data.a[i] = x; y = i / x; round(y, z) }'],
    data: '{"a":[1,2,3,4]}',
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rows[0].bindings.x, [0, 1]);
  assert.equal(value('p if { abs(-10, x); x = 10 }', { query: 'data.test.p = x' }), true);
});

test('operand errors: strict halts with eval_type_error, non-strict is undefined', () => {
  failure('abs(input.v)', 'abs: operand 1 must be number but got string');
  failure('ceil(input.v)', 'ceil: operand 1 must be number but got string');
  failure('floor(input.v)', 'floor: operand 1 must be number but got string');
  failure('round(input.v)', 'round: operand 1 must be number but got string');
});
