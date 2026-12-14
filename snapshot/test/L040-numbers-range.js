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

test('numbers.range: ascending, descending, single point', () => {
  assert.deepEqual(q('numbers.range(-2, 3)'), [-2, -1, 0, 1, 2, 3]);
  assert.deepEqual(q('numbers.range(2, -3)'), [2, 1, 0, -1, -2, -3]);
  assert.deepEqual(q('numbers.range(5, 2)'), [5, 4, 3, 2]);
  assert.deepEqual(q('numbers.range(0, 0)'), [0]);
  assert.deepEqual(q('numbers.range(1, 1)'), [1]);
});

test('numbers.range: integer-valued forms qualify, exactly', () => {
  assert.deepEqual(q('numbers.range(1.0, 3)'), [1, 2, 3]);
  assert.deepEqual(q('numbers.range(1e3, 1002)'), [1000, 1001, 1002]);
  assert.deepEqual(q('numbers.range(0.0, -0.0)'), [0]);
  assert.equal(
    raw('numbers.range(49649733057, 49649733060)').includes('"x":[49649733057,49649733058,49649733059,49649733060]'),
    true,
  );
  assert.equal(raw('numbers.range(1e400, 1e400)').includes(`"x":[1${'0'.repeat(400)}]`), true);
});

test('numbers.range_step: ascending and descending by step', () => {
  assert.deepEqual(q('numbers.range_step(0, 10, 2)'), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(q('numbers.range_step(0, -10, 2)'), [0, -2, -4, -6, -8, -10]);
  assert.deepEqual(q('numbers.range_step(10, 3, 2)'), [10, 8, 6, 4]);
  assert.deepEqual(q('numbers.range_step(0, 10, 3)'), [0, 3, 6, 9]);
  assert.deepEqual(q('numbers.range_step(1024, 4096, 1024)'), [1024, 2048, 3072, 4096]);
});

test('numbers.range_step: end included only when landed on; oversize step yields [a]', () => {
  assert.deepEqual(q('numbers.range_step(2, 2, 2)'), [2]);
  assert.deepEqual(q('numbers.range_step(2, 5, 2)'), [2, 4]);
  assert.deepEqual(q('numbers.range_step(0, 10, 99999999999999999999)'), [0]);
  assert.deepEqual(q('numbers.range_step(0, 10, 2.0)'), [0, 2, 4, 6, 8, 10]);
});

test('in rules: range as a domain, relation form', () => {
  const rows = JSON.parse(rego({
    modules: ['package test\np contains x if { some x in numbers.range(1, 3) }'],
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rows[0].bindings.x, [1, 2, 3]);
  const rel = JSON.parse(rego({
    modules: ['package test\np := y if { numbers.range(-1, 1, y) }'],
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rel[0].bindings.x, [-1, 0, 1]);
});

test('operand errors: non-number operands, strict halts, non-strict undefined', () => {
  const inp = '{"v":"a"}';
  failure('numbers.range(input.v, 3)', inp, 'eval_type_error', 'numbers.range: operand 1 must be integer but got string');
  failure('numbers.range(1, input.v)', inp, 'eval_type_error', 'numbers.range: operand 2 must be integer but got string');
  failure('numbers.range_step(input.v, 3, 1)', inp, 'eval_type_error', 'numbers.range_step: operand 1 must be integer but got string');
  failure('numbers.range_step(1, 3, input.v)', inp, 'eval_type_error', 'numbers.range_step: operand 3 must be integer but got string');
});

test('operand errors: floating-point operands name the position', () => {
  const inp = '{"v":1.5}';
  failure('numbers.range(input.v, 3)', inp, 'eval_type_error', 'numbers.range: operand 1 must be integer number but got floating-point number');
  failure('numbers.range(1, input.v)', inp, 'eval_type_error', 'numbers.range: operand 2 must be integer number but got floating-point number');
  failure('numbers.range_step(1, input.v, 1)', inp, 'eval_type_error', 'numbers.range_step: operand 2 must be integer number but got floating-point number');
  failure('numbers.range_step(1, 3, input.v)', inp, 'eval_type_error', 'numbers.range_step: operand 3 must be integer number but got floating-point number');
});

test('range_step: non-positive step is the doubled-prefix builtin error, checked after operand types', () => {
  failure('numbers.range_step(0, 10, 0)', undefined, 'eval_builtin_error', 'numbers.range_step: numbers.range_step: step must be a positive integer');
  failure('numbers.range_step(0, 10, -2)', undefined, 'eval_builtin_error', 'numbers.range_step: numbers.range_step: step must be a positive integer');
  // A floating-point first operand wins over the bad step (position order).
  failure('numbers.range_step(input.v, 10, 0)', '{"v":1.5}', 'eval_type_error', 'numbers.range_step: operand 1 must be integer number but got floating-point number');
});
