import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const call2 = (fn, a, b, opts) =>
  value(`p := x if { ${fn}(input.a, input.b, x) }`, { input: JSON.stringify({ a, b }), ...opts });
const call1 = (fn, a, opts) =>
  value(`p := x if { ${fn}(input.a, x) }`, { input: JSON.stringify({ a }), ...opts });
const trim = (s, c) => call2('trim', s, c);
const trimL = (s, c) => call2('trim_left', s, c);
const trimR = (s, c) => call2('trim_right', s, c);
const trimPre = (s, p) => call2('trim_prefix', s, p);
const trimSuf = (s, p) => call2('trim_suffix', s, p);
const trimSpace = (s) => call1('trim_space', s);
const cp = (n) => String.fromCodePoint(n);
const wrap = (ch, mid = 'hello') => ch + mid + ch;

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const call2Failure = (fn, a, b, message) =>
  failure(`p := x if { ${fn}(input.a, input.b, x) }`, 'eval_type_error', message,
    { input: JSON.stringify({ a, b }) });
const call1Failure = (fn, a, message) =>
  failure(`p := x if { ${fn}(input.a, x) }`, 'eval_type_error', message,
    { input: JSON.stringify({ a }) });

test('trim: the public examples', () => {
  assert.equal(trim('how do you do?', 'h o'), 'w do you do?');
  assert.equal(trim('', '.'), '');
  assert.equal(trim('foo.bar...', '.'), 'foo.bar');
  assert.equal(trim('...foo.bar', '.'), 'foo.bar');
  assert.equal(trim('...foo.bar...', '.'), 'foo.bar');
  assert.equal(trim('...foo.bar...', '.fr'), 'oo.ba');
  assert.equal(trim('...foo.bar...', '.o'), 'foo.bar');
  assert.equal(trim('¡¡¡foo, bar!!!', '!¡'), 'foo, bar');
  assert.equal(trim('¡¡¡foo, bar!!!', 'i'), '¡¡¡foo, bar!!!');
  assert.equal(trimL('¡¡¡foo, bar!!!', '!¡'), 'foo, bar!!!');
  assert.equal(trimL('!!!foo, bar¡¡¡', '¡'), '!!!foo, bar¡¡¡');
  assert.equal(trimR('¡¡¡foo, bar!!!', '!¡'), '¡¡¡foo, bar');
  assert.equal(trimR('!!!foo, bar¡¡¡', '!'), '!!!foo, bar¡¡¡');
  assert.equal(trimPre('¡¡¡foo, bar!!!', '¡¡¡foo'), ', bar!!!');
  assert.equal(trimPre('¡¡¡foo, bar!!!', '¡¡¡bar'), '¡¡¡foo, bar!!!');
  assert.equal(trimSuf('¡¡¡foo, bar!!!', ', bar!!!'), '¡¡¡foo');
  assert.equal(trimSuf('¡¡¡foo, bar!!!', ', foo!!!'), '¡¡¡foo, bar!!!');
  assert.equal(trimSpace(' \t\n foo, bar \n\t\r\n'), 'foo, bar');
  assert.equal(trimSpace('foo, bar'), 'foo, bar');
});

test('trim: the cutset is a set of code points, not a literal affix', () => {
  assert.equal(trim('xyxhelloxyx', 'xy'), 'hello');
  assert.equal(trim('aAbBaA', 'aA'), 'bB');
  assert.equal(trim('aaa', 'a'), '');
  assert.equal(trim('', 'x'), '');
  assert.equal(trim('abc', ''), 'abc');
  assert.equal(trimL('xyxhello', 'xy'), 'hello');
  assert.equal(trimL('hello', 'xy'), 'hello');
  assert.equal(trimR('helloxyx', 'xy'), 'hello');
  assert.equal(trimR('hello', 'xy'), 'hello');
  // Interior cutset members are kept.
  assert.equal(trim('xaxbx', 'x'), 'axb');
});

test('trim: astral cutset members trim whole code points', () => {
  assert.equal(trim('🍩x🍩', '🍩'), 'x');
  assert.equal(trimL('🍩🍩hi', '🍩'), 'hi');
  assert.equal(trimR('hi🍩🍩', '🍩'), 'hi');
  assert.equal(trim('🍩a🍩b🍩', '🍩ab'), '');
  // A combining mark in the cutset trims as its own code point.
  assert.equal(trim(wrap(cp(0x301), 'x'), cp(0x301)), 'x');
});

test('trim_prefix / trim_suffix: a literal affix, removed at most once', () => {
  assert.equal(trimPre('hello world', 'hello '), 'world');
  assert.equal(trimPre('hello', 'hellox'), 'hello');
  assert.equal(trimPre('aaa', 'a'), 'aa');
  assert.equal(trimPre('abc', ''), 'abc');
  assert.equal(trimPre('', ''), '');
  assert.equal(trimPre('', 'a'), '');
  assert.equal(trimSuf('hello world', ' world'), 'hello');
  assert.equal(trimSuf('hello', 'xhello'), 'hello');
  assert.equal(trimSuf('aaa', 'a'), 'aa');
  assert.equal(trimSuf('abc', ''), 'abc');
  assert.equal(trimSuf('', ''), '');
  assert.equal(trimPre('🍩🍩hi', '🍩'), '🍩hi');
  assert.equal(trimSuf('hi🍩🍩', '🍩'), 'hi🍩');
});

test('trim_space: Go unicode.IsSpace, the measured White_Space table', () => {
  assert.equal(trimSpace('  hello  '), 'hello');
  assert.equal(trimSpace('\t\n\v\f\r hello \t\n\v\f\r'), 'hello');
  // Every code point OPA's trim_space removes, measured one by one.
  const spaces = [0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x85, 0xa0, 0x1680,
    0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008,
    0x2009, 0x200a, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000];
  for (const n of spaces) assert.equal(trimSpace(wrap(cp(n))), 'hello', `U+${n.toString(16)}`);
  assert.equal(trimSpace(''), '');
  assert.equal(trimSpace('   '), '');
  assert.equal(trimSpace('a b'), 'a b');
});

test('trim_space: code points Go does not count as space stay', () => {
  // U+001C-U+001F, U+200B (zero width space), U+FEFF and U+180E are not Go
  // spaces, even though JavaScript's own trim would remove U+FEFF.
  const notSpaces = [0x1c, 0x1d, 0x1e, 0x1f, 0x200b, 0xfeff, 0x180e, 0x61];
  for (const n of notSpaces) {
    assert.equal(trimSpace(wrap(cp(n))), wrap(cp(n)), `U+${n.toString(16)}`);
  }
});

test('trim family: every operand must be a string (strict error, plain undefined)', () => {
  const bads = [[42, 'number'], [1.5, 'number'], [true, 'boolean'], [null, 'null'], [[1], 'array'], [{ k: 1 }, 'object']];
  for (const fn of ['trim', 'trim_left', 'trim_right', 'trim_prefix', 'trim_suffix']) {
    for (const [bad, type] of bads) {
      call2Failure(fn, bad, 'x', `${fn}: operand 1 must be string but got ${type}`);
      call2Failure(fn, 'x', bad, `${fn}: operand 2 must be string but got ${type}`);
    }
  }
  for (const [bad, type] of bads) {
    call1Failure('trim_space', bad, `trim_space: operand 1 must be string but got ${type}`);
  }
});
