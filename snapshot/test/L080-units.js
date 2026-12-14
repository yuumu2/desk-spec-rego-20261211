import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

// Numbers come back as their exact result text (JSON.parse with the source
// text of each number), so big values compare digit for digit.
const parseText = (text) => JSON.parse(text, (key, value, ctx) => (
  typeof value === 'number' && ctx !== undefined ? ctx.source : value
));
const run = (query, { input, strict = true } = {}) => rego({ query, input, strict });
const call = (fn, s, opts) => {
  const rows = parseText(run(`x = ${fn}(input.v)`, { input: JSON.stringify({ v: s }), ...opts }));
  return rows.length === 0 ? undefined : rows[0].bindings.x;
};
const parse = (s, opts) => call('units.parse', s, opts);
const parseBytes = (s, opts) => call('units.parse_bytes', s, opts);

function failure(fn, s, message) {
  assert.throws(
    () => call(fn, s),
    (error) => {
      assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'eval_builtin_error', message]);
      return true;
    },
  );
  assert.equal(call(fn, s, { strict: false }), undefined);
}
const parseFailure = (s, detail) => failure('units.parse', s, `units.parse: units.parse: ${detail}`);
const bytesFailure = (s, detail) => failure('units.parse_bytes', s, `units.parse_bytes: units.parse_bytes: ${detail}`);

test('units: the public examples', () => {
  assert.equal(parse('500m'), '0.5000000000');
  assert.equal(parse('1'), '1');
  assert.equal(parse('1K'), '1000');
  assert.equal(parse('1Ki'), '1024');
  assert.equal(parse('1.5Ki'), '1536');
  assert.equal(parseBytes('1KB'), '1000');
  assert.equal(parseBytes('1KiB'), '1024');
  assert.equal(parseBytes('1.5KiB'), '1536');
  assert.equal(parseBytes('"100TIB"'), '109951162777600');
  assert.equal(parseBytes('foo', { strict: false }), undefined);
});

test('units.parse: decimal and binary suffixes', () => {
  assert.equal(parse('2'), '2');
  assert.equal(parse('2k'), '2000');
  assert.equal(parse('2K'), '2000');
  assert.equal(parse('2M'), '2000000');
  assert.equal(parse('2g'), '2000000000');
  assert.equal(parse('2G'), '2000000000');
  assert.equal(parse('2t'), '2000000000000');
  assert.equal(parse('2T'), '2000000000000');
  assert.equal(parse('2p'), '2000000000000000');
  assert.equal(parse('2P'), '2000000000000000');
  assert.equal(parse('2e'), '2000000000000000000');
  assert.equal(parse('2E'), '2000000000000000000');
  assert.equal(parse('2Ki'), '2048');
  assert.equal(parse('2Mi'), '2097152');
  assert.equal(parse('2Gi'), '2147483648');
  assert.equal(parse('2Ti'), '2199023255552');
  assert.equal(parse('2Pi'), '2251799813685248');
  assert.equal(parse('2Ei'), '2305843009213693952');
  assert.equal(parse('2ki'), '2048');
  assert.equal(parse('2mI'), '2097152');
  assert.equal(parse('2KI'), '2048');
  assert.equal(parse('3.5Gi'), '3758096384');
});

test('units.parse: m is milli, M is mega', () => {
  assert.equal(parse('1m'), '0.0010000000');
  assert.equal(parse('1M'), '1000000');
  assert.equal(parse('500m'), '0.5000000000');
  assert.equal(parse('-500m'), '-0.5000000000');
  assert.equal(parse('2Mi'), '2097152');
});

test('units.parse: the milli multiplier is the float64 0.001, exactly', () => {
  // float64(0.001) is 1152921504606847/2^60, not 1/1000: at 10^30 the gap shows.
  assert.equal(parse('1000m'), '1.0000000000');
  assert.equal(parse('1e30m'), '1000000000000000020816681711.7216851329');
  assert.equal(parse('9.99e30m'), '9990000000000000207958650300.0996344781');
});

