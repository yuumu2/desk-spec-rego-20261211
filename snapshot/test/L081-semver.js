import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const isValid = (a, opts) => value('p := semver.is_valid(input.a)', { input: JSON.stringify({ a }), ...opts });
const compare = (a, b, opts) =>
  value('p := semver.compare(input.a, input.b)', { input: JSON.stringify({ a, b }), ...opts });

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const cmpFailure = (a, b, code, message) =>
  failure('p := semver.compare(input.a, input.b)', code, message, { input: JSON.stringify({ a, b }) });

test('semver.is_valid: the public examples', () => {
  assert.equal(isValid('1.0.0'), true);
  assert.equal(isValid('1'), false);
  assert.equal(isValid(1), false);
  assert.equal(isValid('01.2.3'), false);
  assert.equal(isValid('1.02.3'), false);
  assert.equal(isValid('1.2.03'), false);
  assert.equal(isValid('1.2.3-01'), false);
  assert.equal(isValid('1.2.3-alpha.01'), false);
  assert.equal(isValid('1.2.3-'), false);
  assert.equal(isValid('1.2.3+'), false);
  assert.equal(isValid('0.0.0'), true);
  assert.equal(isValid('1.2.3-0'), true);
  assert.equal(isValid('1.2.3-0a'), true);
  assert.equal(isValid('1.2.3+01'), true);
});

test('semver.is_valid: grammar edges measured against OPA', () => {
  assert.equal(isValid('1.2.3'), true);
  assert.equal(isValid('10.20.30'), true);
  // The one relaxation: a leading lowercase "v".
  assert.equal(isValid('v1.2.3'), true);
  assert.equal(isValid('V1.2.3'), false);
  assert.equal(isValid('v1.2'), false);
  assert.equal(isValid('1.2'), false);
  assert.equal(isValid('1.2.3.4'), false);
  assert.equal(isValid(''), false);
  assert.equal(isValid(' 1.2.3'), false);
  assert.equal(isValid('1.2.3 '), false);
  assert.equal(isValid('1.2.x'), false);
  assert.equal(isValid('1.2.3-alpha'), true);
  assert.equal(isValid('1.2.3-alpha.1'), true);
  assert.equal(isValid('1.2.3-0.3.7'), true);
  assert.equal(isValid('1.2.3-00'), false);
  assert.equal(isValid('1.2.3-00a'), true);
  assert.equal(isValid('1.2.3-a-b'), true);
  assert.equal(isValid('1.2.3-a_b'), false);
  assert.equal(isValid('1.2.3--'), true);
  assert.equal(isValid('1.2.3---a'), true);
  assert.equal(isValid('1.2.3-x-y-z.-'), true);
  assert.equal(isValid('1.2.3-alpha..1'), false);
  assert.equal(isValid('1.2.3-.1'), false);
  assert.equal(isValid('1.2.3-alpha.'), false);
  assert.equal(isValid('1.2.3+build'), true);
  assert.equal(isValid('1.2.3+build.01'), true);
  assert.equal(isValid('1.2.3+a_b'), false);
  assert.equal(isValid('1.2.3++'), false);
  assert.equal(isValid('1.2.3+a+b'), false);
  assert.equal(isValid('1.2.3-+a'), false);
  assert.equal(isValid('1.2.3-ä'), false);
  assert.equal(isValid('1.2.3\n'), false);
  assert.equal(isValid('-1.2.3'), false);
});

test('semver.is_valid: core numbers are bounded by int64 max', () => {
  assert.equal(isValid('9223372036854775807.0.0'), true);
  assert.equal(isValid('0.9223372036854775807.0'), true);
  assert.equal(isValid('0.0.9223372036854775807'), true);
  assert.equal(isValid('9223372036854775808.0.0'), false);
  assert.equal(isValid('0.9223372036854775808.0'), false);
  assert.equal(isValid('0.0.9223372036854775808'), false);
  assert.equal(isValid('v9223372036854775808.0.0'), false);
  assert.equal(isValid('18446744073709551615.0.0'), false);
  // Prerelease and build identifiers carry no such bound.
  assert.equal(isValid('1.2.3-99999999999999999999999999'), true);
  assert.equal(isValid('1.2.3+99999999999999999999999999'), true);
});

test('semver.is_valid: a non-string operand is false, never an error', () => {
  for (const bad of [42, 1.5, 0, true, false, null, [1, 2], { k: 1 }]) {
    assert.equal(isValid(bad), false);
    assert.equal(isValid(bad, { strict: true }), false);
  }
  assert.equal(isValid('1', { strict: true }), false);
});

test('semver.compare: the public examples', () => {
  assert.equal(compare('1.0.0', '2.0.0'), -1);
  assert.equal(compare('2.0.0', '1.0.0'), 1);
  assert.equal(compare('1.0.0', '1.0.0'), 0);
  assert.equal(compare('1.2.3-0', '1.2.3-1'), -1);
  assert.equal(compare('1.2.3+01', '1.2.3+2'), 0);
});

