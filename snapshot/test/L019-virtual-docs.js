import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (query, modules, data) => rego({ query, modules, data });
const packages = ['package test\np := 1', 'package other\nq contains "v"'];

test('a root variable binds each package key and returns its document', () => {
  assert.equal(run('data[x]', packages), '['
    + '{"bindings":{"x":"other"},"expressions":[{"text":"data[x]","value":{"q":["v"]}}]},'
    + '{"bindings":{"x":"test"},"expressions":[{"text":"data[x]","value":{"p":1}}]}]');
  assert.equal(run('data[x] = y', packages), '['
    + '{"bindings":{"x":"other","y":{"q":["v"]}},"expressions":[{"text":"data[x] = y","value":true}]},'
    + '{"bindings":{"x":"test","y":{"p":1}},"expressions":[{"text":"data[x] = y","value":true}]}]');
});

test('a variable after a ground package segment walks subpackages', () => {
  const modules = ['package a.b\np := 1', 'package a.c\np := 2'];
  assert.equal(run('data.a[x]', modules), '['
    + '{"bindings":{"x":"b"},"expressions":[{"text":"data.a[x]","value":{"p":1}}]},'
    + '{"bindings":{"x":"c"},"expressions":[{"text":"data.a[x]","value":{"p":2}}]}]');
});

test('consecutive variable segments bind keys at both levels', () => {
  assert.equal(run('data[x][y]', packages), '['
    + '{"bindings":{"x":"other","y":"q"},"expressions":[{"text":"data[x][y]","value":["v"]}]},'
    + '{"bindings":{"x":"test","y":"p"},"expressions":[{"text":"data[x][y]","value":1}]}]');
});

const subpackages = ['package test.sub\np := 1', 'package test.other\np := 2'];

test('a ground suffix reads a rule from each selected subpackage', () => {
  assert.equal(run('data.test[x].p', subpackages), '['
    + '{"bindings":{"x":"other"},"expressions":[{"text":"data.test[x].p","value":2}]},'
    + '{"bindings":{"x":"sub"},"expressions":[{"text":"data.test[x].p","value":1}]}]');
});

test('root iteration includes base keys alongside package keys', () => {
  assert.equal(run('data[x]', packages.slice(0, 1), '{"other":{"q":3}}'), '['
    + '{"bindings":{"x":"other"},"expressions":[{"text":"data[x]","value":{"q":3}}]},'
    + '{"bindings":{"x":"test"},"expressions":[{"text":"data[x]","value":{"p":1}}]}]');
});

test('flat package iteration excludes functions and valueless rules', () => {
  const modules = ['package test\np := 1\nq := 2\nf(x) := x\nmissing := 3 if false'];
  assert.equal(run('data.test[x]', modules), '['
    + '{"bindings":{"x":"p"},"expressions":[{"text":"data.test[x]","value":1}]},'
    + '{"bindings":{"x":"q"},"expressions":[{"text":"data.test[x]","value":2}]}]');
  assert.equal(run('data.test', modules), '[{"expressions":[{"text":"data.test","value":{"p":1,"q":2}}]}]');
});

test('a whole-package read returns nested documents', () => {
  assert.equal(run('data.test', subpackages),
    '[{"expressions":[{"text":"data.test","value":{"other":{"p":2},"sub":{"p":1}}}]}]');
});

test('the data walk keeps default rules and partial object conflict checks', () => {
  assert.equal(run('data.test[x]', ['package test\ndefault p := 9']),
    '[{"bindings":{"x":"p"},"expressions":[{"text":"data.test[x]","value":9}]}]');

  const modules = ['package test\np[x] := 1 if x := "a"\np[x] := 2 if x := "a"'];
  assert.throws(() => run('data.test.p[x]', modules), { code: 'eval_conflict_error' });
  assert.throws(() => run('data.test[x]', modules), { code: 'eval_conflict_error' });
});

const objectRules = 'package generated\nq["a"] := 1\nq["b"] := 2';

test('a with mock replaces the object rule during variable lookup', () => {
  const module = objectRules
    + '\np[x] := y if { data.generated.q[x] = y with data.generated.q as {"a": 3, "c": 4} }';
  assert.equal(run('data.generated.p = x', [module]),
    '[{"bindings":{"x":{"a":3,"c":4}},"expressions":[{"text":"data.generated.p = x","value":true}]}]');
});

test('a variable below an object rule binds the rule keys and values', () => {
  const query = 'data.generated.q[x] = y';
  assert.equal(run(query, [objectRules]), '['
    + '{"bindings":{"x":"a","y":1},"expressions":[{"text":"data.generated.q[x] = y","value":true}]},'
    + '{"bindings":{"x":"b","y":2},"expressions":[{"text":"data.generated.q[x] = y","value":true}]}]');
});
