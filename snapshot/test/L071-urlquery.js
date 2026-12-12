import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}

test('urlquery.encode: the public examples, empty and escapes', () => {
  assert.equal(value('p := urlquery.encode("a=b+1")'), 'a%3Db%2B1');
  assert.equal(value('p := urlquery.encode("")'), '');
  assert.equal(value('p := urlquery.encode("a b")'), 'a+b');
  assert.equal(value('p := urlquery.encode(" ")'), '+');
});

test('urlquery.encode: unreserved bytes stand, everything else is %XX uppercase over UTF-8', () => {
  assert.equal(value('p := urlquery.encode("ABCabc019-_.~")'), 'ABCabc019-_.~');
  assert.equal(value('p := urlquery.encode("!*\'()")'), '%21%2A%27%28%29');
  assert.equal(value('p := urlquery.encode("%&=?#/@:;,")'), '%25%26%3D%3F%23%2F%40%3A%3B%2C');
  assert.equal(value('p := urlquery.encode("é")'), '%C3%A9');
  assert.equal(value('p := urlquery.encode("🍩")'), '%F0%9F%8D%A9');
  assert.equal(value('p := urlquery.encode("\\u0000\\n\\t")'), '%00%0A%09');
});

test('urlquery.decode: the public example, plus-as-space and hex of either case', () => {
  assert.equal(value('p := urlquery.decode("a%3Db%2B1")'), 'a=b+1');
  assert.equal(value('p := urlquery.decode("")'), '');
  assert.equal(value('p := urlquery.decode("+")'), ' ');
  assert.equal(value('p := urlquery.decode("a+b%20c")'), 'a b c');
  assert.equal(value('p := urlquery.decode("%2f%2F%4a%4A")'), '//JJ');
  assert.equal(value('p := urlquery.decode("%e3%81%82")'), 'あ');
});

test('urlquery.decode: invalid UTF-8 bytes read as U+FFFD, one byte at a time', () => {
  assert.equal(value('p := urlquery.decode("%ff")'), '�');
  assert.equal(value('p := urlquery.decode("%c3%28")'), '�(');
  assert.equal(value('p := urlquery.decode("%00")'), '\u0000');
});

test('urlquery.decode: a bad escape is a builtin error naming % and the up-to-two chars after it', () => {
  failure('p := x if { urlquery.decode(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode: invalid URL escape "%zz"', { input: '{"v": "%zz"}' });
  failure('p := x if { urlquery.decode(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode: invalid URL escape "%"', { input: '{"v": "a%"}' });
  failure('p := x if { urlquery.decode(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode: invalid URL escape "%2"', { input: '{"v": "a%2"}' });
  failure('p := x if { urlquery.decode(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode: invalid URL escape "%%3"', { input: '{"v": "%%32"}' });
  failure('p := x if { urlquery.decode(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode: invalid URL escape "%u1"', { input: '{"v": "%u1234"}' });
});

test('urlquery.encode_object: the public examples — empty, strings, escape, array, set', () => {
  assert.equal(value('p := urlquery.encode_object({})'), '');
  assert.equal(value('p := urlquery.encode_object({"a": "b", "c": "d"})'), 'a=b&c=d');
  assert.equal(value('p := urlquery.encode_object({"a": "c=b+1"})'), 'a=c%3Db%2B1');
  assert.equal(value('p := urlquery.encode_object({"a": ["b+1", "c+2"]})'), 'a=b%2B1&a=c%2B2');
  assert.equal(value('p := urlquery.encode_object({"a": {"b+1"}})'), 'a=b%2B1');
});

test('urlquery.encode_object: keys sorted in code point order, values in order, empties dropped', () => {
  assert.equal(value('p := urlquery.encode_object({"b": "2", "a": "1"})'), 'a=1&b=2');
  assert.equal(value('p := urlquery.encode_object({"a": "b", "A": "c", "0": "z"})'), '0=z&A=c&a=b');
  assert.equal(value('p := urlquery.encode_object({"a": []})'), '');
  assert.equal(value('p := urlquery.encode_object({"a": set()})'), '');
  assert.equal(value('p := urlquery.encode_object({"a": {"y", "x"}})'), 'a=x&a=y');
  assert.equal(value('p := urlquery.encode_object({"a b": "c d"})'), 'a+b=c+d');
  assert.equal(value('p := urlquery.encode_object({"": ""})'), '=');
});

