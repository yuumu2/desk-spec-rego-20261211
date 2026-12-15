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

test('to_number: numbers pass through, booleans and null become 1/0/0', () => {
  assert.equal(q('to_number(42)'), 42);
  assert.equal(q('to_number(100.1)'), 100.1);
  assert.equal(q('to_number(true)'), 1);
  assert.equal(q('to_number(false)'), 0);
  assert.equal(q('to_number(null)'), 0);
  // A number input keeps its text, exactly as OPA returns the term itself.
  assert.equal(raw('to_number(1.500)').includes('"x":1.500'), true);
});

test('to_number: strings keep their text verbatim', () => {
  assert.equal(q('to_number("-42.0")'), -42);
  assert.equal(raw('to_number("-42.0")').includes('"x":-42.0'), true);
  assert.equal(raw('to_number("1e3")').includes('"x":1e3'), true);
  assert.equal(raw('to_number("1.500")').includes('"x":1.500'), true);
  assert.equal(raw('to_number("-0")').includes('"x":-0'), true);
  assert.equal(raw('to_number("9007199254740993")').includes('"x":9007199254740993'), true);
  assert.equal(raw('to_number("1e-400")').includes('"x":1e-400'), true);
});

test('to_number: Go-only spellings return the exact value in canonical text', () => {
  assert.equal(q('to_number("+42")'), 42);
  assert.equal(q('to_number("01")'), 1);
  assert.equal(q('to_number("1.")'), 1);
  assert.equal(q('to_number(".5")'), 0.5);
  assert.equal(q('to_number("1_000")'), 1000);
  assert.equal(q('to_number("0x10p2")'), 64);
  assert.equal(q('to_number("0x1.8p1")'), 3);
});

test('to_number: bad strings are the ParseFloat builtin error, strict halts, non-strict undefined', () => {
  failure('to_number("broken")', undefined, 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing "broken": invalid syntax');
  failure('to_number("")', undefined, 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing "": invalid syntax');
  failure('to_number(" 42")', undefined, 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing " 42": invalid syntax');
  failure('to_number("0x10")', undefined, 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing "0x10": invalid syntax');
  failure('to_number("1e400")', undefined, 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing "1e400": value out of range');
  failure('to_number("-1e400")', undefined, 'eval_builtin_error', 'to_number: strconv.ParseFloat: parsing "-1e400": value out of range');
});

test('to_number: nan and infinity strings are the valid-number-string type error', () => {
  for (const s of ['nan', 'NaN', '-nan', 'inf', '-inf', 'Infinity', '-Infinity', 'iNf']) {
    failure(`to_number("${s}")`, undefined, 'eval_type_error', 'to_number: operand 1 must be valid number string but got string');
  }
});

test('to_number: composite operands name the allowed types', () => {
  failure('to_number(input.v)', '{"v":[1]}', 'eval_type_error', 'to_number: operand 1 must be one of {null, boolean, number, string} but got array');
  failure('to_number(input.v)', '{"v":{"a":1}}', 'eval_type_error', 'to_number: operand 1 must be one of {null, boolean, number, string} but got object');
});

test('to_number in rules: relation form against a data destination', () => {
  const rows = JSON.parse(rego({
    modules: ['package test\np if { __local0__ = data.a[2]; to_number("3", __local0__) }'],
    data: '{"a":[1,2,3,4]}',
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rows[0].bindings.x, true);
});

test('format_int: bases, truncation toward zero, signs', () => {
  assert.equal(q('format_int(255, 16)'), 'ff');
  assert.equal(q('format_int(255, 8)'), '377');
  assert.equal(q('format_int(255, 2)'), '11111111');
  assert.equal(q('format_int(-255, 16)'), '-ff');
  assert.equal(q('format_int(15.5, 16)'), 'f');
  assert.equal(q('format_int(15.9, 16)'), 'f');
  assert.equal(q('format_int(-15.5, 16)'), '-f');
  assert.equal(q('format_int(3.99, 10)'), '3');
  assert.equal(q('format_int(-3.99, 10)'), '-3');
  assert.equal(q('format_int(0, 10)'), '0');
  assert.equal(q('format_int(0.5, 10)'), '0');
  assert.equal(q('format_int(-0.5, 10)'), '0');
});

test('format_int: integer texts are exact at any size, in every base', () => {
  assert.equal(q('format_int(18446744073709551617, 10)'), '18446744073709551617');
  assert.equal(q('format_int(18446744073709551617, 16)'), '10000000000000001');
  assert.equal(q('format_int(18446744073709551617, 8)'), '2000000000000000000001');
  assert.equal(q('format_int(18446744073709551617, 2)'), '10000000000000000000000000000000000000000000000000000000000000001');
  assert.equal(q('format_int(-18446744073709551617, 10)'), '-18446744073709551617');
  assert.equal(q('format_int(340282366920938463463374607431768211457, 10)'), '340282366920938463463374607431768211457');
});

test('format_int: fraction/exponent texts go through the precision-64 float', () => {
  assert.equal(q('format_int(1e30, 10)'), '1000000000000000000024696061952');
  assert.equal(q('format_int(1000000000000000000000000000000, 10)'), '1000000000000000000000000000000');
  assert.equal(q('format_int(18446744073709551617.0, 10)'), '18446744073709551616');
  assert.equal(q('format_int(12345678901234567890.7, 10)'), '12345678901234567891');
  assert.equal(q('format_int(0.999999999999999999999999999999, 10)'), '1');
  assert.equal(q('format_int(2.999999999999999999999999999999, 10)'), '3');
});

test('format_int: operand errors in position order', () => {
  failure('format_int(input.v, 10)', '{"v":"255"}', 'eval_type_error', 'format_int: operand 1 must be number but got string');
  failure('format_int(255, input.v)', '{"v":"16"}', 'eval_type_error', 'format_int: operand 2 must be number but got string');
  failure('format_int(255, input.v)', '{"v":199}', 'eval_type_error', 'format_int: operand 2 must be one of {2, 8, 10, 16}');
  failure('format_int(255, input.v)', '{"v":16.0}', 'eval_type_error', 'format_int: operand 2 must be one of {2, 8, 10, 16}');
  failure('format_int(255, input.v)', '{"v":16.5}', 'eval_type_error', 'format_int: operand 2 must be one of {2, 8, 10, 16}');
  // Operand 1's type is checked before operand 2's value.
  failure('format_int(input.v, input.b)', '{"v":"x","b":199}', 'eval_type_error', 'format_int: operand 1 must be number but got string');
});

test('format_int in rules: computed base and relation form', () => {
  const rows = JSON.parse(rego({
    modules: ['package test\np := format_int(255, 8 + 8)'],
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rows[0].bindings.x, 'ff');
  const rel = JSON.parse(rego({
    modules: ['package test\np if { __local0__ = data.numbers[2]; format_int(3.1, 10, __local0__) }'],
    data: '{"numbers":["1","2","3","4"]}',
    query: 'data.test.p = x',
  }));
  assert.deepEqual(rel[0].bindings.x, true);
});
