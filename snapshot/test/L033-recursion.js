import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, query = 'data.test') =>
  rego({ modules: [`package test\n${source}`], query });
const runModules = (modules, query = 'data') => rego({ modules, query });
const value = (source, query) => JSON.parse(run(source, query))[0].expressions[0].value;

function recursion(runCase, messages) {
  assert.throws(runCase, (error) => {
    assert.equal(error.name, 'RegoError');
    assert.equal(error.code, 'rego_recursion_error');
    assert.deepEqual(error.errors.map((e) => e.message), messages);
    return true;
  });
}

test('a rule that reads itself is recursive', () => {
  recursion(() => run('p := p'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
  recursion(() => run('p if { p }'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
  recursion(() => run('p contains x if { x := p }'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
});

test('a two-rule cycle is reported for both rules, each rotated to itself', () => {
  recursion(() => run('p := q\nq := p'), [
    'rule data.test.p is recursive: data.test.p -> data.test.q -> data.test.p',
    'rule data.test.q is recursive: data.test.q -> data.test.p -> data.test.q',
  ]);
});

test('cycles of three and four rules are reported for every member', () => {
  recursion(() => run('a := b\nb := c\nc := a'), [
    'rule data.test.a is recursive: data.test.a -> data.test.b -> data.test.c -> data.test.a',
    'rule data.test.b is recursive: data.test.b -> data.test.c -> data.test.a -> data.test.b',
    'rule data.test.c is recursive: data.test.c -> data.test.a -> data.test.b -> data.test.c',
  ]);
  recursion(() => run('a := b\nb := c\nc := d\nd := a'), [
    'rule data.test.a is recursive: data.test.a -> data.test.b -> data.test.c -> data.test.d -> data.test.a',
    'rule data.test.b is recursive: data.test.b -> data.test.c -> data.test.d -> data.test.a -> data.test.b',
    'rule data.test.c is recursive: data.test.c -> data.test.d -> data.test.a -> data.test.b -> data.test.c',
    'rule data.test.d is recursive: data.test.d -> data.test.a -> data.test.b -> data.test.c -> data.test.d',
  ]);
});

test('a rule that only leads into a cycle is not reported', () => {
  recursion(() => run('a := b\nb := c\nc := b'), [
    'rule data.test.b is recursive: data.test.b -> data.test.c -> data.test.b',
    'rule data.test.c is recursive: data.test.c -> data.test.b -> data.test.c',
  ]);
  recursion(() => run('a := a\nb := b'), [
    'rule data.test.a is recursive: data.test.a -> data.test.a',
    'rule data.test.b is recursive: data.test.b -> data.test.b',
  ]);
});

test('a cycle is a compile error even when the query never reaches it', () => {
  recursion(() => run('p := p\nq := 1', 'data.test.q'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
  recursion(() => run('a := b\nb := c\nc := a\nz := 1', 'data.test.z'), [
    'rule data.test.a is recursive: data.test.a -> data.test.b -> data.test.c -> data.test.a',
    'rule data.test.b is recursive: data.test.b -> data.test.c -> data.test.a -> data.test.b',
    'rule data.test.c is recursive: data.test.c -> data.test.a -> data.test.b -> data.test.c',
  ]);
});

test('function cycles are reported, at any length, through rules too', () => {
  recursion(() => run('f(x) := f(x)'), [
    'rule data.test.f is recursive: data.test.f -> data.test.f',
  ]);
  recursion(() => run('f(x) := g(x)\ng(x) := h(x)\nh(x) := f(x)'), [
    'rule data.test.f is recursive: data.test.f -> data.test.g -> data.test.h -> data.test.f',
    'rule data.test.g is recursive: data.test.g -> data.test.h -> data.test.f -> data.test.g',
    'rule data.test.h is recursive: data.test.h -> data.test.f -> data.test.g -> data.test.h',
  ]);
  recursion(() => run('p := f(1)\nf(x) := p'), [
    'rule data.test.p is recursive: data.test.p -> data.test.f -> data.test.p',
    'rule data.test.f is recursive: data.test.f -> data.test.p -> data.test.f',
  ]);
});

test('cycles run through object keys, nested terms, heads and negations', () => {
  recursion(() => run('p := {q: 1}\nq := p'), [
    'rule data.test.p is recursive: data.test.p -> data.test.q -> data.test.p',
    'rule data.test.q is recursive: data.test.q -> data.test.p -> data.test.q',
  ]);
  recursion(() => run('p.q := r\nr := p.q'), [
    'rule data.test.p.q is recursive: data.test.p.q -> data.test.r -> data.test.p.q',
    'rule data.test.r is recursive: data.test.r -> data.test.p.q -> data.test.r',
  ]);
  recursion(() => run('p if { not q }\nq if { not p }'), [
    'rule data.test.p is recursive: data.test.p -> data.test.q -> data.test.p',
    'rule data.test.q is recursive: data.test.q -> data.test.p -> data.test.q',
  ]);
});

test('an object rule set is named with its variable segment', () => {
  recursion(() => run('p[k] := v if { k := "a"; v := q }\nq := 1 if { p }'), [
    'rule data.test.p[k] is recursive: data.test.p[k] -> data.test.q -> data.test.p[k]',
    'rule data.test.q is recursive: data.test.q -> data.test.p[k] -> data.test.q',
  ]);
});

test('a reference through a rule segment is a may-be cycle, with OPA\u2019s explanation', () => {
  recursion(() => run('p := data.test[x]\nx := "p"'), [
    'rule data.test.p may be recursive: data.test.p -> data.test.p '
      + '(data.test[data.test.x] refers to data.test.p if data.test.x is "p" '
      + '(rule values aren\'t known at compile time))',
  ]);
  recursion(() => run('p := data[x][y]\nx := "test"\ny := "p"'), [
    'rule data.test.p may be recursive: data.test.p -> data.test.p '
      + '(data[data.test.x][data.test.y] refers to data.test.p if data.test.x is "test" '
      + '(rule values aren\'t known at compile time) and data.test.y is "p" '
      + '(rule values aren\'t known at compile time))',
  ]);
});

test('a may-be cycle through another rule names the rule holding the reference', () => {
  recursion(() => run('a := b\nb := data.test[x]\nx := "a"'), [
    'rule data.test.a may be recursive: data.test.a -> data.test.b -> data.test.a '
      + '(data.test[data.test.x] in data.test.b refers to data.test.a if data.test.x is "a" '
      + '(rule values aren\'t known at compile time))',
    'rule data.test.b may be recursive: data.test.b -> data.test.a -> data.test.b '
      + '(data.test[data.test.x] refers to data.test.a if data.test.x is "a" '
      + '(rule values aren\'t known at compile time))',
  ]);
});

test('a variable segment explains where the variable comes from', () => {
  recursion(() => run('f(x) := data.test[x]'), [
    'rule data.test.f may be recursive: data.test.f -> data.test.f '
      + '(data.test[x] refers to data.test.f if x is "f" (x is an argument of data.test.f))',
  ]);
  recursion(() => run('x := "p"\np := data.test[y] if { y := x }'), [
    'rule data.test.p may be recursive: data.test.p -> data.test.p '
      + '(data.test[y] refers to data.test.p if y is "p" '
      + '(y comes from rule data.test.x, whose value isn\'t known at compile time))',
  ]);
  recursion(() => run('p := data.test[x] if { input.y = x }'), [
    'rule data.test.p may be recursive: data.test.p -> data.test.p '
      + '(data.test[x] refers to data.test.p if x is "p" (x comes from input.y))',
  ]);
  recursion(() => run('p := data.test[input.x]'), [
    'rule data.test.p may be recursive: data.test.p -> data.test.p '
      + '(data.test[input.x] refers to data.test.p if input.x is "p")',
  ]);
});

test('a variable bound to a ground value makes the cycle a plain one', () => {
  recursion(() => run('p := data.test[x] if { x := "p" }'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
  recursion(() => run('f(x) := data.test[x] if { x = "f" }'), [
    'rule data.test.f is recursive: data.test.f -> data.test.f',
  ]);
  recursion(() => run('p := data.test[x] if { some x in ["p"] }'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
  recursion(() => run('p := data.test["p"]'), [
    'rule data.test.p is recursive: data.test.p -> data.test.p',
  ]);
});

test('a reference with a computed segment is no false cycle', () => {
  assert.deepEqual(
    value('all[0] := [2]\nlevel := 1\np := y if { y := all[level - 1][_] }', 'data.test.p'),
    2,
  );
});

test('acyclic programs are untouched', () => {
  assert.deepEqual(value('p := q\nq := 1'), { p: 1, q: 1 });
  assert.deepEqual(value('a := b\na2 := b\nb := 1'), { a: 1, a2: 1, b: 1 });
  assert.deepEqual(value('p := [q, q]\nq := 1'), { p: [1, 1], q: 1 });
});

test('errors OPA reports before recursion still come first', () => {
  assert.throws(() => run('p := p\nq := y'), (error) => {
    assert.equal(error.code, 'rego_unsafe_var_error');
    return true;
  });
  assert.throws(() => run('p := p\nq := nosuchfn(1)'), (error) => {
    assert.equal(error.code, 'rego_type_error');
    assert.equal(error.message, 'undefined function nosuchfn');
    return true;
  });
  assert.throws(
    () => runModules(['package test\np := q\n', 'package test\nq := p\n']),
    (error) => {
      assert.deepEqual(error.errors.map((e) => e.message), [
        'rule data.test.p is recursive: data.test.p -> data.test.q -> data.test.p',
        'rule data.test.q is recursive: data.test.q -> data.test.p -> data.test.q',
      ]);
      return true;
    },
  );
});
