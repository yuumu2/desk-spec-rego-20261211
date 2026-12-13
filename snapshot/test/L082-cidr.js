import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const dyn = (v) => ({ input: JSON.stringify({ v }) });
const dyn2 = (a, b) => ({ input: JSON.stringify({ a, b }) });
const valid = (s) => value('p := x if { net.cidr_is_valid(input.v, x) }', dyn(s));
const contains = (a, b) => value('p := x if { net.cidr_contains(input.a, input.b, x) }', dyn2(a, b));
const intersects = (a, b) => value('p := x if { net.cidr_intersects(input.a, input.b, x) }', dyn2(a, b));

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}

test('net.cidr_contains: the public examples — subnets and bare ips, v4 and v6', () => {
  assert.equal(contains('10.0.0.0/8', '10.1.0.0/24'), true);
  assert.equal(contains('172.17.0.0/24', '172.17.0.0/16'), false);
  assert.equal(contains('10.0.0.0/8', '192.168.1.0/24'), false);
  assert.equal(contains('10.0.0.0/8', '10.1.1.1/32'), true);
  assert.equal(contains('2001:4860:4860::8888/32', '2001:4860:4860:1234::8888/40'), true);
  assert.equal(contains('2001:4860::/96', '2001:4860::/32'), false);
  assert.equal(contains('10.0.0.0/8', '10.1.2.3'), true);
  assert.equal(contains('10.0.0.0/8', '192.168.1.1'), false);
  assert.equal(contains('::/0', '::/80'), true);
  assert.equal(contains('::/80', '::/79'), false);
});

test('net.cidr_contains: families never cross, except through the mapped range', () => {
  assert.equal(contains('::/0', '1.2.3.0/24'), false);
  assert.equal(contains('::/0', '1.2.3.4'), false);
  assert.equal(contains('0.0.0.0/0', '::/80'), false);
  assert.equal(contains('::/0', '::ffff:10.1.2.3'), false);
  assert.equal(contains('0.0.0.0/0', '::ffff:10.1.2.3'), true);
  assert.equal(contains('::ffff:10.0.0.0/104', '10.0.0.0/8'), true);
  assert.equal(contains('10.0.0.0/8', '::ffff:10.0.0.0/104'), true);
  assert.equal(contains('::ffff:0.0.0.0/96', '0.0.0.0/0'), true);
  assert.equal(contains('::ffff:0.0.0.0/64', '::1'), true);
  assert.equal(contains('::ffff:0.0.0.0/64', '10.1.2.3'), false);
});

test('net.cidr_contains: host bits are masked away on both sides', () => {
  assert.equal(contains('10.1.2.3/24', '10.1.2.99'), true);
  assert.equal(contains('10.1.2.3/24', '10.1.3.1'), false);
  assert.equal(contains('10.1.2.3/24', '10.1.0.0/16'), false);
});

test('net.cidr_intersects: the public examples', () => {
  assert.equal(intersects('192.168.1.0/25', '192.168.1.64/25'), true);
  assert.equal(intersects('192.168.1.0/24', '192.168.2.0/24'), false);
  assert.equal(intersects('fd1e:5bfe:8af3:9ddc::/64', 'fd1e:5bfe:8af3:9ddc:1111::/72'), true);
  assert.equal(intersects('10.1.2.3/8', '::/0'), false);
  assert.equal(intersects('0.0.0.0/0', '::/0'), false);
  assert.equal(intersects('192.168.1.77/25', '192.168.1.1/25'), true);
  assert.equal(intersects('192.168.1.77/25', '192.168.1.200/25'), false);
  assert.equal(intersects('::ffff:10.0.0.0/104', '10.0.0.0/8'), true);
});

test('net.cidr_is_valid: the public examples and the parse edges', () => {
  assert.equal(valid('192.168.1.0/24'), true);
  assert.equal(valid(''), false);
  assert.equal(valid('there goes a string'), false);
  assert.equal(valid('192.168.1.2'), false);
  assert.equal(valid('2002::1234:abcd:ffff:c0a8:101/64'), true);
  assert.equal(valid('10.0.0.0/08'), true);
  assert.equal(valid('10.0.0.0/33'), false);
  assert.equal(valid('010.0.0.0/8'), false);
  assert.equal(valid('1.2.3.04/24'), false);
  assert.equal(valid('::ffff:10.0.0.0/120'), true);
  assert.equal(valid('fe80::1%eth0/64'), false);
  assert.equal(valid('1:2:3:4:5:6:7:8::/64'), false);
  assert.equal(valid('00001::/64'), false);
  assert.equal(valid('::/000128'), true);
});

test('net.cidr_is_valid: a non-string is false, never an error', () => {
  for (const v of [123, true, null, [1], { a: 1 }]) {
    assert.equal(value('p := x if { net.cidr_is_valid(input.v, x) }', { ...dyn(v), strict: true }), false);
  }
});

test('net.cidr_contains: a bare address as the first operand is a builtin error', () => {
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_contains: invalid CIDR address: 10.1.2.3', dyn2('10.1.2.3', '10.1.2.3'));
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_contains: invalid CIDR address: ::1', dyn2('::1', '::1'));
});

test('net.cidr_contains: a second operand that is neither cidr nor ip', () => {
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_contains: not a valid textual representation of an IP address or CIDR: not-a-cidr',
    dyn2('10.0.0.0/8', 'not-a-cidr'));
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_contains: not a valid textual representation of an IP address or CIDR: 10.0.0.0/33',
    dyn2('10.0.0.0/8', '10.0.0.0/33'));
});

test('net.cidr_intersects: bare addresses are a builtin error on either side', () => {
  failure('p := x if { net.cidr_intersects(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_intersects: invalid CIDR address: 10.1.2.3', dyn2('10.1.2.3', '10.1.2.3'));
  failure('p := x if { net.cidr_intersects(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_intersects: invalid CIDR address: ::1', dyn2('10.1.2.0/24', '::1'));
});

test('operand errors: any non-string names operand 1 with its own type, in check order', () => {
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_type_error',
    'net.cidr_contains: operand 1 must be string but got number', dyn2(123, '10.0.0.0/8'));
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_type_error',
    'net.cidr_contains: operand 1 must be string but got boolean', dyn2('10.0.0.0/8', true));
  failure('p := x if { net.cidr_contains(input.a, input.b, x) }', 'eval_builtin_error',
    'net.cidr_contains: invalid CIDR address: bad', dyn2('bad', 123));
  failure('p := x if { net.cidr_intersects(input.a, input.b, x) }', 'eval_type_error',
    'net.cidr_intersects: operand 1 must be string but got null', dyn2('10.0.0.0/8', null));
});
