import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const f = (fmt, args) => value(`p := sprintf(${JSON.stringify(fmt)}, ${args})`);

test('sprintf: the public examples', () => {
  assert.equal(f('%x', '["日"]'), 'e697a5');
  assert.equal(f('%.1x', '["日"]'), 'e6');
  assert.equal(f('%.2x', '["é日"]'), 'c3a9');
  assert.equal(f('%.2X', '["éa"]'), 'C3A9');
  assert.equal(f('%.3s', '["日本語日"]'), '日本語');
  assert.equal(f('%5.1s|', '["日本"]'), '    日|');
  assert.equal(f('%s', '[123456789123456789123]'), '123456789123456789123');
  assert.equal(f('%s', '[1208925819614629174706175]'), '1208925819614629174706175');
  assert.equal(f('%f, %3.1f, %.3f', '[0.0, 100.0, 0.0]'), '0.000000, 100.0, 0.000');
  assert.equal(f('%f', '[1e2]'), '100.000000');
  assert.equal(f('hi', '[]'), 'hi');
  assert.equal(f('hi %s', '["there"]'), 'hi there');
  assert.equal(f('hi %02d', '[5]'), 'hi 05');
  assert.equal(f('hi %02X.%02X', '[127, 1]'), 'hi 7F.01');
  assert.equal(f('hi %.2f', '[3.1415]'), 'hi 3.14');
  assert.equal(f('hi %v', '[2e308]'), 'hi 2e308');
  assert.equal(f('hi %s', '[true]'), 'hi true');
  assert.equal(f('hi %v', '[["there", 5, 3.14]]'), 'hi ["there", 5, 3.14]');
});

test('sprintf: %v over every value kind', () => {
  assert.equal(f('%v', '[1]'), '1');
  assert.equal(f('%v', '[1.5]'), '1.5');
  assert.equal(f('%v', '[1.0]'), '1');
  assert.equal(f('%v', '[1e21]'), '1e+21');
  assert.equal(f('%v', '[1234567.0]'), '1.234567e+06');
  assert.equal(f('%v', '[0.00001]'), '1e-05');
  assert.equal(f('%v', '["hi"]'), 'hi');
  assert.equal(f('%v', '[true]'), 'true');
  assert.equal(f('%v', '[null]'), 'null');
  assert.equal(f('%v', '[[1, "a"]]'), '[1, "a"]');
  assert.equal(f('%v', '[{"a": 1}]'), '{"a": 1}');
  assert.equal(f('%v', '[{3, 1, 2}]'), '{1, 2, 3}');
  assert.equal(f('%v', '[set()]'), 'set()');
  assert.equal(f('%v', '[9223372036854775808]'), '9223372036854775808');
});

test('sprintf: number conversion (int64, big.Int, float64, string fallback)', () => {
  assert.equal(f('%z', '[42]'), '%!z(int64=42)');
  assert.equal(f('%z', '[42.0]'), '%!z(float64=42)');
  assert.equal(f('%z', '[1e3]'), '%!z(float64=1000)');
  assert.equal(f('%z', '[123456789123456789123]'), '%!z(big.Int=123456789123456789123)');
  assert.equal(f('%z', '[2e308]'), '%!z(string=2e308)');
  assert.equal(f('%z', '[1e-400]'), '%!z(float64=0)');
  assert.equal(f('%d', '[42.0]'), '%!d(float64=42)');
  assert.equal(f('%s', '[42]'), '%!s(int64=42)');
  assert.equal(f('%f', '[42]'), '%!f(int64=42)');
  assert.equal(f('%e', '[0]'), '%!e(int64=0)');
  assert.equal(f('%s', '[1.5]'), '%!s(float64=1.5)');
});

test('sprintf: integer verbs, flags, width and precision', () => {
  assert.equal(f('%d', '[-42]'), '-42');
  assert.equal(f('%5d|', '[42]'), '   42|');
  assert.equal(f('%-5d|', '[42]'), '42   |');
  assert.equal(f('%05d', '[-42]'), '-0042');
  assert.equal(f('%+d % d', '[42, 42]'), '+42  42');
  assert.equal(f('%.3d', '[-5]'), '-005');
  assert.equal(f('%08.3d', '[5]'), '     005');
  assert.equal(f('%.0d', '[0]'), '');
  assert.equal(f('%+.0d', '[0]'), '');
  assert.equal(f('%x %#x %X', '[255, 255, 255]'), 'ff 0xff FF');
  assert.equal(f('%o %#o %O', '[64, 64, 64]'), '100 0100 0o100');
  assert.equal(f('%b', '[5]'), '101');
  assert.equal(f('%#08x', '[255]'), '0x000000ff');
  assert.equal(f('%d', '[123456789123456789123]'), '123456789123456789123');
  assert.equal(f('%x', '[123456789123456789123]'), '6b14e9f9b0df36a83');
  assert.equal(f('%+d', '[123456789123456789123]'), '+123456789123456789123');
  assert.equal(f('%s', '[123456789123456789123]'), '123456789123456789123');
  assert.equal(f('%q', '[123456789123456789123]'), '%!q(big.Int=123456789123456789123)');
});

