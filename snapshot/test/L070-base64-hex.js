import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { base64UrlDecode } from '../src/builtins/base64-hex.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const call = (fn, s, opts) => value(`p := x if { ${fn}(input.v, x) }`, { input: JSON.stringify({ v: s }), ...opts });
const enc = (s) => call('base64.encode', s);
const dec = (s) => call('base64.decode', s);
const valid = (s) => call('base64.is_valid', s);
const urlEnc = (s) => call('base64url.encode', s);
const urlEncNoPad = (s) => call('base64url.encode_no_pad', s);
const urlDec = (s) => call('base64url.decode', s);
const hexEnc = (s) => call('hex.encode', s);
const hexDec = (s) => call('hex.decode', s);

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const callFailure = (fn, s, code, message) => failure(`p := x if { ${fn}(input.v, x) }`,
  code, message, { input: JSON.stringify({ v: s }) });
const decFailure = (s, message) => callFailure('base64.decode', s, 'eval_builtin_error', message);
const urlDecFailure = (s, message) => callFailure('base64url.decode', s, 'eval_builtin_error', message);
const hexDecFailure = (s, message) => callFailure('hex.decode', s, 'eval_builtin_error', message);

test('base64: the public examples', () => {
  assert.equal(enc('hello'), 'aGVsbG8=');
  assert.equal(enc('there'), 'dGhlcmU=');
  assert.equal(dec('aGVsbG8='), 'hello');
  assert.equal(dec('dGhlcmU='), 'there');
  assert.equal(enc('subjects?_d'), 'c3ViamVjdHM/X2Q=');
  assert.equal(dec('c3ViamVjdHM/X2Q='), 'subjects?_d');
  assert.equal(valid('aGVsbG8='), true);
  assert.equal(valid("{'not':'base64'}"), false);
  assert.equal(valid('abc'), false);
  assert.equal(urlEnc('hello'), 'aGVsbG8=');
  assert.equal(urlDec('aGVsbG8='), 'hello');
  assert.equal(urlDec('aGVsbG8'), 'hello');
  assert.equal(urlEncNoPad('hello'), 'aGVsbG8');
  assert.equal(urlEncNoPad('there'), 'dGhlcmU');
  assert.equal(hexEnc('lorem ipsum'), '6c6f72656d20697073756d');
  assert.equal(hexDec('6c6f72656d20697073756d'), 'lorem ipsum');
  hexDecFailure('fghijkl', "hex.decode: encoding/hex: invalid byte: U+0067 'g'");
});

test('base64: UTF-8 bytes in strings, the empty string, round trips', () => {
  assert.equal(enc(''), '');
  assert.equal(dec(''), '');
  assert.equal(enc('あいう'), '44GC44GE44GG');
  assert.equal(dec('44GC44GE44GG'), 'あいう');
  assert.equal(enc('héllo 🍩'), 'aMOpbGxvIPCfjak=');
  assert.equal(dec(enc('héllo 🍩')), 'héllo 🍩');
  assert.equal(urlEnc('subjects?_d'), 'c3ViamVjdHM_X2Q=');
  assert.equal(urlEncNoPad('subjects?_d'), 'c3ViamVjdHM_X2Q');
  assert.equal(hexEnc('あ'), 'e38182');
  assert.equal(hexEnc(''), '');
  assert.equal(hexDec(''), '');
  // The bad-utf8 public example: the decoded bytes are 30 runes as Go counts them.
  assert.equal(value('p := count(base64.decode("2E84ZuPUd7zfvCZSNEchVpDEIj6PL7JfLpIqyxVG16k="))'), 30);
});

test('base64.decode: Go skips newlines, even inside a quantum and between the pads', () => {
  assert.equal(dec('aGVs\nbG8='), 'hello');
  assert.equal(dec('aGVsbG8=\r\n'), 'hello');
  assert.equal(dec('AA=\n='), '\x00');
  assert.equal(dec('\n'), '');
  assert.equal(valid('aGVs\nbG8='), true);
  assert.equal(valid('AA==\n'), true);
});

test('base64.decode: padding bits are not checked, the alphabets are distinct', () => {
  assert.equal(dec('Zh=='), 'f');
  assert.equal(dec('Zg=='), 'f');
  assert.equal(valid('Zh=='), true);
  assert.equal(valid('-_'), false);
  decFailure('-_', 'base64.decode: illegal base64 data at input byte 0');
  assert.equal(dec('+/8='), '��');
});

test('base64.decode: corrupt-input offsets are Go\'s', () => {
  decFailure('!', 'base64.decode: illegal base64 data at input byte 0');
  decFailure('aGV!', 'base64.decode: illegal base64 data at input byte 3');
  decFailure('aGVsbG8', 'base64.decode: illegal base64 data at input byte 4');
  decFailure('YQ', 'base64.decode: illegal base64 data at input byte 0');
  decFailure('YQ=', 'base64.decode: illegal base64 data at input byte 3');
  decFailure('AA=', 'base64.decode: illegal base64 data at input byte 3');
  decFailure('A=', 'base64.decode: illegal base64 data at input byte 1');
  decFailure('====', 'base64.decode: illegal base64 data at input byte 0');
  decFailure('AA=A', 'base64.decode: illegal base64 data at input byte 2');
  decFailure('AA=\nA', 'base64.decode: illegal base64 data at input byte 3');
  decFailure('YQ==YQ==', 'base64.decode: illegal base64 data at input byte 4');
  decFailure('AA==\nAA==', 'base64.decode: illegal base64 data at input byte 5');
  decFailure('AA== ', 'base64.decode: illegal base64 data at input byte 4');
  decFailure('AA\nA', 'base64.decode: illegal base64 data at input byte 1');
  decFailure('AAAAA', 'base64.decode: illegal base64 data at input byte 4');
});

