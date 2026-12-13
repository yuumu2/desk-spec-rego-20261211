import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';

const run = (source, { query = 'data.test.p', input, strict = false } = {}) =>
  rego({ modules: [`package test\n${source}`], query, input, strict });
const value = (source, opts) => {
  const rows = JSON.parse(run(source, opts));
  return rows.length === 0 ? undefined : rows[0].expressions[0].value;
};
const parsed = (s) => value('p := x if { uri.parse(input.v, x) }', { input: JSON.stringify({ v: s }) });
const valid = (s) => value('p := x if { uri.is_valid(input.v, x) }', { input: JSON.stringify({ v: s }) });

function failure(source, code, message, opts = {}) {
  assert.throws(() => run(source, { strict: true, ...opts }), (error) => {
    assert.deepEqual([error.name, error.code, error.message], ['RegoError', code, message]);
    return true;
  });
  assert.equal(run(source, opts), '[]');
}
const parseFailure = (s, message) => failure('p := x if { uri.parse(input.v, x) }',
  'eval_builtin_error', message, { input: JSON.stringify({ v: s }) });

test('uri.parse: the public examples — full url, parts omitted when empty', () => {
  assert.deepEqual(parsed('https://example.com:8080/api?q=1#top'), {
    scheme: 'https', hostname: 'example.com', port: '8080',
    path: '/api', raw_path: '/api', raw_query: 'q=1', fragment: 'top',
  });
  assert.deepEqual(parsed('https://example.com/path'), {
    scheme: 'https', hostname: 'example.com', path: '/path', raw_path: '/path',
  });
  assert.deepEqual(parsed('https://example.com:443/path'), {
    scheme: 'https', hostname: 'example.com', port: '443', path: '/path', raw_path: '/path',
  });
  assert.deepEqual(parsed('https://example.com?q=1#frag'), {
    scheme: 'https', hostname: 'example.com', raw_query: 'q=1', fragment: 'frag',
  });
  assert.deepEqual(parsed(''), {});
  assert.deepEqual(parsed('mailto:user@example.com'), { scheme: 'mailto' });
});

test('uri.parse: ipv6 hostname, percent-encoded path and raw_path', () => {
  assert.deepEqual(parsed('http://[::1]:8080/path'), {
    scheme: 'http', hostname: '::1', port: '8080', path: '/path', raw_path: '/path',
  });
  assert.deepEqual(parsed('https://example.com/path%2Fwith%2Fslashes'), {
    scheme: 'https', hostname: 'example.com',
    path: '/path/with/slashes', raw_path: '/path%2Fwith%2Fslashes',
  });
  assert.deepEqual(parsed('https://example.com/plain/path'), {
    scheme: 'https', hostname: 'example.com', path: '/plain/path', raw_path: '/plain/path',
  });
});

test('uri.parse: raw_path is the input text only when Go would keep a RawPath', () => {
  assert.equal(parsed('https://example.com/a%21b').raw_path, '/a!b');
  assert.equal(parsed('https://example.com/a%27b').raw_path, "/a'b");
  assert.equal(parsed('https://example.com/a%2Ab').raw_path, '/a*b');
  assert.equal(parsed('https://example.com/a%28b%29').raw_path, '/a(b)');
  assert.equal(parsed('http://example.com/%41%42').raw_path, '/%41%42');
  assert.equal(parsed('http://example.com/%24').raw_path, '/%24');
  assert.equal(parsed('http://example.com/%20').raw_path, '/ ');
  assert.equal(parsed('http://example.com/%e3%81%82').raw_path, '/%e3%81%82');
  assert.equal(parsed('http://example.com/%E3%81%82').raw_path, '/あ');
  assert.equal(parsed('http://example.com/a b').raw_path, '/a b');
});

test('uri.parse: scheme is lowercased, hostname case is kept, userinfo is dropped', () => {
  assert.deepEqual(parsed('HTTP://EXAMPLE.COM/PATH'), {
    scheme: 'http', hostname: 'EXAMPLE.COM', path: '/PATH', raw_path: '/PATH',
  });
  assert.deepEqual(parsed('http://user:pass@example.com/'), {
    scheme: 'http', hostname: 'example.com', path: '/', raw_path: '/',
  });
  assert.deepEqual(parsed('http://user:pass@[fe80::1%25eth0]:8080/p?q#f'), {
    scheme: 'http', hostname: 'fe80::1%eth0', port: '8080',
    path: '/p', raw_path: '/p', raw_query: 'q', fragment: 'f',
  });
});

