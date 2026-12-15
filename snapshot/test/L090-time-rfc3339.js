import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { civilOf } from '../src/builtins/time-rfc3339.js';

const run = (rules, input = '{}', strict = true) => rego({
  modules: [`package test\n${rules}`], query: 'data.test.p = x', input, strict,
});

function check(expr, expected) {
  const result = run(`p := ${expr}`);
  assert.equal(/"x":([^,}]+)/.exec(result)?.[1], expected, expr);
}

test('epoch, offsets and fractions', () => {
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00Z")', '0');
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00+00:00")', '0');
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00-00:00")', '0');
  check('time.parse_rfc3339_ns("1970-01-01T01:00:00+01:00")', '0');
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00.5Z")', '500000000');
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00,5Z")', '500000000');
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00.000000001Z")', '1');
  check('time.parse_rfc3339_ns("1970-01-01T00:00:00.9999999999Z")', '999999999');
  check('time.parse_rfc3339_ns("1969-12-31T23:59:59.999999999Z")', '-1');
  check('time.parse_rfc3339_ns("2017-06-02T19:00:00-07:00")', '1496455200000000000');
  check('time.parse_rfc3339_ns("2017-01-01T0:00:00Z")', '1483228800000000000');
  check('time.parse_rfc3339_ns("2017-01-01T00:00:00+24:60")', '1483138800000000000');
  assert.match(run('p := x if { time.parse_rfc3339_ns("2016-02-29T12:00:00Z", x) }'),
    /"x":1456747200000000000}/);
});

test('the int64 extremes pass and one nanosecond past them fails', () => {
  check('time.parse_rfc3339_ns("1677-09-21T00:12:43.145224192Z")', '-9223372036854775808');
  check('time.parse_rfc3339_ns("2262-04-11T23:47:16.854775807Z")', '9223372036854775807');
  check('time.parse_rfc3339_ns("1677-09-21T00:12:43.145224192-00:01")', '-9223371976854775808');
  for (const text of ['1677-09-21T00:12:43.145224191Z', '1677-09-21T00:12:43.145224192+00:01',
    '2262-04-11T23:47:16.854775808Z', '0001-01-01T00:00:00Z', '9999-12-31T23:59:59Z']) {
    assert.throws(() => run(`p := time.parse_rfc3339_ns("${text}")`), (err) => {
      assert.deepEqual([err.name, err.code, err.message],
        ['RegoError', 'eval_builtin_error', 'time.parse_rfc3339_ns: time outside of valid range']);
      return true;
    }, text);
    assert.equal(run(`p := time.parse_rfc3339_ns("${text}")`, '{}', false), '[]', text);
  }
});

function fails(rules, input, code, message) {
  assert.throws(() => run(rules, input), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(rules, input, false), '[]');
}

test('strict parse errors carry Go\'s exact words', () => {
  const P = 'time.parse_rfc3339_ns: parsing time ';
  const L = ' as "2006-01-02T15:04:05Z07:00": cannot parse ';
  fails('p := time.parse_rfc3339_ns("bogus")', '{}', 'eval_builtin_error',
    `${P}"bogus"${L}"bogus" as "2006"`);
  fails('p := time.parse_rfc3339_ns("2017-01-01t00:00:00Z")', '{}', 'eval_builtin_error',
    `${P}"2017-01-01t00:00:00Z"${L}"t00:00:00Z" as "T"`);
  fails('p := time.parse_rfc3339_ns("2017-01-01T00:00:00z")', '{}', 'eval_builtin_error',
    `${P}"2017-01-01T00:00:00z"${L}"z" as "Z07:00"`);
  fails('p := time.parse_rfc3339_ns("2017-01-01T00:00:00+0700")', '{}', 'eval_builtin_error',
    `${P}"2017-01-01T00:00:00+0700"${L}"+0700" as "Z07:00"`);
  fails('p := time.parse_rfc3339_ns("2017-01-01T00:00:00+07:00:30")', '{}', 'eval_builtin_error',
    `${P}"2017-01-01T00:00:00+07:00:30": extra text: ":30"`);
  fails('p := time.parse_rfc3339_ns("2017-01-01T00:00:00Zjunk")', '{}', 'eval_builtin_error',
    `${P}"2017-01-01T00:00:00Zjunk": extra text: "junk"`);
});

test('strict range errors surface in Go\'s field order', () => {
  const P = 'time.parse_rfc3339_ns: parsing time ';
  const cases = [
    ['2017-13-32T25:61:61Z', 'month out of range'],
    ['2017-12-32T25:00:00Z', 'hour out of range'],
    ['2017-12-01T23:61:61Z', 'minute out of range'],
    ['2016-12-31T23:59:60Z', 'second out of range'],
    ['2017-01-01T00:00:00+07:99', 'time zone offset minute out of range'],
    ['2017-01-01T00:00:00+25:00', 'time zone offset hour out of range'],
    ['2017-02-29T00:00:00Z', 'day out of range'],
    ['1900-02-29T00:00:00Z', 'day out of range'],
    ['2017-02-29T00:00:00Zjunk', 'extra text: "junk"'],
  ];
  for (const [text, tail] of cases) {
    fails(`p := time.parse_rfc3339_ns("${text}")`, '{}', 'eval_builtin_error', `${P}"${text}": ${tail}`);
  }
  check('time.parse_rfc3339_ns("2000-02-29T00:00:00Z")', '951782400000000000');
  check('time.parse_rfc3339_ns("2017-01-01T00:00:00+00:60")', '1483225200000000000');
});

test('operand type errors and undefined operands', () => {
  for (const [x, type] of [[42, 'number'], [true, 'boolean'], [null, 'null'], [[1], 'array'], [{ a: 1 }, 'object']]) {
    fails('p := time.parse_rfc3339_ns(input.x)', JSON.stringify({ x }), 'eval_type_error',
      `time.parse_rfc3339_ns: operand 1 must be string but got ${type}`);
  }
  for (const strict of [true, false]) {
    assert.equal(run('p := time.parse_rfc3339_ns(input.missing)', '{}', strict), '[]');
  }
});

test('civilOf gives the UTC civil fields', () => {
  assert.deepEqual(civilOf(0n),
    { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0, nanos: 0, weekday: 4, yday: 1 });
  assert.deepEqual(civilOf(-1n),
    { year: 1969, month: 12, day: 31, hour: 23, minute: 59, second: 59, nanos: 999999999, weekday: 3, yday: 365 });
  assert.deepEqual(civilOf(951782400000000000n),
    { year: 2000, month: 2, day: 29, hour: 0, minute: 0, second: 0, nanos: 0, weekday: 2, yday: 60 });
  assert.deepEqual(civilOf(9223372036854775807n),
    { year: 2262, month: 4, day: 11, hour: 23, minute: 47, second: 16, nanos: 854775807, weekday: 5, yday: 101 });
  assert.deepEqual(civilOf(-9223372036854775808n),
    { year: 1677, month: 9, day: 21, hour: 0, minute: 12, second: 43, nanos: 145224192, weekday: 2, yday: 264 });
});
