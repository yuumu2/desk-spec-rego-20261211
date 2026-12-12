import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { compileProgram } from '../src/core/compile.js';
import { parseModule, parseQuery } from '../src/parser/parser.js';

const run = (source, query = 'data.test.p') =>
  rego({ modules: [`package test\n${source}`], query });
const runModules = (modules, query = 'data') => rego({ modules, query });
const value = (source, query) => JSON.parse(run(source, query))[0].expressions[0].value;

function conflict(runCase, message) {
  assert.throws(runCase, (error) => {
    assert.deepEqual(
      [error.name, error.code, error.message],
      ['RegoError', 'rego_type_error', message],
    );
    return true;
  });
}

test('a complete rule and a partial set on one path conflict', () => {
  conflict(() => run('p := 1\np contains 2'), 'conflicting rules data.test.p found');
  conflict(() => run('p contains 2\np := 1'), 'conflicting rules data.test.p found');
});

test('the reported name is the last rule\u2019s ref, so an object rule names its key', () => {
  conflict(() => run('p := 1\np[x] := 2'), 'conflicting rules data.test.p[x] found');
  conflict(() => run('p[x] := 2\np := 1'), 'conflicting rules data.test.p found');
  conflict(() => run('p[x] := 1\np contains 2'), 'conflicting rules data.test.p found');
});

test('a partial set and a partial object on one path conflict', () => {
  conflict(
    () => run('p contains 1\np[k] contains v if { k := "a"; v := 2 }'),
    'conflicting rules data.test.p[k] found',
  );
});

test('differing arities conflict, and a default counts toward them', () => {
  conflict(() => run('f(x) := x\nf(x, y) := x'), 'conflicting rules data.test.f found');
  conflict(() => run('default f(x) := 1\nf(x, y) := 2'), 'conflicting rules data.test.f found');
  conflict(() => run('p := 1\np(x) := x'), 'conflicting rules data.test.p found');
  conflict(() => run('f contains 1\nf(x) := x'), 'conflicting rules data.test.f found');
});

test('several default rules are reported with every location', () => {
  conflict(
    () => run('default p := 1\ndefault p := 2'),
    'multiple default rules data.test.p found at module-0.rego:2, module-0.rego:3',
  );
  conflict(
    () => run('default f(x) := 1\ndefault f(x) := 2'),
    'multiple default rules data.test.f found at module-0.rego:2, module-0.rego:3',
  );
  conflict(
    () => runModules(['package test\ndefault p := 1\n', 'package test\ndefault p := 2\n']),
    'multiple default rules data.test.p found at module-0.rego:2, module-1.rego:2',
  );
});

test('a mixed-kind conflict is reported before the multiple defaults of the same node', () => {
  conflict(
    () => run('default p := 1\ndefault p := 2\np contains 3'),
    'conflicting rules data.test.p found',
  );
});

test('a ground rule conflicts with every rule in its extent, prefix-pruned and sorted', () => {
  conflict(
    () => run('p.q := 1\np.q.r := 2'),
    'rule data.test.p.q conflicts with:\n  rule data.test.p.q.r at module-0.rego:3',
  );
  conflict(
    () => run('p := 1\np.q.r := 2\np.q.s := 3\np.t := 4'),
    'rule data.test.p conflicts with:\n'
      + '  rule data.test.p.q.r at module-0.rego:3\n'
      + '  rule data.test.p.q.s at module-0.rego:4\n'
      + '  rule data.test.p.t at module-0.rego:5',
  );
  conflict(
    () => run('p := 1\np.q := 2\np.q.r := 3'),
    'rule data.test.p conflicts with:\n  rule data.test.p.q at module-0.rego:3',
  );
  conflict(
    () => run('p := 1\np.b := 1\np[2] := 2\np[10] := 3\np.a := 4'),
    'rule data.test.p conflicts with:\n'
      + '  rule data.test.p[2] at module-0.rego:4\n'
      + '  rule data.test.p[10] at module-0.rego:5\n'
      + '  rule data.test.p.a at module-0.rego:6\n'
      + '  rule data.test.p.b at module-0.rego:3',
  );
  conflict(
    () => run('default p := 1\np.q := 2'),
    'rule data.test.p conflicts with:\n  rule data.test.p.q at module-0.rego:3',
  );
});