test('semver.compare: precedence rules measured against OPA', () => {
  const chain = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta',
    '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0'];
  for (let i = 0; i + 1 < chain.length; i++) {
    assert.equal(compare(chain[i], chain[i + 1]), -1);
    assert.equal(compare(chain[i + 1], chain[i]), 1);
    assert.equal(compare(chain[i], chain[i]), 0);
  }
  assert.equal(compare('2.0.0', '10.0.0'), -1);
  assert.equal(compare('0.9.9', '1.0.0'), -1);
  // Numeric prerelease identifiers precede alphanumeric ones and
  // compare by value, however long; alphanumeric by ASCII order.
  assert.equal(compare('1.2.3-1', '1.2.3-alpha'), -1);
  assert.equal(compare('1.2.3-a.2', '1.2.3-a.10'), -1);
  assert.equal(compare('1.2.3-99999999999999999999999999', '1.2.3-2'), 1);
  assert.equal(compare('1.2.3-18446744073709551616', '1.2.3-2'), 1);
  assert.equal(compare('1.2.3-a-b', '1.2.3-a.c'), 1);
  assert.equal(compare('1.2.3-x-y-z.-', '1.2.3-x-y-z'), 1);
  assert.equal(compare('1.2.3-0', '1.2.3-00a'), -1);
  // A shorter prerelease list that is a prefix comes first.
  assert.equal(compare('1.2.3-a', '1.2.3-a.0'), -1);
  assert.equal(compare('1.2.3-alpha', '1.2.3-alpha.0'), -1);
  // Build metadata is ignored; the "v" prefix is not part of the version.
  assert.equal(compare('1.2.3+a', '1.2.3+b'), 0);
  assert.equal(compare('1.2.3-alpha+x', '1.2.3-alpha+y'), 0);
  assert.equal(compare('v1.2.3', '1.2.3'), 0);
  assert.equal(compare('1.2.3', 'v1.2.4'), -1);
});

test('semver.compare: invalid strings are eval_builtin_error in strict mode', () => {
  cmpFailure('1', '1.0.0', 'eval_builtin_error',
    'semver.compare: operand 1: string "1" is not a valid SemVer');
  cmpFailure('1.0.0', '1', 'eval_builtin_error',
    'semver.compare: operand 2: string "1" is not a valid SemVer');
  cmpFailure('1.02.3', '1.2.3', 'eval_builtin_error',
    'semver.compare: operand 1: string "1.02.3" is not a valid SemVer');
  cmpFailure('1.2.3', '1.2.3-01', 'eval_builtin_error',
    'semver.compare: operand 2: string "1.2.3-01" is not a valid SemVer');
  cmpFailure('1.2.3-', '1.2.3', 'eval_builtin_error',
    'semver.compare: operand 1: string "1.2.3-" is not a valid SemVer');
  cmpFailure('9223372036854775808.0.0', '1.0.0', 'eval_builtin_error',
    'semver.compare: operand 1: string "9223372036854775808.0.0" is not a valid SemVer');
  // The string in the message is Go-quoted.
  cmpFailure('a"b', '1.0.0', 'eval_builtin_error',
    'semver.compare: operand 1: string "a\\"b" is not a valid SemVer');
  cmpFailure('a\nb', '1.0.0', 'eval_builtin_error',
    'semver.compare: operand 1: string "a\\nb" is not a valid SemVer');
  cmpFailure('a' + String.fromCharCode(1) + 'b', '1.0.0', 'eval_builtin_error',
    'semver.compare: operand 1: string "a\\x01b" is not a valid SemVer');
  cmpFailure('é', '1.0.0', 'eval_builtin_error',
    'semver.compare: operand 1: string "é" is not a valid SemVer');
  // Operand 1 is parsed before operand 2.
  cmpFailure('1', '2', 'eval_builtin_error',
    'semver.compare: operand 1: string "1" is not a valid SemVer');
});

test('semver.compare: wrong types are eval_type_error, checked before parsing', () => {
  for (const [bad, type] of [[42, 'number'], [1.5, 'number'], [true, 'boolean'],
    [null, 'null'], [[1, 2], 'array'], [{ k: 1 }, 'object']]) {
    cmpFailure(bad, '1.2.3', 'eval_type_error',
      `semver.compare: operand 1 must be string but got ${type}`);
    cmpFailure('1.2.3', bad, 'eval_type_error',
      `semver.compare: operand 2 must be string but got ${type}`);
  }
  // Both operands are type-checked before either is parsed.
  cmpFailure(42, '1', 'eval_type_error',
    'semver.compare: operand 1 must be string but got number');
  cmpFailure('1', 42, 'eval_type_error',
    'semver.compare: operand 2 must be string but got number');
});
