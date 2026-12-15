import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (rules, input = '{}', strict = true) => rego({
  modules: [`package test\n${rules}`], query: 'data.test.p = x', input, strict,
});

function check(expr, expected) {
  const result = run(`p := ${expr}`);
  assert.equal(/"x":([^,}]+)/.exec(result)?.[1], expected, expr);
}

test('units, compounds, fractions and signs', () => {
  check('time.parse_duration_ns("1ns")', '1');
  check('time.parse_duration_ns("1us")', '1000');
  check('time.parse_duration_ns("1µs")', '1000');
  check('time.parse_duration_ns("1μs")', '1000');
  check('time.parse_duration_ns("1ms")', '1000000');
  check('time.parse_duration_ns("1s")', '1000000000');
  check('time.parse_duration_ns("1m")', '60000000000');
  check('time.parse_duration_ns("1h")', '3600000000000');
  check('time.parse_duration_ns("1d")', '86400000000000');
  check('time.parse_duration_ns("1w")', '604800000000000');
  check('time.parse_duration_ns("1y")', '31536000000000000');
  check('time.parse_duration_ns("1h30m")', '5400000000000');
  check('time.parse_duration_ns("1.5h")', '5400000000000');
  check('time.parse_duration_ns("-1h")', '-3600000000000');
  check('time.parse_duration_ns("+1h30m")', '5400000000000');
  check('time.parse_duration_ns("0")', '0');
  check('time.parse_duration_ns("-0")', '0');
  check('time.parse_duration_ns("0s")', '0');
  check('time.parse_duration_ns(".5s")', '500000000');
  check('time.parse_duration_ns("1.s")', '1000000000');
  check('time.parse_duration_ns("1h.5s")', '3600500000000');
  check('time.parse_duration_ns("2.5ns")', '2');
  check('time.parse_duration_ns("0.5ns")', '0');
  check('time.parse_duration_ns("1y1w1d1h1m1s1ms1us1ns")', '32230861001001001');
  assert.match(run('p := x if { time.parse_duration_ns("100ms", x) }'), /"x":100000000}/);
});

test('the fraction is Go\'s float64 computation, not exact arithmetic', () => {
  check('time.parse_duration_ns("0.999999999999999999999999999s")', '1000000000');
  check('time.parse_duration_ns("1.999999999999999999999999ns")', '2');
  check('time.parse_duration_ns("0.99999999999999999999y")', '31536000000000000');
  check('time.parse_duration_ns("0.123456789012345678901234567890s")', '123456789');
  check('time.parse_duration_ns("1.9999999999s")', '1999999999');
  check('time.parse_duration_ns("0.0000000001s")', '0');
});

test('the int64 extremes pass and one nanosecond past them fails', () => {
  check('time.parse_duration_ns("9223372036854775807ns")', '9223372036854775807');
  check('time.parse_duration_ns("-9223372036854775808ns")', '-9223372036854775808');
  check('time.parse_duration_ns("2562047h47m16.854775807s")', '9223372036854775807');
  check('time.parse_duration_ns("-2562047h47m16.854775808s")', '-9223372036854775808');
  check('time.parse_duration_ns("9223372036.854775807s")', '9223372036854775807');
  for (const text of ['9223372036854775808ns', '-9223372036854775809ns',
    '2562047h47m16.854775808s', '9223372036854775807ns1ns', '2562048h', '106752d',
    '15251w', '293y', '292y292y', '9223372036854775807us', '9999999999999999999ns']) {
    assert.throws(() => run(`p := time.parse_duration_ns("${text}")`), (err) => {
      assert.deepEqual([err.name, err.code, err.message],
        ['RegoError', 'eval_builtin_error', `time.parse_duration_ns: time: invalid duration "${text}"`]);
      return true;
    }, text);
    assert.equal(run(`p := time.parse_duration_ns("${text}")`, '{}', false), '[]', text);
  }
});

function fails(rules, input, code, message) {
  assert.throws(() => run(rules, input), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(rules, input, false), '[]');
}

test('strict errors carry Go\'s exact words', () => {
  const P = 'time.parse_duration_ns: time: ';
  fails('p := time.parse_duration_ns("")', '{}', 'eval_builtin_error', `${P}invalid duration ""`);
  fails('p := time.parse_duration_ns("-")', '{}', 'eval_builtin_error', `${P}invalid duration "-"`);
  fails('p := time.parse_duration_ns("bogus")', '{}', 'eval_builtin_error', `${P}invalid duration "bogus"`);
  fails('p := time.parse_duration_ns(".s")', '{}', 'eval_builtin_error', `${P}invalid duration ".s"`);
  fails('p := time.parse_duration_ns("1h.s")', '{}', 'eval_builtin_error', `${P}invalid duration "1h.s"`);
  fails('p := time.parse_duration_ns("1")', '{}', 'eval_builtin_error', `${P}missing unit in duration "1"`);
  fails('p := time.parse_duration_ns("00")', '{}', 'eval_builtin_error', `${P}missing unit in duration "00"`);
  fails('p := time.parse_duration_ns("1h2")', '{}', 'eval_builtin_error', `${P}missing unit in duration "1h2"`);
  fails('p := time.parse_duration_ns("1.5.5s")', '{}', 'eval_builtin_error', `${P}missing unit in duration "1.5.5s"`);
  fails('p := time.parse_duration_ns("1x")', '{}', 'eval_builtin_error', `${P}unknown unit "x" in duration "1x"`);
  fails('p := time.parse_duration_ns("1sec")', '{}', 'eval_builtin_error', `${P}unknown unit "sec" in duration "1sec"`);
  fails('p := time.parse_duration_ns("1h-30m")', '{}', 'eval_builtin_error', `${P}unknown unit "h-" in duration "1h-30m"`);
  fails('p := time.parse_duration_ns("1µ")', '{}', 'eval_builtin_error',
    `${P}unknown unit "\\xc2\\xb5" in duration "1\\xc2\\xb5"`);
});