test('uri.parse: opaque parts, relative references, query and fragment splitting', () => {
  assert.deepEqual(parsed('urn:isbn:12345'), { scheme: 'urn' });
  assert.deepEqual(parsed('a:b?c#d'), { scheme: 'a', raw_query: 'c', fragment: 'd' });
  assert.deepEqual(parsed('foo'), { path: 'foo', raw_path: 'foo' });
  assert.deepEqual(parsed('//h/p'), { hostname: 'h', path: '/p', raw_path: '/p' });
  assert.deepEqual(parsed('?q'), { raw_query: 'q' });
  assert.deepEqual(parsed('#f'), { fragment: 'f' });
  assert.deepEqual(parsed('http://example.com/foo?'), {
    scheme: 'http', hostname: 'example.com', path: '/foo', raw_path: '/foo',
  });
  assert.deepEqual(parsed('http://example.com/foo??'), {
    scheme: 'http', hostname: 'example.com', path: '/foo', raw_path: '/foo', raw_query: '?',
  });
  assert.deepEqual(parsed('http://example.com/?q=%zz'), {
    scheme: 'http', hostname: 'example.com', path: '/', raw_path: '/', raw_query: 'q=%zz',
  });
});

test('uri.parse: percent-encoded host bytes must be >= 0x80 or % itself', () => {
  assert.equal(parsed('http://h%c3%a9/').hostname, 'hé');
  assert.equal(parsed('http://a%25b/').hostname, 'a%b');
  parseFailure('http://exa%6dple.com/',
    'uri.parse: parse "http://exa%6dple.com/": invalid URL escape "%6d"');
  parseFailure('http://h%41/',
    'uri.parse: parse "http://h%41/": invalid URL escape "%41"');
});

test('uri.parse: host character scan, port errors and their order', () => {
  parseFailure('http://exam|ple.com/',
    'uri.parse: parse "http://exam|ple.com/": invalid character "|" in host name');
  parseFailure('http://ex ample.com/',
    'uri.parse: parse "http://ex ample.com/": invalid character " " in host name');
  parseFailure('http://example.com:abc/',
    'uri.parse: parse "http://example.com:abc/": invalid port ":abc" after host');
  parseFailure('http://example.com:٣٤/',
    'uri.parse: parse "http://example.com:٣٤/": invalid port ":٣٤" after host');
  parseFailure('http://ex ample.com:abc/',
    'uri.parse: parse "http://ex ample.com:abc/": invalid port ":abc" after host');
  assert.equal(parsed('http://foo]bar/').hostname, 'foo]bar');
  assert.equal(parsed('http://example.com:/').hostname, 'example.com');
  assert.equal(parsed('http://example.com:99999999999999999999/').port, '99999999999999999999');
});

test('uri.parse: bracketed hosts go through netip.ParseAddr', () => {
  parseFailure('http://[::1',
    'uri.parse: parse "http://[::1": missing \']\' in host');
  parseFailure('http://[1.2.3.4]/',
    'uri.parse: parse "http://[1.2.3.4]/": invalid IP-literal');
  parseFailure('http://foo[bar]/',
    'uri.parse: parse "http://foo[bar]/": invalid IP-literal');
  parseFailure('http://[]/',
    'uri.parse: parse "http://[]/": invalid host: ParseAddr(""): unable to parse IP');
  parseFailure('http://[1::2::3]/',
    'uri.parse: parse "http://[1::2::3]/": invalid host: ParseAddr("1::2::3"): multiple :: in address (at ":3")');
  parseFailure('http://[::ffff:1.2.3.256]/',
    'uri.parse: parse "http://[::ffff:1.2.3.256]/": invalid host: ParseAddr("::ffff:1.2.3.256"): IPv4 field has value >255');
  parseFailure('http://[fe80::1%25]/',
    'uri.parse: parse "http://[fe80::1%25]/": invalid host: ParseAddr("fe80::1%"): zone must be a non-empty string');
  assert.equal(parsed('http://[::ffff:1.2.3.4]/').hostname, '::ffff:1.2.3.4');
  assert.equal(parsed('http://[fe80::1%25a%62c]/').hostname, 'fe80::1%abc');
});