test('base64.is_valid: StdEncoding only, and false for non-strings', () => {
  assert.equal(valid(''), true);
  assert.equal(valid('YQ=='), true);
  assert.equal(valid('YQ'), false);
  assert.equal(valid('aGVsbG8'), false);
  assert.equal(valid('===='), false);
  assert.equal(value('p := x if { base64.is_valid(input.v, x) }', { input: '{"v": 5}', strict: true }), false);
  assert.equal(value('p := x if { base64.is_valid(input.v, x) }', { input: '{"v": null}', strict: true }), false);
  assert.equal(value('p := x if { base64.is_valid(input.v, x) }', { input: '{"v": [1]}', strict: true }), false);
});

test('base64url.decode: padded and unpadded, OPA\'s length rule', () => {
  assert.equal(urlDec(''), '');
  assert.equal(urlDec('YQ'), 'a');
  assert.equal(urlDec('YQ=='), 'a');
  assert.equal(urlDec('abc'), 'i�');
  assert.equal(urlDec('----'), '���');
  assert.equal(urlDec('AAAA\nAA=='), '\x00\x00\x00\x00');
  urlDecFailure('Y', 'base64url.decode: illegal base64url string: Y');
  urlDecFailure('abcde', 'base64url.decode: illegal base64url string: abcde');
  urlDecFailure('aGVsbG8=\n', 'base64url.decode: illegal base64url string: aGVsbG8=\n');
  urlDecFailure('YQ==\n', 'base64url.decode: illegal base64url string: YQ==\n');
  urlDecFailure('AAAA\nAAAA', 'base64url.decode: illegal base64url string: AAAA\nAAAA');
});

test('base64url.decode: a trailing = goes to Go\'s decoder as it stands', () => {
  urlDecFailure('YQ=', 'base64url.decode: illegal base64 data at input byte 3');
  urlDecFailure('abcd=', 'base64url.decode: illegal base64 data at input byte 4');
  urlDecFailure('aGVsbG8==', 'base64url.decode: illegal base64 data at input byte 8');
  urlDecFailure('abcde====', 'base64url.decode: illegal base64 data at input byte 5');
  urlDecFailure('AAAAAA=', 'base64url.decode: illegal base64 data at input byte 7');
  urlDecFailure('AAAAA=', 'base64url.decode: illegal base64 data at input byte 5');
  urlDecFailure('ab=c', 'base64url.decode: illegal base64 data at input byte 2');
  urlDecFailure('aGVsbG8\n', 'base64url.decode: illegal base64 data at input byte 5');
  urlDecFailure('YQ==\n\n', 'base64url.decode: illegal base64 data at input byte 6');
  assert.equal(urlDec('YQ==\n\n\n\n'), 'a');
  assert.equal(urlDec('\nYQ=='), 'a');
});

test('hex.decode: Go\'s errors — invalid byte in %#U form, odd length last', () => {
  assert.equal(hexDec('6C6f'), 'lo');
  assert.equal(hexDec('0a0B'), '\n\x0b');
  hexDecFailure('abc', 'hex.decode: encoding/hex: odd length hex string');
  hexDecFailure('abg', "hex.decode: encoding/hex: invalid byte: U+0067 'g'");
  hexDecFailure('g', "hex.decode: encoding/hex: invalid byte: U+0067 'g'");
  hexDecFailure(' 0', "hex.decode: encoding/hex: invalid byte: U+0020 ' '");
  hexDecFailure('0\n', 'hex.decode: encoding/hex: invalid byte: U+000A');
  hexDecFailure('é0', "hex.decode: encoding/hex: invalid byte: U+00C3 'Ã'");
  hexDecFailure('0\x7f', 'hex.decode: encoding/hex: invalid byte: U+007F');
  hexDecFailure("0'", "hex.decode: encoding/hex: invalid byte: U+0027 '''");
  hexDecFailure('0\\', "hex.decode: encoding/hex: invalid byte: U+005C '\\'");
});

test('operand types: every builtin but is_valid raises the operand error', () => {
  for (const fn of ['base64.encode', 'base64.decode', 'base64url.encode',
    'base64url.encode_no_pad', 'base64url.decode', 'hex.encode', 'hex.decode']) {
    callFailure(fn, 5, 'eval_type_error', `${fn}: operand 1 must be string but got number`);
  }
  failure('p := x if { base64.encode(input.v, x) }', 'eval_type_error',
    'base64.encode: operand 1 must be string but got array', { input: '{"v": [1]}' });
  failure('p := x if { hex.decode(input.v, x) }', 'eval_type_error',
    'hex.decode: operand 1 must be string but got object', { input: '{"v": {"a": 1}}' });
});

test('base64UrlDecode export: bytes of the text, padded or not, or null', () => {
  assert.deepEqual([...base64UrlDecode('aGVsbG8=')], [104, 101, 108, 108, 111]);
  assert.deepEqual([...base64UrlDecode('aGVsbG8')], [104, 101, 108, 108, 111]);
  assert.deepEqual([...base64UrlDecode('')], []);
  assert.equal(base64UrlDecode('Y'), null);
  assert.equal(base64UrlDecode('a!'), null);
  assert.equal(base64UrlDecode('YQ='), null);
  assert.equal(base64UrlDecode(5), null);
  assert.ok(base64UrlDecode('YQ') instanceof Uint8Array);
});