test('error precedence: integer overflow, then unit, then the running total', () => {
  const P = 'time.parse_duration_ns: time: ';
  // The integer part past 2^63 is invalid before the unit is read.
  fails('p := time.parse_duration_ns("9223372036854775809x")', '{}', 'eval_builtin_error',
    `${P}invalid duration "9223372036854775809x"`);
  // Exactly 2^63 passes the integer check, so the unknown unit surfaces.
  fails('p := time.parse_duration_ns("9223372036854775808x")', '{}', 'eval_builtin_error',
    `${P}unknown unit "x" in duration "9223372036854775808x"`);
  // A known unit past 2^63/unit is invalid before later components are read.
  fails('p := time.parse_duration_ns("2562048h1x")', '{}', 'eval_builtin_error',
    `${P}invalid duration "2562048h1x"`);
  fails('p := time.parse_duration_ns("2562048x")', '{}', 'eval_builtin_error',
    `${P}unknown unit "x" in duration "2562048x"`);
  // The running total past 2^63 is invalid before later components are read,
  // but a fraction alone pushing the total to exactly 2^63 is only caught
  // by the final range check, so a later bad unit still surfaces first.
  fails('p := time.parse_duration_ns("292y292y1x")', '{}', 'eval_builtin_error',
    `${P}invalid duration "292y292y1x"`);
  fails('p := time.parse_duration_ns("9223372036.854775808s1x")', '{}', 'eval_builtin_error',
    `${P}unknown unit "x" in duration "9223372036.854775808s1x"`);
});

test('extended units are rewritten to hours through float64', () => {
  // ParseFloat(digits) * coefficient, printed shortest, then Go-parsed:
  // 0.3 * 24 is 7.199999999999999 in float64, one nanosecond under exact.
  check('time.parse_duration_ns("0.3d")', '25919999999999');
  check('time.parse_duration_ns("0.7d")', '60479999999999');
  check('time.parse_duration_ns("0.29d")', '25055999999999');
  check('time.parse_duration_ns("0.1d")', '8640000000000');
  check('time.parse_duration_ns("1.1d")', '95040000000000');
  check('time.parse_duration_ns("1d.5h")', '88200000000000');
  check('time.parse_duration_ns("1h1d")', '90000000000000');
  check('time.parse_duration_ns("1h2y")', '63075600000000000');
  check('time.parse_duration_ns("0.99999999999999999999y")', '31536000000000000');
});

test('extended-path errors: PEG failures and re-quoted Go errors', () => {
  const P = 'time.parse_duration_ns: time: ';
  // PEG grammar failures are invalid, quoted with %q (printable text kept).
  fails('p := time.parse_duration_ns("1d-30m")', '{}', 'eval_builtin_error', `${P}invalid duration "1d-30m"`);
  fails('p := time.parse_duration_ns("1dd")', '{}', 'eval_builtin_error', `${P}invalid duration "1dd"`);
  fails('p := time.parse_duration_ns("1d2")', '{}', 'eval_builtin_error', `${P}invalid duration "1d2"`);
  fails('p := time.parse_duration_ns("1.5.5d")', '{}', 'eval_builtin_error', `${P}invalid duration "1.5.5d"`);
  fails('p := time.parse_duration_ns("35-20y")', '{}', 'eval_builtin_error', `${P}invalid duration "35-20y"`);
  fails('p := time.parse_duration_ns("1µ1d")', '{}', 'eval_builtin_error', `${P}invalid duration "1µ1d"`);
  fails('p := time.parse_duration_ns("1d1μs")', '{}', 'eval_builtin_error', `${P}invalid duration "1d1μs"`);
  check('time.parse_duration_ns("1d1µs")', '86400000001000');
  // Go errors on the rewritten text keep their wording, re-quoted on the original.
  fails('p := time.parse_duration_ns("1d1x")', '{}', 'eval_builtin_error', `${P}unknown unit "x" in duration "1d1x"`);
  fails('p := time.parse_duration_ns("1.5y2.5x")', '{}', 'eval_builtin_error', `${P}unknown unit "x" in duration "1.5y2.5x"`);
  fails('p := time.parse_duration_ns("1d.5.5h")', '{}', 'eval_builtin_error', `${P}missing unit in duration "1d.5.5h"`);
  fails('p := time.parse_duration_ns("106752d")', '{}', 'eval_builtin_error', `${P}invalid duration "106752d"`);
});

test('operand type errors and undefined operands', () => {
  for (const [x, type] of [[42, 'number'], [true, 'boolean'], [null, 'null'], [[1], 'array'], [{ a: 1 }, 'object']]) {
    fails('p := time.parse_duration_ns(input.x)', JSON.stringify({ x }), 'eval_type_error',
      `time.parse_duration_ns: operand 1 must be string but got ${type}`);
  }
  for (const strict of [true, false]) {
    assert.equal(run('p := time.parse_duration_ns(input.missing)', '{}', strict), '[]');
  }
});