test('urlquery.encode_object: non-string keys stand as their JSON text and collide in compare order', () => {
  assert.equal(value('p := x if { o := {input.k: "v"}; x := urlquery.encode_object(o) }',
    { input: '{"k": 1}' }), '1=v');
  assert.equal(value('p := x if { o := {input.k: "v"}; x := urlquery.encode_object(o) }',
    { input: '{"k": true}' }), 'true=v');
  assert.equal(value('p := x if { o := {input.k: "v"}; x := urlquery.encode_object(o) }',
    { input: '{"k": [1]}' }), '%5B1%5D=v');
  assert.equal(value('p := x if { o := {input.k: "v"}; x := urlquery.encode_object(o) }',
    { input: '{"k": {"a": 1}}' }), '%7B%22a%22%3A1%7D=v');
  assert.equal(value('p := urlquery.encode_object({1: "num", "1": "str"})'), '1=str');
});

test('urlquery.encode_object: a non-string-holding value is the values type error', () => {
  const message = 'urlquery.encode_object: operand 1 values must be string, array[string], or set[string]';
  failure('p := x if { urlquery.encode_object(input.v, x) }',
    'eval_type_error', message, { input: '{"v": {"a": 5}}' });
  failure('p := x if { urlquery.encode_object(input.v, x) }',
    'eval_type_error', message, { input: '{"v": {"a": ["x", 5]}}' });
  failure('p := x if { urlquery.encode_object(input.v, x) }',
    'eval_type_error', message, { input: '{"v": {"a": null}}' });
  failure('p := x if { urlquery.encode_object(input.v, x) }',
    'eval_type_error', message, { input: '{"v": {"a": {"b": 1}}}' });
});

test('urlquery.decode_object: the public examples — multiple, empty parameter, empty string', () => {
  assert.deepEqual(value('p := urlquery.decode_object("a=value_a1&b=value_b&a=value_a2")'),
    { a: ['value_a1', 'value_a2'], b: ['value_b'] });
  assert.deepEqual(value('p := urlquery.decode_object("a=value_a1&b")'),
    { a: ['value_a1'], b: [''] });
  assert.deepEqual(value('p := urlquery.decode_object("")'), {});
});

test('urlquery.decode_object: segments, first-= split, empty segments and accumulation', () => {
  assert.deepEqual(value('p := urlquery.decode_object("a=1&&b=2&")'), { a: ['1'], b: ['2'] });
  assert.deepEqual(value('p := urlquery.decode_object("a==b")'), { a: ['=b'] });
  assert.deepEqual(value('p := urlquery.decode_object("=v&=")'), { '': ['v', ''] });
  assert.deepEqual(value('p := urlquery.decode_object("a+b=c+d")'), { 'a b': ['c d'] });
  assert.deepEqual(value('p := urlquery.decode_object("a=%3B")'), { a: [';'] });
  assert.deepEqual(value('p := urlquery.decode_object("b=1&a=2&b=3")'), { a: ['2'], b: ['1', '3'] });
});

test('urlquery.decode_object: a raw semicolon fails first, ahead of any bad escape', () => {
  failure('p := x if { urlquery.decode_object(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode_object: invalid semicolon separator in query',
    { input: '{"v": "a=1;b=2"}' });
  failure('p := x if { urlquery.decode_object(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode_object: invalid semicolon separator in query',
    { input: '{"v": "a=%zz&b=2;"}' });
  failure('p := x if { urlquery.decode_object(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode_object: invalid URL escape "%zz"',
    { input: '{"v": "a=%zz&b=2"}' });
  failure('p := x if { urlquery.decode_object(input.v, x) }',
    'eval_builtin_error', 'urlquery.decode_object: invalid URL escape "%1"',
    { input: '{"v": "a=%1&b=%zz"}' });
});

test('urlquery: bad operand types are OPA operand errors (strict) and undefined (non-strict)', () => {
  failure('p := x if { urlquery.encode(input.v, x) }',
    'eval_type_error', 'urlquery.encode: operand 1 must be string but got number', { input: '{"v": 5}' });
  failure('p := x if { urlquery.decode(input.v, x) }',
    'eval_type_error', 'urlquery.decode: operand 1 must be string but got array', { input: '{"v": [1]}' });
  failure('p := x if { urlquery.encode_object(input.v, x) }',
    'eval_type_error', 'urlquery.encode_object: operand 1 must be object but got string', { input: '{"v": "x"}' });
  failure('p := x if { urlquery.decode_object(input.v, x) }',
    'eval_type_error', 'urlquery.decode_object: operand 1 must be string but got null', { input: '{"v": null}' });
});
