import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};

test('json.marshal: the two public examples', () => {
  assert.equal(
    value('p := x if { json.marshal([{"foo": {1, 2, 3}}], x) }'),
    '[{"foo":[1,2,3]}]',
  );
  assert.equal(
    value('p := x if { json.marshal([1234500000 + 67890, 1e6 * 2, 1e109 / 1e100], x) }'),
    '[1234567890,2000000,1000000000]',
  );
});

test('json.marshal: scalars, arrays, empty containers', () => {
  assert.equal(value('p := json.marshal(null)'), 'null');
  assert.equal(value('p := json.marshal(true)'), 'true');
  assert.equal(value('p := json.marshal(false)'), 'false');
  assert.equal(value('p := json.marshal("hi")'), '"hi"');
  assert.equal(value('p := json.marshal([])'), '[]');
  assert.equal(value('p := json.marshal({})'), '{}');
  assert.equal(value('p := json.marshal(set())'), '[]');
  assert.equal(value('p := json.marshal([3, 1, 2])'), '[3,1,2]');
  assert.equal(value('p := json.marshal([1, [2, {"a": {5, 4}}]])'), '[1,[2,{"a":[4,5]}]]');
});

test('json.marshal: a number is written as its text, verbatim', () => {
  assert.equal(value('p := json.marshal(1.0)'), '1.0');
  assert.equal(value('p := json.marshal(1e6)'), '1e6');
  assert.equal(value('p := json.marshal(1E2)'), '1E2');
  assert.equal(value('p := json.marshal(1000000)'), '1000000');
  assert.equal(value('p := json.marshal(1e21)'), '1e21');
  assert.equal(value('p := json.marshal(0.00001)'), '0.00001');
  assert.equal(value('p := json.marshal(1.5e-7)'), '1.5e-7');
  assert.equal(value('p := json.marshal(-0)'), '-0');
  assert.equal(value('p := json.marshal(0.0000001)'), '0.0000001');
  assert.equal(
    value('p := json.marshal(1234567890123456789012345678901234567890)'),
    '1234567890123456789012345678901234567890',
  );
  assert.equal(value('p := json.marshal(input.x)', { input: '{"x": 1e+06}' }), '1e+06');
  assert.equal(value('p := json.marshal(input.x)', { input: '{"x": 1.500}' }), '1.500');
  assert.equal(value('p := json.marshal(input.x)', { input: '{"x": 1e999}' }), '1e999');
});

test('json.marshal: string escaping is Go encoding/json (HTML escaping on)', () => {
  assert.equal(value('p := json.marshal("<>&")'), '"\\u003c\\u003e\\u0026"');
  assert.equal(value('p := json.marshal("a/b")'), '"a/b"');
  assert.equal(value('p := json.marshal("q\\"bs\\\\")'), '"q\\"bs\\\\"');
  assert.equal(value('p := json.marshal("a\\nb\\tc\\rd\\be\\ff")'), '"a\\nb\\tc\\rd\\be\\ff"');
  assert.equal(value('p := json.marshal("\\u0001\\u001f\\u0007\\u000b")'), '"\\u0001\\u001f\\u0007\\u000b"');
  assert.equal(value('p := json.marshal("\\u007f")'), '"\u007f"');
  assert.equal(value('p := json.marshal("é😀")'), '"é😀"');
  assert.equal(value('p := json.marshal("\\u2028\\u2029")'), '"\\u2028\\u2029"');
});

test('json.marshal: a lone surrogate in the value is already U+FFFD, written raw', () => {
  assert.equal(value('p := json.marshal("\\ud800")'), '"�"');
  assert.equal(value('p := json.marshal("\\udc00a")'), '"�a"');
  assert.equal(value('p := json.marshal("\\ud800\\udc00")'), '"𐀀"');
});