test('uri.parse: the port split depends on the scheme — http/https strict, others last-colon', () => {
  assert.deepEqual(parsed('ftp://a:b:80/'), {
    scheme: 'ftp', hostname: 'a:b', port: '80', path: '/', raw_path: '/',
  });
  assert.deepEqual(parsed('//a:b:80/'), { hostname: 'a:b', port: '80', path: '/', raw_path: '/' });
  assert.equal(parsed('ftp://a:b:/').hostname, 'a:b');
  parseFailure('ftp://a:b/',
    'uri.parse: parse "ftp://a:b/": invalid port ":b" after host');
  assert.equal(parsed('ftp://a::80/').hostname, 'a:');
  parseFailure('http://a:b:80/',
    'uri.parse: parse "http://a:b:80/": invalid port ":b:80" after host');
  parseFailure('https://a:80:90/',
    'uri.parse: parse "https://a:80:90/": invalid port ":80:90" after host');
  parseFailure('ftp://a:b:c/',
    'uri.parse: parse "ftp://a:b:c/": invalid port ":c" after host');
  parseFailure('//a:b:c/',
    'uri.parse: parse "//a:b:c/": invalid port ":c" after host');
});

test('uri.parse: userinfo is validated after the host', () => {
  parseFailure('http://a<b@example.com/',
    'uri.parse: parse "http://a<b@example.com/": net/url: invalid userinfo');
  parseFailure('http://user name@example.com/',
    'uri.parse: parse "http://user name@example.com/": net/url: invalid userinfo');
  parseFailure('http://a<b@example.com:bad/',
    'uri.parse: parse "http://a<b@example.com:bad/": invalid port ":bad" after host');
  parseFailure('http://user%zz@example.com/',
    'uri.parse: parse "http://user%zz@example.com/": invalid URL escape "%zz"');
  assert.equal(parsed('http://user%41@example.com/').hostname, 'example.com');
  assert.equal(parsed('http://us@er@host/').hostname, 'host');
});

test('uri.parse: scheme, colon-segment, control and fragment errors', () => {
  parseFailure(':',
    'uri.parse: parse ":": missing protocol scheme');
  parseFailure('1http://x',
    'uri.parse: parse "1http://x": first path segment in URL cannot contain colon');
  parseFailure('a%zz:b',
    'uri.parse: parse "a%zz:b": first path segment in URL cannot contain colon');
  parseFailure('http://example.com/\n',
    'uri.parse: parse "http://example.com/\\n": net/url: invalid control character in URL');
  parseFailure('http://example.com/%zz#%zz',
    'uri.parse: parse "http://example.com/%zz": invalid URL escape "%zz"');
  parseFailure('http://example.com/#%zz',
    'uri.parse: parse "http://example.com/#%zz": invalid URL escape "%zz"');
  parseFailure('http://a<b@h/?q#%zz',
    'uri.parse: parse "http://a<b@h/?q": net/url: invalid userinfo');
});

test('uri.is_valid: the public examples and the empty string', () => {
  assert.equal(valid('https://example.com/path?q=1'), true);
  assert.equal(valid(''), false);
  assert.equal(valid('http://[invalid'), false);
  assert.equal(valid('http://exa%6dple.com/'), false);
  assert.equal(valid('http://a<b@example.com/'), false);
  assert.equal(valid('http://user name@example.com/'), false);
  assert.equal(valid('http://example.com:٣٤/'), false);
  assert.equal(valid('http://foo]bar/'), true);
  assert.equal(valid(' '), true);
  assert.equal(valid('mailto:user@example.com'), true);
});

test('uri: bad operand types — parse raises the operand error, is_valid just says false', () => {
  failure('p := x if { uri.parse(input.v, x) }',
    'eval_type_error', 'uri.parse: operand 1 must be string but got number', { input: '{"v": 5}' });
  failure('p := x if { uri.parse(input.v, x) }',
    'eval_type_error', 'uri.parse: operand 1 must be string but got array', { input: '{"v": [1]}' });
  assert.equal(value('p := x if { uri.is_valid(input.v, x) }', { input: '{"v": 5}', strict: true }), false);
  assert.equal(value('p := x if { uri.is_valid(input.v, x) }', { input: '{"v": null}', strict: true }), false);
  assert.equal(value('p := x if { uri.is_valid(input.v, x) }', { input: '{"v": {"a": 1}}', strict: true }), false);
});
