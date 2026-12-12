import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const patch = (doc, ops, opts) => value(`p := json.patch(${doc}, ${ops})`, opts);

function failure(source, message) {
  assert.throws(() => run(source, { strict: true }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'eval_builtin_error', `json.patch: ${message}`]);
    return true;
  });
  assert.equal(run(source), '[]');
}

test('add, remove and replace over objects and arrays (RFC 6902 appendix A)', () => {
  assert.deepEqual(patch('{"foo": "bar"}', '[{"op": "add", "path": "/baz", "value": "qux"}]'), { foo: 'bar', baz: 'qux' });
  assert.deepEqual(patch('{"foo": ["bar", "baz"]}', '[{"op": "add", "path": "/foo/1", "value": "qux"}]'), { foo: ['bar', 'qux', 'baz'] });
  assert.deepEqual(patch('{"baz": "qux", "foo": "bar"}', '[{"op": "remove", "path": "/baz"}]'), { foo: 'bar' });
  assert.deepEqual(patch('{"foo": ["bar", "qux", "baz"]}', '[{"op": "remove", "path": "/foo/1"}]'), { foo: ['bar', 'baz'] });
  assert.deepEqual(patch('{"baz": "qux", "foo": "bar"}', '[{"op": "replace", "path": "/baz", "value": "boo"}]'), { baz: 'boo', foo: 'bar' });
  assert.deepEqual(patch('{"foo": ["bar"]}', '[{"op": "add", "path": "/foo/-", "value": ["abc", "def"]}]'), { foo: ['bar', ['abc', 'def']] });
  assert.deepEqual(patch('{"foo": "bar"}', '[{"op": "add", "path": "", "value": {"baz": "qux"}}]'), { baz: 'qux' });
  assert.deepEqual(patch('[1, 2]', '[{"op": "add", "path": "/-", "value": 3}]'), [1, 2, 3]);
  assert.deepEqual(patch('{"foo": 1}', '[{"op": "add", "path": "/bar", "value": null}]'), { foo: 1, bar: null });
});

test('move, copy and test, including array element moves', () => {
  const doc = '{"foo": {"bar": "baz", "waldo": "fred"}, "qux": {"corge": "grault"}}';
  assert.deepEqual(
    patch(doc, '[{"op": "move", "from": "/foo/waldo", "path": "/qux/thud"}]'),
    { foo: { bar: 'baz' }, qux: { corge: 'grault', thud: 'fred' } },
  );
  assert.deepEqual(
    patch('{"foo": ["all", "grass", "cows", "eat"]}', '[{"op": "move", "from": "/foo/1", "path": "/foo/3"}]'),
    { foo: ['all', 'cows', 'eat', 'grass'] },
  );
  assert.deepEqual(
    patch('{"baz": [{"qux": "hello"}], "bar": 1}', '[{"op": "copy", "from": "/baz/0", "path": "/boo"}]'),
    { baz: [{ qux: 'hello' }], bar: 1, boo: { qux: 'hello' } },
  );
  assert.deepEqual(patch('{"foo": 1}', '[{"op": "move", "from": "/foo", "path": "/foo"}]'), { foo: 1 });
  assert.deepEqual(
    patch('{"baz": "qux", "foo": ["a", 2, "c"]}', '[{"op": "test", "path": "/baz", "value": "qux"}, {"op": "test", "path": "/foo/1", "value": 2}]'),
    { baz: 'qux', foo: ['a', 2, 'c'] },
  );
  assert.deepEqual(patch('{"a": 1}', '[{"op": "test", "path": "/a", "value": 1.0}]'), { a: 1 });
});

test('pointer escapes in string paths, and un-prefixed set-style paths', () => {
  assert.deepEqual(patch('{"/": 9, "~1": 10}', '[{"op": "test", "path": "/~01", "value": 10}]'), { '/': 9, '~1': 10 });
  assert.deepEqual(patch('{}', '[{"op": "add", "path": "/a~1b", "value": 1}]'), { 'a/b': 1 });
  assert.deepEqual(patch('{"foo": {}}', '[{"op": "add", "path": "/foo/", "value": 1}]'), { foo: { '': 1 } });
});