test('units.parse: exact decimal arithmetic, ten-digit rounding half away from zero', () => {
  assert.equal(parse('0.1'), '0.1000000000');
  assert.equal(parse('0.00000000005'), '0.0000000001');
  assert.equal(parse('0.00000000015'), '0.0000000002');
  assert.equal(parse('0.00000000025'), '0.0000000003');
  assert.equal(parse('-0.00000000005'), '-0.0000000001');
  assert.equal(parse('0.99999999995'), '1.0000000000');
  assert.equal(parse('0.9999999999999999999999999K'), '1000.0000000000');
  assert.equal(parse('0.9999999999999999999999999Ki'), '1024.0000000000');
  assert.equal(parse('1.00000000005'), '1.0000000001');
  assert.equal(parse('-0.00000000001'), '-0.0000000000');
  assert.equal(parse('-0'), '0');
  assert.equal(parse('1.0'), '1');
  assert.equal(parse('123456789.123456789'), '123456789.1234567890');
  assert.equal(parse('9.99e30102K'), '999' + '0'.repeat(30103));
});

test('units.parse_bytes: decimal and binary suffixes, case folded', () => {
  assert.equal(parseBytes('2'), '2');
  assert.equal(parseBytes('2k'), '2000');
  assert.equal(parseBytes('2K'), '2000');
  assert.equal(parseBytes('2KB'), '2000');
  assert.equal(parseBytes('2kb'), '2000');
  assert.equal(parseBytes('2M'), '2000000');
  assert.equal(parseBytes('2MB'), '2000000');
  assert.equal(parseBytes('2G'), '2000000000');
  assert.equal(parseBytes('2T'), '2000000000000');
  assert.equal(parseBytes('2P'), '2000000000000000');
  assert.equal(parseBytes('2E'), '2000000000000000000');
  assert.equal(parseBytes('2Ki'), '2048');
  assert.equal(parseBytes('2KiB'), '2048');
  assert.equal(parseBytes('2KIB'), '2048');
  assert.equal(parseBytes('2MiB'), '2097152');
  assert.equal(parseBytes('2GiB'), '2147483648');
  assert.equal(parseBytes('2TiB'), '2199023255552');
  assert.equal(parseBytes('2PiB'), '2251799813685248');
  assert.equal(parseBytes('2EiB'), '2305843009213693952');
  assert.equal(parseBytes('3.5GiB'), '3758096384');
});

test('units.parse_bytes: precision-64 arithmetic, truncated toward zero', () => {
  assert.equal(parseBytes('1.9'), '1');
  assert.equal(parseBytes('-1.9'), '-1');
  assert.equal(parseBytes('1.999KiB'), '2046');
  assert.equal(parseBytes('1.1KiB'), '1126');
  assert.equal(parseBytes('0.9999999999999999999999999KiB'), '1024');
  assert.equal(parseBytes('0.9999999999999999999999999'), '1');
  assert.equal(parseBytes('999999999999999999999999999999'), '1000000000000000000024696061952');
  assert.equal(parseBytes('9.99e30'), '9990000000000000000251524022272');
  assert.equal(parseBytes('-0'), '0');
  assert.equal(parseBytes('2.5'), '2');
});

test('units: quotes are deleted first; parse_bytes lowercases; only U+0020 is a space', () => {
  assert.equal(parse('"1K"'), '1000');
  assert.equal(parse('1"K'), '1000');
  assert.equal(parse('1K"2', { strict: false }), undefined);
  assert.equal(parseBytes('1KB'), '1000');
  assert.equal(parseBytes('1kb'), '1000');
  parseFailure('1 K', 'spaces not allowed in resource strings');
  bytesFailure('1 KB', 'spaces not allowed in resource strings');
  parseFailure('1\tK', 'unit \tk not recognized');
  parseFailure("'1KB'", 'no amount provided');
});