test('sprintf: floats, exact rounding and the g form', () => {
  assert.equal(f('%f', '[3.1415]'), '3.141500');
  assert.equal(f('%e', '[3.1415]'), '3.141500e+00');
  assert.equal(f('%E', '[0.00123]'), '1.230000E-03');
  assert.equal(f('%g', '[100000.5]'), '100000.5');
  assert.equal(f('%g', '[9999995.0]'), '9.999995e+06');
  assert.equal(f('%.0f', '[2.5]'), '2');
  assert.equal(f('%.0f', '[3.5]'), '4');
  assert.equal(f('%.0f', '[-2.5]'), '-2');
  assert.equal(f('%.1f', '[0.25]'), '0.2');
  assert.equal(f('%.20f', '[0.1]'), '0.10000000000000000555');
  assert.equal(f('%.17g', '[0.1]'), '0.10000000000000001');
  assert.equal(f('%.2g', '[1.005]'), '1');
  assert.equal(f('%#.3g', '[1.5]'), '1.50');
  assert.equal(f('%#g', '[1.5]'), '1.50000');
  assert.equal(f('%#g', '[100000.0]'), '100000.');
  assert.equal(f('%f', '[-0.0]'), '-0.000000');
  assert.equal(f('%5.2f|', '[3.1415]'), ' 3.14|');
  assert.equal(f('%08.2f', '[-3.1415]'), '-0003.14');
});

test('sprintf: hex floats and %b', () => {
  assert.equal(f('%x', '[1.5]'), '0x1.8p+00');
  assert.equal(f('%x', '[-1.5]'), '-0x1.8p+00');
  assert.equal(f('%x', '[0.0]'), '0x0p+00');
  assert.equal(f('%x', '[5e-324]'), '0x1p-1074');
  assert.equal(f('%.0x', '[1.5]'), '0x1p+01');
  assert.equal(f('%.3x', '[1.5]'), '0x1.800p+00');
  assert.equal(f('%#x', '[1.5]'), '0x1.8000p+00');
  assert.equal(f('%#x', '[0.1]'), '0x1.999999999999ap-04');
  assert.equal(f('%X', '[1.5]'), '0X1.8P+00');
  assert.equal(f('%b', '[1.5]'), '6755399441055744p-52');
  assert.equal(f('%b', '[0.0]'), '0p-1074');
});

test('sprintf: strings, quoting and byte hex', () => {
  assert.equal(f('%s', '["ab"]'), 'ab');
  assert.equal(f('%.1s', '["abc"]'), 'a');
  assert.equal(f('%05s', '["ab"]'), '000ab');
  assert.equal(f('%q', '["hi\\n"]'), '"hi\\n"');
  assert.equal(f('%q', '["é"]'), '"é"');
  assert.equal(f('%+q', '["é"]'), '"\\u00e9"');
  assert.equal(f('%#q', '["abc"]'), '`abc`');
  assert.equal(f('%#q', '["a\\nb"]'), '"a\\nb"');
  assert.equal(f('%#v', '["abc"]'), '"abc"');
  assert.equal(f('%#v', '[true]'), '"true"');
  assert.equal(f('%x', '["ab"]'), '6162');
  assert.equal(f('% x', '["ab"]'), '61 62');
  assert.equal(f('%#x', '["ab"]'), '0x6162');
  assert.equal(f('%#07x', '["ab"]'), '00x6162');
  assert.equal(f('%.0x', '["ab"]'), '');
  assert.equal(f('%s', '[[1, 2]]'), '[1, 2]');
  assert.equal(f('%s', '[null]'), 'null');
});

