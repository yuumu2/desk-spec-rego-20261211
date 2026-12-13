import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { digest } from '../src/builtins/hashes.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const call = (fn, s, opts) => value(`p := x if { ${fn}(input.v, x) }`, { input: JSON.stringify({ v: s }), ...opts });
const md5 = (s) => call('crypto.md5', s);
const sha1 = (s) => call('crypto.sha1', s);
const sha256 = (s) => call('crypto.sha256', s);

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const callFailure = (fn, v, code, message) => failure(`p := x if { ${fn}(input.v, x) }`,
  code, message, { input: JSON.stringify({ v }) });

test('hashes: the public examples', () => {
  assert.equal(md5('lorem ipsum'), '80a751fde577028640c419000e33eba6');
  assert.equal(sha1('lorem ipsum'), 'bfb7759a67daeb65410490b4d98bb9da7d1ea2ce');
  assert.equal(sha256('lorem ipsum'), '5e2bf57d3f40c4b6df69daf1936cb766f832374b4fc0259a7cbff06e2f70f269');
});

test('hashes: empty string and classic vectors', () => {
  assert.equal(md5(''), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(sha1(''), 'da39a3ee5e6b4b0d3255bfef95601890afd80709');
  assert.equal(sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(md5('abc'), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(sha1('abc'), 'a9993e364706816aba3e25717850c26c9cd0d89d');
  assert.equal(sha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(md5('The quick brown fox jumps over the lazy dog'), '9e107d9d372bb6826bd81d3542a419d6');
  assert.equal(sha1('The quick brown fox jumps over the lazy dog'), '2fd4e1c67a2d28fced849ee1bb76e7391b93eb12');
  assert.equal(sha256('The quick brown fox jumps over the lazy dog'), 'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592');
});

test('hashes: UTF-8 bytes of unicode strings', () => {
  assert.equal(md5('あいう'), 'df5c588826b00952db2ff6c8829cb086');
  assert.equal(sha1('あいう'), 'eb636ba7c320e00b3749ad404b7adc7609560dee');
  assert.equal(sha256('あいう'), '486da9b15cffbdea0966687981c51c0281c446681fdc22dad0b8fdca83e99f09');
  assert.equal(md5('héllo 🍩'), '254922bbb6b7c1f8f6bca74e75a04db4');
  assert.equal(sha256('héllo 🍩'), '4052e60afb7c4cbf439d4c8ddb81f0dd9dbc1237fb2b64bbdcf62aa73d23e3fa');
});

test('hashes: padding boundaries (55/56/64/65 and multi-block lengths)', () => {
  assert.equal(md5('x'.repeat(55)), '04364420e25c512fd958a70738aa8f72');
  assert.equal(md5('x'.repeat(56)), '668a72d5ba17f08e62dabcafad6db14b');
  assert.equal(md5('x'.repeat(64)), 'c1bb4f81d892b2d57947682aeb252456');
  assert.equal(md5('x'.repeat(65)), '1bc932052302d074bdec39795fe00cf6');
  assert.equal(sha1('x'.repeat(56)), '901305367c259952f4e7af8323f480d59f81335b');
  assert.equal(sha256('x'.repeat(56)), '04c26261370ee7541549d16dee320c723e3fd14671e66a099afe0a377c16888e');
  assert.equal(sha256('x'.repeat(128)), '24da1b81d0b16df6428eee73c69fcb2a93c76bc6df706f0c6670fe6bfe800464');
  // RFC 1321 / FIPS long-message vector: one million "a"s.
  const million = 'a'.repeat(1000000);
  assert.equal(md5(million), '7707d6ae4e027c70eea2a935c2296f21');
  assert.equal(sha1(million), '34aa973cd4c4daa4f61eeb2bdbad27316534016f');
  assert.equal(sha256(million), 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
});

test('hashes: control bytes hash by their UTF-8 bytes', () => {
  assert.equal(md5('\x00\x01\x02'), 'b95f67f61ebb03619622d798f45fc2d3');
  assert.equal(sha1('\x00\x01\x02'), '0c7a623fd2bbc05b06423be359e4021d36e721ad');
  assert.equal(sha256('\x00\x01\x02'), 'ae4b3280e56e2faf83f414a6e3dabe9d5fbe18976544c05fed121accb85b53fc');
});

test('hashes: output shape is lowercase hex of fixed length', () => {
  assert.match(md5('anything'), /^[0-9a-f]{32}$/);
  assert.match(sha1('anything'), /^[0-9a-f]{40}$/);
  assert.match(sha256('anything'), /^[0-9a-f]{64}$/);
});

test('hashes: operand type errors, strict raises and plain is undefined', () => {
  for (const fn of ['crypto.md5', 'crypto.sha1', 'crypto.sha256']) {
    callFailure(fn, 42, 'eval_type_error', `${fn}: operand 1 must be string but got number`);
    callFailure(fn, true, 'eval_type_error', `${fn}: operand 1 must be string but got boolean`);
    callFailure(fn, null, 'eval_type_error', `${fn}: operand 1 must be string but got null`);
    callFailure(fn, [1], 'eval_type_error', `${fn}: operand 1 must be string but got array`);
    callFailure(fn, { a: 1 }, 'eval_type_error', `${fn}: operand 1 must be string but got object`);
  }
});

test('hashes: digest() export returns the raw bytes', () => {
  assert.deepEqual([...digest('md5', new TextEncoder().encode('abc'))],
    [0x90, 0x01, 0x50, 0x98, 0x3c, 0xd2, 0x4f, 0xb0, 0xd6, 0x96, 0x3f, 0x7d, 0x28, 0xe1, 0x7f, 0x72]);
  assert.equal(digest('sha1', []).length, 20);
  assert.equal(digest('sha256', []).length, 32);
  assert.throws(() => digest('sha512', []), /unknown hash algorithm/);
});

test('hashes: strict mode agrees on valid strings', () => {
  assert.equal(call('crypto.md5', 'hello', { strict: true }), '5d41402abc4b2a76b9719d911017c592');
  assert.equal(call('crypto.sha1', 'hello', { strict: true }), 'aaf4c61ddcc5e8a2dabede0f3b482cd9aea9434d');
  assert.equal(call('crypto.sha256', 'hello', { strict: true }), '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824');
});

test('hashes: the three digests of one string differ', () => {
  const s = 'same input';
  assert.notEqual(md5(s), sha1(s));
  assert.notEqual(sha1(s), sha256(s));
  assert.notEqual(md5(s), sha256(s));
});

test('hashes: expression form (not just call form)', () => {
  assert.equal(value('p := crypto.sha256("abc")'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(value('p := crypto.md5("")'), 'd41d8cd98f00b204e9800998ecf8427e');
});