test('sets: remove, add, move, and editing inside an element', () => {
  assert.deepEqual(value('p := json.patch({"foo": {"a", "b", "c"}}, [{"op": "remove", "path": "foo/b"}]).foo'), ['a', 'c']);
  assert.deepEqual(value('p := json.patch({"foo": {"a", "b", "c"}}, [{"op": "add", "path": "foo/d", "value": "d"}]).foo'), ['a', 'b', 'c', 'd']);
  const moved = value('p := json.patch({"foo": {"a", "b"}, "bar": {"c", "d"}}, [{"op": "move", "from": "foo/a", "path": "bar/a"}])');
  assert.deepEqual(moved.foo, ['b']);
  assert.deepEqual(moved.bar, ['a', 'c', 'd']);
  assert.deepEqual(patch('{[1]}', '[{"op": "add", "path": [[1], 1], "value": 2}]'), [[1, 2]]);
  assert.deepEqual(value('p := json.patch({"s": {{"x": 1, "y": 2}}}, [{"op": "remove", "path": ["s", {"x": 1, "y": 2}, "y"]}]).s'), [{ x: 1 }]);
});

test('array paths of Rego segments address objects, arrays and number keys', () => {
  assert.deepEqual(patch('[1, 2]', '[{"op": "add", "path": [1], "value": 9}]'), [1, 9, 2]);
  assert.deepEqual(patch('[1, 2]', '[{"op": "add", "path": ["-"], "value": 3}]'), [1, 2, 3]);
  assert.equal(value('p := json.patch({1: "x"}, [{"op": "test", "path": [1], "value": "x"}])[1]'), 'x');
  assert.deepEqual(patch('{"a": 1}', '[{"op": "replace", "path": [], "value": 5}]'), 5);
});

test('failures are undefined in non-strict mode and OPA-worded builtin errors in strict mode', () => {
  failure('p := json.patch([1, 2, 3], [{"op": "add", "path": "1.2", "value": "foo"}])', 'invalid string for indexing');
  failure('p := json.patch({"foo": 1}, [{"op": "spam", "path": "/foo", "value": 1}])', "unrecognized op: 'spam'");
  failure('p := json.patch({}, [{"op": "add", "value": "bar"}])', "missing required attribute 'path'");
  failure('p := json.patch({}, [{"path": "/a", "value": 1}])', "missing required attribute 'op'");
  failure('p := json.patch([1], [{"op": "add", "path": "/-"}])', "missing required attribute 'value'");
  failure('p := json.patch([1], [{"op": "copy", "path": "/-"}])', "missing required attribute 'from'");
  failure('p := json.patch({"bar": [1, 2]}, [{"op": "add", "path": "/bar/8", "value": "5"}])', 'index for array insertion out of bounds');
  failure('p := json.patch({"foo": "bar"}, [{"op": "remove", "path": "/baz"}])', 'cannot delete child key "baz" that does not exist');
  failure('p := json.patch({"foo": "bar"}, [{"op": "add", "path": "/baz/bat", "value": "qux"}])', 'path "baz" does not exist in object term {"foo": "bar"}');
  failure('p := json.patch(["foo", "bar"], [{"op": "test", "path": "/00", "value": "foo"}])', 'leading zeros are not allowed in JSON paths');
  failure('p := json.patch({"a": 1}, [{"op": "add", "path": "/a/b", "value": 2}])', 'expected composite type, found value: 1 (type: ast.Number)');
  failure('p := json.patch({"baz": "qux"}, [{"op": "test", "path": "/baz", "value": "bar"}])', 'value from EditTree != patch value.\n\nExpected: "bar"\n\nFound: "qux"');
  failure('p := json.patch({"foo": {"a", "b", "c"}}, [{"op": "add", "path": "foo/d", "value": "e"}])', 'set key "d" does not equal value to be inserted "e"');
  failure('p := json.patch({}, [1])', 'must be an array of JSON-Patch objects, but at least one element is not an object');
});

test('the document is not mutated and later operations see earlier ones', () => {
  const rows = JSON.parse(run('p := [doc, json.patch(doc, [{"op": "remove", "path": "/a"}, {"op": "add", "path": "/b", "value": 2}])] if { doc := {"a": 1} }'));
  assert.deepEqual(rows[0].expressions[0].value, [{ a: 1 }, { b: 2 }]);
});

test('json.pointer_escape escapes tilde first, then slash', () => {
  assert.equal(value('p := json.pointer_escape("")'), '');
  assert.equal(value('p := json.pointer_escape("abc")'), 'abc');
  assert.equal(value('p := json.pointer_escape("a/b")'), 'a~1b');
  assert.equal(value('p := json.pointer_escape("a~b")'), 'a~0b');
  assert.equal(value('p := json.pointer_escape("~/")'), '~0~1');
  assert.equal(value('p := json.pointer_escape("~1")'), '~01');
  assert.equal(value('p := json.pointer_escape("é/日本")'), 'é~1日本');
  assert.deepEqual(
    value('p := json.patch({}, [{"op": "add", "path": concat("/", ["", json.pointer_escape("a/b~c")]), "value": 1}])'),
    { 'a/b~c': 1 },
  );
});