test('sprintf: characters and %U', () => {
  assert.equal(f('%c', '[65]'), 'A');
  assert.equal(f('%c', '[10]'), '\n');
  assert.equal(f('%c', '[-1]'), '\ufffd');
  assert.equal(f('%c', '[1114111]'), String.fromCodePoint(0x10ffff));
  assert.equal(f('%5c|', '[65]'), '    A|');
  assert.equal(f('%U', '[65]'), 'U+0041');
  assert.equal(f('%U', '[0]'), 'U+0000');
  assert.equal(f('%U', '[-1]'), 'U+FFFFFFFFFFFFFFFF');
  assert.equal(f('%#U', '[65]'), "U+0041 'A'");
  assert.equal(f('%q', '[65]'), "'A'");
  assert.equal(f('%q', '[42]'), "'*'");
  assert.equal(f('%q', '[-1]'), "'\ufffd'");
});

test('sprintf: bad verbs, missing and extra arguments', () => {
  assert.equal(f('%t', '[true]'), '%!t(string=true)');
  assert.equal(f('%t', '[1]'), '%!t(int64=1)');
  assert.equal(f('%d', '["x"]'), '%!d(string=x)');
  assert.equal(f('%5d', '["xy"]'), '%!d(string=   xy)');
  assert.equal(f('%z', '[1]'), '%!z(int64=1)');
  assert.equal(f('%+z', '[42]'), '%!z(int64=+42)');
  assert.equal(f('%v %v', '[1]'), '1 %!v(MISSING)');
  assert.equal(f('hi', '[1, 2]'), 'hi%!(EXTRA int64=1, int64=2)');
  assert.equal(f('%v', '[1, 2]'), '1%!(EXTRA int64=2)');
  assert.equal(
    f('hi', '["s", 1.5, 123456789123456789123]'),
    'hi%!(EXTRA string=s, float64=1.5, *big.Int=123456789123456789123)',
  );
  assert.equal(f('%[1]v', '[1, 2]'), '1');
  assert.equal(f('abc%', '[]'), 'abc%!(NOVERB)');
  assert.equal(f('%', '[]'), '%!(NOVERB)');
});

test('sprintf: argument indexing and star width/precision', () => {
  assert.equal(f('%[2]v %[1]v', '[1, 2]'), '2 1');
  assert.equal(f('%d %[1]d %d', '[10, 20]'), '10 10 20');
  assert.equal(f('%[2]d %d', '[10, 20]'), '20 %!d(MISSING)');
  assert.equal(f('%[3]v', '[1]'), '%!v(BADINDEX)');
  assert.equal(f('%[0]v', '[1]'), '%!v(BADINDEX)');
  assert.equal(f('%[x]v', '[1]'), '%!v(BADINDEX)');
  assert.equal(f('%*d', '[5, 42]'), '   42');
  assert.equal(f('%*d', '[-5, 42]'), '42   ');
  assert.equal(f('%.*f', '[2, 3.1415]'), '3.14');
  assert.equal(f('%*d', '["x", 42]'), '%!(BADWIDTH)42');
  assert.equal(f('%.*f', '["x", 3.14]'), '%!(BADPREC)3.140000');
  assert.equal(f('%.*f', '[-1, 3.1415]'), '%!(BADPREC)3.141500');
  assert.equal(f('%*d', '[1000001, 42]'), '%!(BADWIDTH)42');
  assert.equal(f('%[2]*[1]d', '[5, 42]'), ' '.repeat(41) + '5');
  assert.equal(f('%% %v', '[9]'), '% 9');
  assert.equal(f('%[1]%%x', '[9]'), '%9');
});

test('sprintf: %T and the big.Int struct dump of %w', () => {
  assert.equal(f('%T', '[42]'), 'int64');
  assert.equal(f('%T', '[1.5]'), 'float64');
  assert.equal(f('%T', '["s"]'), 'string');
  assert.equal(f('%T', '[true]'), 'string');
  assert.equal(f('%T', '[123456789123456789123]'), '*big.Int');
  assert.equal(
    f('%w', '[123456789123456789123]'),
    '%!w(*big.Int=&{false [12776324681199479427 6]})',
  );
  assert.equal(f('%w', '[1]'), '%!w(int64=1)');
});

test('sprintf: the relation form and strict mode agree', () => {
  assert.equal(value('p := x if { sprintf("hi %02d", [5], x) }'), 'hi 05');
  assert.equal(value('p := sprintf("%v", [2 / 3])', { strict: true }), '0.6666666666666666');
  assert.equal(value('p := sprintf("%s", [input.x])', { input: '{"x": "é"}' }), 'é');
});
