import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const call1 = (fn, a, opts) =>
  value(`p := x if { ${fn}(input.a, x) }`, { input: JSON.stringify({ a }), ...opts });
const lower = (s) => call1('lower', s);
const upper = (s) => call1('upper', s);
const reverse = (s) => value('p := strings.reverse(input.a)', { input: JSON.stringify({ a: s }) });
const cp = (n) => String.fromCodePoint(n);

function failure(source, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message],
      ['RegoError', 'eval_type_error', message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const call1Failure = (fn, a, message) =>
  failure(`p := x if { ${fn}(input.a, x) }`, message, { input: JSON.stringify({ a }) });

test('lower / upper: the public examples', () => {
  assert.equal(lower('AbCdEf'), 'abcdef');
  assert.equal(upper('AbCdEf'), 'ABCDEF');
  assert.equal(lower('Hello, World! 123'), 'hello, world! 123');
  assert.equal(upper('Hello, World! 123'), 'HELLO, WORLD! 123');
  assert.equal(lower(''), '');
  assert.equal(upper(''), '');
});

test('lower / upper: Go simple case mapping, no expansions', () => {
  // U+00DF has no simple uppercase mapping: it survives upper whole,
  // where JavaScript's full mapping would expand it to "SS".
  assert.equal(upper('ß'), 'ß');
  assert.equal(upper('straße'), 'STRAßE');
  assert.equal(lower('ß'), 'ß');
  assert.equal(upper('ẞ'), 'ẞ');
  assert.equal(lower('ẞ'), 'ß');
  // Ligatures are caseless under the simple map.
  assert.equal(upper('ﬀ'), 'ﬀ');
  assert.equal(upper('ﬆ'), 'ﬆ');
  assert.equal(upper('և'), 'և');
  assert.equal(upper('ǰ'), 'ǰ');
  assert.equal(upper(cp(0x390)), cp(0x390));
});

test('lower / upper: the measured exceptions to the native map', () => {
  // U+0130's simple lowercase mapping is plain "i" (the full mapping
  // JavaScript applies would append U+0307).
  assert.equal(lower('İ'), 'i');
  assert.equal(upper('İ'), 'İ');
  assert.equal(upper('ı'), 'I');
  assert.equal(lower('I'), 'i');
  // Greek ypogegrammeni smalls uppercase to the capital-with-ypogegrammeni
  // code point, not to a capital plus a separate iota.
  assert.equal(upper(cp(0x1f80)), cp(0x1f88));
  assert.equal(upper(cp(0x1f87)), cp(0x1f8f));
  assert.equal(upper(cp(0x1f90)), cp(0x1f98));
  assert.equal(upper(cp(0x1f97)), cp(0x1f9f));
  assert.equal(upper(cp(0x1fa0)), cp(0x1fa8));
  assert.equal(upper(cp(0x1fa7)), cp(0x1faf));
  assert.equal(upper(cp(0x1fb3)), cp(0x1fbc));
  assert.equal(upper(cp(0x1fc3)), cp(0x1fcc));
  assert.equal(upper(cp(0x1ff3)), cp(0x1ffc));
  assert.equal(lower(cp(0x1f88)), cp(0x1f80));
  assert.equal(upper(cp(0x1fbe)), cp(0x399));
});

test('lower: sigma is never word-final (no context sensitivity)', () => {
  assert.equal(lower('Σ'), 'σ');
  assert.equal(lower('ΟΣ'), 'οσ');
  assert.equal(lower('ΣΣ'), 'σσ');
  assert.equal(lower('ΟΣΑ'), 'οσα');
  assert.equal(upper('σ'), 'Σ');
  assert.equal(upper('ς'), 'Σ');
});

test('lower / upper: ordinary scripts and astral planes', () => {
  assert.equal(lower('ÀÉÎÕŰ'), 'àéîõű');
  assert.equal(upper('àéîõű'), 'ÀÉÎÕŰ');
  assert.equal(lower('ǅ'), 'ǆ');
  assert.equal(upper('ǆ'), 'Ǆ');
  assert.equal(lower('ᏸ'), 'ᏸ');
  assert.equal(upper('ꮰ'), 'Ꮰ');
  assert.equal(lower(cp(0x10400)), cp(0x10428));
  assert.equal(upper(cp(0x10428)), cp(0x10400));
  assert.equal(lower(cp(0x1c90) + cp(0x1c91)), 'აბ');
  assert.equal(upper('µ'), 'Μ');
  assert.equal(lower('K'), 'k');
  assert.equal(lower('Å'), 'å');
  assert.equal(upper('ſ'), 'S');
  assert.equal(lower('ＡＢＣ'), 'ａｂｃ');
});

test('strings.reverse: the public examples', () => {
  assert.equal(reverse('bar'), 'rab');
  assert.equal(reverse(''), '');
  assert.equal(reverse('1😀𝛾'), '𝛾😀1');
  assert.equal(reverse('2️⃣'), '⃣️2');
});

test('strings.reverse: pure code-point reversal, clusters are torn apart', () => {
  assert.equal(reverse('éx'), 'x́e');
  assert.equal(reverse('👨‍👩‍👧'), '👧‍👩‍👨');
  assert.equal(reverse('👍🏽!'), '!🏽👍');
  assert.equal(reverse('🇯🇵'), '🇵🇯');
  assert.equal(reverse('🇯🇵🇺🇸'), '🇸🇺🇵🇯');
  assert.equal(reverse('a\r\nb'), 'b\n\ra');
  assert.equal(reverse('hello'), 'olleh');
  assert.equal(reverse('🍩'), '🍩');
});

test('case-reverse family: the operand must be a string (strict error, plain undefined)', () => {
  const bads = [[42, 'number'], [1.5, 'number'], [true, 'boolean'], [null, 'null'], [[1], 'array'], [{ k: 1 }, 'object']];
  for (const [bad, type] of bads) {
    call1Failure('lower', bad, `lower: operand 1 must be string but got ${type}`);
    call1Failure('upper', bad, `upper: operand 1 must be string but got ${type}`);
  }
  for (const [bad, type] of bads) {
    failure('p := strings.reverse(input.a)',
      `strings.reverse: operand 1 must be string but got ${type}`,
      { input: JSON.stringify({ a: bad }) });
  }
});