test('json.marshal: sets become arrays in compare() order', () => {
  assert.equal(value('p := json.marshal({3, 1, 2})'), '[1,2,3]');
  assert.equal(value('p := json.marshal({"x"})'), '["x"]');
  assert.equal(
    value('p := json.marshal({null, true, false, 1, "a", [1], {"b": 1}, {1}, 0.5, "A"})'),
    '[null,false,true,0.5,1,"A","a",[1],{"b":1},[1]]',
  );
});

test('json.marshal: object keys — string keys sorted by their text', () => {
  assert.equal(value('p := json.marshal({"b": 1, "a": 2, "A": 3, "aa": 4, "aA": 5})'), '{"A":3,"a":2,"aA":5,"aa":4,"b":1}');
  assert.equal(value('p := json.marshal({"é": 1, "e": 2, "😀": 3})'), '{"e":2,"é":1,"😀":3}');
  assert.equal(value('p := json.marshal({2: "b", 10: "a", 1: "c"})'), '{"1":"c","10":"a","2":"b"}');
  assert.equal(value('p := json.marshal({2: "x", "10": "y"})'), '{"10":"y","2":"x"}');
});

test('json.marshal: non-string keys are written as their own marshal text', () => {
  assert.equal(value('p := json.marshal({1: "a"})'), '{"1":"a"}');
  assert.equal(value('p := json.marshal({[1, 2]: "x"})'), '{"[1,2]":"x"}');
  assert.equal(value('p := json.marshal({{"s"}: 1})'), '{"[\\"s\\"]":1}');
  assert.equal(value('p := json.marshal({true: 1, false: 2, null: 3})'), '{"false":2,"null":3,"true":1}');
  assert.equal(value('p := json.marshal({{1, 2}: "s", {1}: "t"})'), '{"[1,2]":"s","[1]":"t"}');
  assert.equal(value('p := json.marshal({[2]: 1, [1]: 2})'), '{"[1]":2,"[2]":1}');
  assert.equal(value('p := json.marshal({["<"]: 1})'), '{"[\\"\\\\u003c\\"]":1}');
  assert.equal(value('p := json.marshal({{}: 1})'), '{"{}":1}');
  assert.equal(value('p := json.marshal({[]: 1})'), '{"[]":1}');
  assert.equal(value('p := json.marshal({1.00: "a"})'), '{"1.00":"a"}');
});

test('json.marshal: colliding output keys — the later entry in compare() order stands', () => {
  assert.equal(value('p := json.marshal({1: "a", "1": "b"})'), '{"1":"b"}');
  assert.equal(value('p := json.marshal({1.0: "a", "1.0": "b"})'), '{"1.0":"b"}');
  assert.equal(value('p := json.marshal({true: "a", "true": "b"})'), '{"true":"b"}');
  assert.equal(value('p := json.marshal({-1: "a", "0": "b", 0: "c"})'), '{"-1":"a","0":"b"}');
});

test('json.marshal: dynamic values of every type marshal, even in strict mode', () => {
  const input = '{"v": {"k": [1, "a", null, true, [3, 2], {"y": 2, "x": 1}]}}';
  assert.equal(
    value('p := json.marshal(input.v)', { input, strict: true }),
    '{"k":[1,"a",null,true,[3,2],{"x":1,"y":2}]}',
  );
  for (const x of ['1', '"s"', 'true', 'null', '[1]', '{"a": 1}']) {
    assert.equal(typeof value('p := json.marshal(input.x)', { input: `{"x": ${x}}`, strict: true }), 'string');
  }
});

test('json.marshal: an undefined operand leaves the call undefined in both modes', () => {
  for (const strict of [false, true]) {
    assert.equal(run('p := json.marshal(input.missing)', { input: '{}', strict }), '[]');
    assert.equal(run('p := x if { json.marshal(input.missing, x) }', { input: '{}', strict }), '[]');
  }
});

test('json.marshal: deeply nested values marshal without recursion limits', () => {
  const deep = '['.repeat(2000) + '1' + ']'.repeat(2000);
  assert.equal(value('p := json.marshal(input.x)', { input: `{"x": ${deep}}` }), deep);
});
