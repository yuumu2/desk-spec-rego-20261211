import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { compileProgram } from '../src/core/compile.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';

const moduleOf = (source) => `package test\n${source}`;
const run = (source, query = 'data.test.p', input) => rego({ modules: [moduleOf(source)], query, input });
const value = (source, query, input) => JSON.parse(run(source, query, input))[0].expressions[0].value;

function typeError(runCase, message) {
  assert.throws(runCase, (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', 'rego_type_error', message]);
    return true;
  });
}

test('function parameter usage in the head and body refines the signature', () => {
  for (const definition of ['f(x) := x + 1', 'f(x) := y if { y := x + 1 }']) {
    typeError(() => run(`${definition}\np := f("s")`), 'data.test.f: invalid argument(s)');
    assert.equal(value(`${definition}\np := f(2)`), 3);
  }
});

test('a function result flows into a builtin and through a rule dependency', () => {
  typeError(() => run('p := f(1) + 1\nf(x) := "s"'), 'plus: invalid argument(s)');
  assert.equal(value('p := f(1) + 1\nf(x) := 2'), 3);
  typeError(() => run('p := f(1) + 1\nf(x) := r\nr := "s"'), 'plus: invalid argument(s)');
});

test('unification and destructuring give variables types before call validation', () => {
  typeError(() => run('p if { x = 1; x + "s" }'), 'plus: invalid argument(s)');
  typeError(() => run('p if { [x] = ["s"]; x + 1 }'), 'plus: invalid argument(s)');
  assert.equal(value('p if { x = 1; x + 2 }'), true);
  assert.equal(value('p if { [x] = [1]; x + 2 }'), true);
});

test('a builtin checks the typed elements of a rule-valued array', () => {
  // sum's evaluator belongs to L044. Exercise the same compilation path directly.
  assert.doesNotThrow(() => compileProgram([parseModule(moduleOf('p := [1, 2]\nq := sum(p)'))], parseQuery('data.test.q')));
  typeError(() => run('p := ["a"]\nq := sum(p)', 'data.test.q'), 'sum: invalid argument(s)');
});

test('arity errors use the rule path and singular only for one supplied argument', () => {
  typeError(() => run('p := 1\nq := p(2)'), 'function data.test.p has arity 0, got 1 argument');
  typeError(() => run('f(x, y) := x\np := f(1)'), 'function data.test.f has arity 2, got 1 argument');
  typeError(() => run('f(x, y) := x\np := f(1, 2, 3)'), 'function data.test.f has arity 2, got 3 arguments');
  typeError(() => run('f(x, y) := x\np := f()'), 'function data.test.f has arity 2, got 0 arguments');
  typeError(() => run('f(x, y) := x', 'data.test.f(1)'), 'data.test.f: arity mismatch');
});

test('unresolved functions and obvious builtin errors still pass through from modules', () => {
  typeError(() => run('p := f(1)'), 'undefined function f');
  typeError(() => run('p := data.test.nope(1)'), 'undefined function data.test.nope');
  typeError(() => rego({ query: 'x := count(1)' }), 'count: invalid argument(s)');
  typeError(() => run('p := count("a", "b")'), 'count: arity mismatch');
});

test('membership, a compatible union member, and unknown input are accepted', () => {
  assert.equal(run('p if { 1 in "abc" }'), '[]');
  assert.throws(() => run('f(x) := 1\nf(x) := "s"\np := f(0) + 1'),
    { name: 'RegoError', code: 'eval_conflict_error' });
  assert.equal(value('p := y if { x := input.x; y := x + 1 }', 'data.test.p', '{"x":2}'), 3);
});

test('a comprehension passes its inferred element type to sum', () => {
  // The comprehension parser and evaluator belong to L026. Supply its AST to the compiler.
  function compile(rhs) {
    const mod = parseModule(moduleOf('x := []\ny := sum(x)'));
    mod.rules[0].value = {
      kind: 'ArrayCompr', text: `[v | v = ${rhs}]`, term: { kind: 'Var', name: 'v', text: 'v' },
      body: parseQuery(`v = ${rhs}`),
    };
    return compileProgram([mod], parseQuery('data.test.y'));
  }
  assert.doesNotThrow(() => compile('input[i]'));
  typeError(() => compile('"a"'), 'sum: invalid argument(s)');
});

test('an output argument and a collection lookup carry result types into later calls', () => {
  typeError(() => run('f(x) := ["s"]\np if { f(1, result); result[0] + 1 }'), 'plus: invalid argument(s)');
  assert.equal(value('f(x) := [2]\np if { f(1, result); result[0] + 1 }'), true);
});

test('the types stage accumulates nested, module, and query errors in traversal order', () => {
  assert.throws(() => run('f(x) := "s"\np := count([f(1) + 1])\nq := sum([f(1)])',
    'z := sort([data.test.f(1) + 1])'), (error) => {
    assert.deepEqual(error.errors.map(({ code, message }) => [code, message]), [
      ['rego_type_error', 'plus: invalid argument(s)'],
      ['rego_type_error', 'sum: invalid argument(s)'],
      ['rego_type_error', 'plus: invalid argument(s)'],
    ]);
    return true;
  });
});

test('modules review defers only a batch consisting entirely of repairable errors', () => {
  function messages(source, expected) {
    assert.throws(() => run(source), (error) => {
      assert.deepEqual(error.errors.map(({ message }) => message), expected);
      return true;
    });
  }
  const rules = 'p := 1\nf(x, y) := x\na := p(2)\nb := f(1)';
  messages(rules, [
    'function data.test.p has arity 0, got 1 argument',
    'function data.test.f has arity 2, got 1 argument',
  ]);
  messages(`${rules}\nc := missing(0)`, [
    'undefined function data.test.p',
    'function data.test.f has arity 2, got 1 arguments',
    'undefined function missing',
  ]);
});