test('units.parse: unrecognized suffixes and the byte-wise display name', () => {
  parseFailure('1KB', 'unit Kb not recognized');
  parseFailure('1KiB', 'unit Kib not recognized');
  parseFailure('1XYZ', 'unit Xyz not recognized');
  parseFailure('1xYZ', 'unit xyz not recognized');
  parseFailure('1kB', 'unit kb not recognized');
  parseFailure('1K2', 'unit K2 not recognized');
  parseFailure('12K34', 'unit K34 not recognized');
  parseFailure('1µ', 'unit �� not recognized');
  parseFailure('1B', 'unit B not recognized');
});

test('units.parse_bytes: unrecognized suffixes are named as they stand', () => {
  bytesFailure('1b', 'byte unit b not recognized');
  bytesFailure('1ZB', 'byte unit zb not recognized');
  bytesFailure('1ib', 'byte unit ib not recognized');
  bytesFailure('1kk', 'byte unit kk not recognized');
  bytesFailure('1µ', 'byte unit µ not recognized');
  bytesFailure('1KIBX', 'byte unit kibx not recognized');
});

test('units: no amount, and amounts that do not parse', () => {
  parseFailure('', 'no amount provided');
  parseFailure('foo', 'no amount provided');
  parseFailure('GB', 'no amount provided');
  bytesFailure('', 'no byte amount provided');
  bytesFailure('XYZ', 'no byte amount provided');
  parseFailure('.', 'could not parse amount to a number');
  parseFailure('-', 'could not parse amount to a number');
  parseFailure('1e+', 'could not parse amount to a number');
  parseFailure('1..2', 'could not parse amount to a number');
  parseFailure('1e3e5', 'could not parse amount to a number');
  parseFailure('1-2', 'could not parse amount to a number');
  bytesFailure('1.5.2', 'could not parse byte amount to a number');
  // A malformed amount with a bad suffix reports the suffix first.
  parseFailure('1.5.2XYZ', 'unit Xyz not recognized');
  parseFailure('1.5.2K', 'could not parse amount to a number');
  // The scanner stops before a suffix it cannot start.
  parseFailure('1ee3', 'unit ee3 not recognized');
  parseFailure('1e.3', 'unit e.3 not recognized');
});

test('units: exponent too large — raw fields, then the amount bound', () => {
  parseFailure('0e1000000', 'exponent too large');
  parseFailure('1e0001000000', 'exponent too large');
  parseFailure('0.0.0e1000000', 'exponent too large');
  parseFailure('e1000000', 'exponent too large');
  parseFailure('1e1000000XYZ', 'exponent too large');
  bytesFailure('0e1000000', 'exponent too large');
  assert.equal(parse('0e999999'), '0');
  // The precision-64 exponent of the amount itself must stay in [-100000, 100000].
  parseFailure('1e30103', 'exponent too large');
  parseFailure('5e-30104', 'exponent too large');
  parseFailure('5e-30104XYZ', 'exponent too large');
  parseFailure('9.9900209301438450794e30102', 'exponent too large');
  assert.equal(parse('5.005e-30104'), '0.0000000000');
  assert.equal(parse('6e-30104'), '0.0000000000');
});

test('units: the operand must be a string', () => {
  for (const [v, kind] of [[42, 'number'], [true, 'boolean'], [null, 'null'], [[1], 'array'], [{ a: 1 }, 'object']]) {
    assert.throws(
      () => call('units.parse', v),
      (error) => {
        assert.deepEqual(
          [error.name, error.code, error.message],
          ['RegoError', 'eval_type_error', `units.parse: operand 1 must be string but got ${kind}`],
        );
        return true;
      },
    );
  }
  assert.throws(
    () => call('units.parse_bytes', 42),
    (error) => {
      assert.deepEqual(
        [error.name, error.code, error.message],
        ['RegoError', 'eval_type_error', 'units.parse_bytes: operand 1 must be string but got number'],
      );
      return true;
    },
  );
});