test('a non-ground rule conflicts only with functions in its extent', () => {
  conflict(
    () => run('p[x] := 1 if { x := input.x }\np.q.f(y) := y'),
    'rule data.test.p[x] conflicts with:\n  rule data.test.p.q.f at module-0.rego:3',
  );
  assert.equal(value('p[x] := 1 if { x := input.x }\np.q := 2', 'data.test.p.q'), 2);
});

test('mixed kinds whose ground terms disagree do not conflict', () => {
  // The compile must pass; the unsafe head variables are the modules stage's own error,
  // which OPA also reports (its safety stages run after rule conflicts).
  assert.throws(
    () => run('p[x].y := 1\np[x].z contains 2'),
    (error) => error.code === 'rego_unsafe_var_error',
  );
  conflict(() => run('p[x].y := 1\np[x].y contains 2'), 'conflicting rules data.test.p[x].y found');
});

test('two single-value kinds at one node are no conflict for this stage', () => {
  // An object rule beside a ref rule: the seed's modules check calls this a conflict, but
  // OPA does not; the first error is the unsafe head variable, as in OPA.
  assert.throws(
    () => run('q[x] := 1\nq[x].r := 2', 'data.test.q'),
    (error) => error.code === 'rego_unsafe_var_error' && error.message === 'var x is unsafe',
  );
});

test('a rule whose path is another module\u2019s package conflicts with that package', () => {
  conflict(
    () => runModules(['package a\nb := 1\n', 'package a.b\nx := 1\n']),
    'package a.b conflicts with rule b defined at module-0.rego:2',
  );
  conflict(
    () => runModules(['package a\nb.c := 1\n', 'package a.b.c\nx := 1\n']),
    'package a.b.c conflicts with rule b.c defined at module-0.rego:2',
  );
});

test('errors are ordered by location, not by rule name', () => {
  assert.throws(
    () => run('z contains 1\nz := 2\na contains 1\na := 2'),
    (error) => error.message === 'conflicting rules data.test.z found'
      && error.errors.length === 2
      && error.errors[1].message === 'conflicting rules data.test.a found',
  );
  // A multiple-defaults error is located at its package, so it precedes a conflict
  // written earlier in the same file.
  assert.throws(
    () => run('p contains 1\np := 2\ndefault q := 1\ndefault q := 2'),
    (error) => error.message
      === 'multiple default rules data.test.q found at module-0.rego:4, module-0.rego:5',
  );
});

test('programs without conflicts still compile and evaluate', () => {
  assert.equal(value('p := 1\np := 1'), 1);
  assert.deepEqual(value('p contains 1\np contains 2'), [1, 2]);
  assert.equal(value('default p := 1\np := 2'), 2);
  assert.equal(value('f(x) := x\np := f(3)'), 3);
  assert.deepEqual(
    JSON.parse(runModules(['package test\np.q := 1\n']))[0].expressions[0].value,
    { test: { p: { q: 1 } } },
  );
});

test('a non-ground rule above a deeper non-function rule compiles', () => {
  const program = { modules: [], query: null, tree: null };
  assert.equal(program.tree, null);
  assert.doesNotThrow(() => compileProgram(
    [parseModule('package test\np.q[x] := 1 if { x := input.x }\np.q.r := 2\n', 0)],
    parseQuery('data.test.p'),
  ));
});

test('a complete rule defined twice by value is an evaluation conflict, not this stage\u2019s', () => {
  assert.throws(
    () => run('p := 1\np := 2'),
    (error) => error.code === 'eval_conflict_error',
  );
});
