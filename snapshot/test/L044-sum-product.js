import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (rules, input = '{}', strict = true) => rego({
  modules: [`package test\n${rules}`], query: 'data.test.p = x', input, strict,
});

function check(expr, expected, rules = '') {
  const result = run(`${rules}\np := ${expr}`);
  assert.equal(/"x":([^,}]+)/.exec(result)?.[1], expected, expr);
}

test('sum and product preserve array duplicates and count set members once', () => {
  check('sum([2,2,-3])', '1');
  check('product([2,2,-3])', '-12');
  check('sum({2,2,-3})', '-1');
  check('product({2,2,-3})', '-6');
  check('sum([-4])', '-4');
  check('product({7})', '7');
  for (const empty of ['[]', 'set()']) {
    check(`sum(${empty})`, '0');
    check(`product(${empty})`, '1');
  }
  assert.match(run('p := x if { sum([1,2,3,4], x) }'), /"x":10}/);
});

test('integer-valued decimals and exponents accumulate exactly', () => {
  check('sum([49649733057,1])', '49649733058');
  check('sum([1e20,1])', '100000000000000000001');
  check('product([10000000000000000000,3])', '30000000000000000000');
  check('product([100000000000000000000,3])', '300000000000000000000');
  check('sum([1.0,2e3,0.5e1,-0.0])', '2006');
  check('product([100000,100000,100000])', '1000000000000000');
});

test('sum rounds each addition at 64 bits', () => {
  check('sum([0.1,0.2])', '0.3');
  check('sum([1.1,2.2,3.3])', '6.6000000000000000003');
  check('sum([0.1,0.1,0.1])', '0.3');
  check('sum([1.5,2.5])', '4');
  check('sum([2.5,2.5])', '5');
  // 2^66 <= 1e20 < 2^67, so the spacing is 2^(66-63) = 8.
  check('sum([1e20,0.5])', '100000000000000000000');
  check('sum([1e20,-1e20,0.5])', '0.5');
  check('sum({1e20,-1e20,0.5})', '0');
});

test('product rounds each multiplication at 53 bits', () => {
  check('product([1.1,2.2])', '2.4200000000000004');
  check('product({2.2,1.1})', '2.4200000000000004');
  check('product([0.1,0.2])', '0.02');
  check('product([0.1,0.1,0.1])', '0.001');
  check('product([1.5,2])', '3');
  check('product([0.1,0.2,0.3])', '0.006');
  check('product([2.5,4])', '10');
  check('product([2,1.1,2.2])', '4.840000000000001');
});

function fails(rules, input, message) {
  assert.throws(() => run(rules, input), (err) => {
    assert.deepEqual([err.name, err.code, err.message], ['RegoError', 'eval_type_error', message]);
    return true;
  });
  assert.equal(run(rules, input, false), '[]');
}

test('strict errors identify the operand or first invalid element', () => {
  for (const [x, type] of [['abc', 'string'], [42, 'number'], [{ a: 1 }, 'object']]) {
    fails('p := sum(input.x)', JSON.stringify({ x }),
      `sum: operand 1 must be one of {set, array} but got ${type}`);
  }
  for (const [name, x, type] of [
    ['sum', [1, 'a'], 'string'], ['sum', [true], 'boolean'],
    ['product', [1, null], 'null'], ['product', [0, 0.5, false, 'a'], 'boolean'],
  ]) {
    fails(`p := ${name}(input.x)`, JSON.stringify({ x }),
      `${name}: operand 1 must be array of numbers but got array containing ${type}`);
  }
  fails('q contains 1\nq contains "a"\np := sum(q)', '{}',
    'sum: operand 1 must be set of numbers but got set containing string');
});

test('missing operands are undefined in both modes', () => {
  for (const strict of [true, false]) {
    assert.equal(run('p := sum(input.missing)', '{}', strict), '[]');
  }
});

test('aggregates compose with virtual documents, comprehensions and arithmetic', () => {
  check('sum([x | x := q[_]])', '6', 'q := [1,2,3]');
  check('sum([1,2]) + product([3,4])', '15');
});
