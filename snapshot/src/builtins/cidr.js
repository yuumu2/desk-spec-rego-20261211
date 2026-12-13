// L082-cidr: net.cidr_is_valid, net.cidr_contains, net.cidr_intersects (Go's net.ParseCIDR
// and ParseIP). Its row is in DESIGN.md "Leaves".
//
// Everything below is a byte-level port of Go 1.27's net parsing (the version the real
// OPA v1.23.0 binary is built with), measured exhaustively against that binary before
// implementation:
//
//   parseIPv4: a dotted quad; each field is 1+ ASCII digits, value <= 255, and a field
//     of 2+ digits may not start with '0' ("010.0.0.0" and "1.2.3.04" fail). Exactly
//     four fields, the whole string consumed.
//   parseIPv6: hex groups of 1-4 digits (a 5-digit group fails even when its value
//     would fit, "00001::"), at most one "::" (which must compress at least one group:
//     "1:2:3:4:5:6:7:8::" and "::1:2:3:4:5:6:7:8" fail), an embedded dotted quad only
//     as the last 32 bits (starting at byte 12, or anywhere with a "::" before it),
//     no zone ('%' fails anywhere). No trailing single ':'.
//   parseCIDR: split at the first '/'; the address is parseIPv4 (mask space 32) or
//     parseIPv6 (mask space 128); the mask is Go's simpleDecimal — ASCII digits only,
//     leading zeros fine ("08", "000128" for IPv6), sign/space/empty fail, the value
//     must fit the address's mask space. Host bits in the address are allowed.
//
// The three builtins then work on address ranges, with one Go/OPA family rule that the
// differential battery pinned down: an IPv4-mapped IPv6 address (bytes 0-9 zero, bytes
// 10-11 0xff) counts as IPv4. A bare mapped IP is an IPv4 point; a mapped CIDR whose
// mask is /96 or longer is the IPv4 range with mask bits-96 ("::ffff:10.0.0.0/104" is
// 10.0.0.0/8, "::ffff:0.0.0.0/97" is 0.0.0.0/1), while a mapped CIDR with a shorter
// mask stays an IPv6 range ("::ffff:0.0.0.0/64" contains "::1" but no IPv4 point).
// Ranges of different families never contain or intersect each other ("::/0" does not
// contain "10.1.2.3" nor "::ffff:10.1.2.3", "0.0.0.0/0" does not intersect "::/0").
//
// Errors, in the order they surface (measured): operand 1's type, then operand 1's
// CIDR parse, then operand 2's type, then operand 2's parse. A non-string operand of
// net.cidr_contains / net.cidr_intersects is eval_type_error naming "operand 1" with
// that operand's type, whichever position it sits in (OPA's own wording). A bad first
// CIDR is eval_builtin_error "invalid CIDR address: <text>"; a bad second operand of
// net.cidr_intersects reads the same; of net.cidr_contains the second operand may be
// a bare IP, and only when it is neither CIDR nor IP does it fail, with
// "not a valid textual representation of an IP address or CIDR: <text>".
// net.cidr_is_valid never raises: a non-string is false, a string is true exactly
// when parseCIDR succeeds (a bare IP is false). In non-strict mode any error leaves
// the call undefined, as usual. None of the three names is in the evaluator's
// SIMPLE_BUILTINS stopgap at cee8630, so registration alone is reached.

import { builtinError, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { num } from '../core/number.js';
import { objectOf } from '../core/value.js';

const IS_VALID = 'net.cidr_is_valid';
const CONTAINS = 'net.cidr_contains';
const INTERSECTS = 'net.cidr_intersects';

const isDigit = (ch) => ch >= '0' && ch <= '9';
const isHex = (ch) => isDigit(ch) || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
const hexValue = (ch) => (isDigit(ch) ? ch.charCodeAt(0) - 48 : (ch.toLowerCase().charCodeAt(0) - 87));

/** Go's parseIPv4: the 4 bytes of a dotted quad, or null. */
function parseIPv4Bytes(s) {
  const bytes = [];
  let i = 0;
  for (let part = 0; part < 4; part += 1) {
    let v = 0;
    let digits = 0;
    const start = i;
    while (i < s.length && isDigit(s[i])) {
      v = v * 10 + (s.charCodeAt(i) - 48);
      digits += 1;
      i += 1;
      if (v > 255) return null;
    }
    if (digits === 0) return null;
    if (digits > 1 && s[start] === '0') return null;
    bytes.push(v);
    if (part < 3) {
      if (s[i] !== '.') return null;
      i += 1;
    }
  }
  return i === s.length ? bytes : null;
}

/** Go's parseIPv6 (zone-less): the 16 bytes, or null. */
function parseIPv6Bytes(s) {
  const ip = new Array(16).fill(0);
  let str = s;
  let ellipsis = -1;
  if (str.startsWith('::')) {
    ellipsis = 0;
    str = str.slice(2);
    if (str.length === 0) return ip;
  } else if (str[0] === ':') {
    return null;
  }
  let i = 0;
  let pos = 0;
  while (i < 16) {
    let v = 0;
    let digits = 0;
    const groupStart = pos;
    while (pos < str.length && isHex(str[pos])) {
      v = v * 16 + hexValue(str[pos]);
      digits += 1;
      pos += 1;
    }
    if (digits === 0) return null;
    if (pos < str.length && str[pos] === '.') {
      if (ellipsis < 0 && i !== 12) return null;
      if (i + 4 > 16) return null;
      const v4 = parseIPv4Bytes(str.slice(groupStart));
      if (v4 === null) return null;
      for (let k = 0; k < 4; k += 1) ip[i + k] = v4[k];
      i += 4;
      pos = str.length;
      break;
    }
    if (digits > 4) return null;
    ip[i] = v >> 8;
    ip[i + 1] = v & 0xff;
    i += 2;
    if (pos >= str.length) break;
    if (str[pos] !== ':') return null;
    pos += 1;
    if (pos >= str.length) return null;
    if (str[pos] === ':') {
      if (ellipsis >= 0) return null;
      ellipsis = i;
      pos += 1;
      if (pos >= str.length) break;
    }
  }
  if (pos < str.length) return null;
  if (i < 16) {
    if (ellipsis < 0) return null;
    const n = 16 - i;
    for (let k = i - 1; k >= ellipsis; k -= 1) ip[k + n] = ip[k];
    for (let k = ellipsis; k < ellipsis + n; k += 1) ip[k] = 0;
  } else if (ellipsis >= 0) {
    return null;
  }
  return ip;
}

/** Go's ParseIP, byte level: 4 or 16 bytes, or null. */
function parseIPBytes(text) {
  if (typeof text !== 'string') return null;
  return text.includes(':') ? parseIPv6Bytes(text) : parseIPv4Bytes(text);
}

/**
 * Go's ParseCIDR, byte level: {bytes, bits} — the address bytes as written (4 for a
 * dotted quad, 16 for a colon address) and the mask length — or null.
 */
function parseCIDRBytes(text) {
  if (typeof text !== 'string') return null;
  const slash = text.indexOf('/');
  if (slash < 0) return null;
  const addr = text.slice(0, slash);
  const maskText = text.slice(slash + 1);
  let bytes = parseIPv4Bytes(addr);
  let total = 32;
  if (bytes === null) {
    bytes = parseIPv6Bytes(addr);
    total = 128;
    if (bytes === null) return null;
  }
  if (maskText.length === 0) return null;
  let bits = 0;
  for (let k = 0; k < maskText.length; k += 1) {
    if (!isDigit(maskText[k])) return null;
    bits = bits * 10 + (maskText.charCodeAt(k) - 48);
    if (bits > total) return null;
  }
  return { bytes, bits };
}

const isMapped = (bytes) => bytes.length === 16
  && bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff;

function toBig(bytes) {
  let v = 0n;
  for (const b of bytes) v = (v << 8n) | BigInt(b);
  return v;
}

/** The {fam, lo, hi} range of a parsed CIDR, under the mapped-address family rule. */
function rangeOf({ bytes, bits }) {
  if (isMapped(bytes) && bits >= 96) {
    const shift = BigInt(32 - (bits - 96));
    const lo = (toBig(bytes.slice(12)) >> shift) << shift;
    return { fam: 4, lo, hi: lo + (1n << shift) - 1n };
  }
  const total = bytes.length === 4 ? 32 : 128;
  const shift = BigInt(total - bits);
  const lo = (toBig(bytes) >> shift) << shift;
  return { fam: bytes.length === 4 ? 4 : 6, lo, hi: lo + (1n << shift) - 1n };
}

/** The {fam, value} point of a parsed bare IP, under the mapped-address family rule. */
function pointOf(bytes) {
  if (isMapped(bytes)) return { fam: 4, value: toBig(bytes.slice(12)) };
  return { fam: bytes.length === 4 ? 4 : 6, value: toBig(bytes) };
}

function stringOperand(name, value) {
  if (typeof value !== 'string') throw operandTypeError(name, 1, value, 'string');
  return value;
}

function cidrOperand(name, value) {
  const parsed = parseCIDRBytes(value);
  if (parsed === null) throw builtinError(name, `invalid CIDR address: ${value}`);
  return parsed;
}

function cidrIsValid(s) {
  if (typeof s !== 'string') return false;
  return parseCIDRBytes(s) !== null;
}

function cidrContains(a, b) {
  const net = cidrOperand(CONTAINS, stringOperand(CONTAINS, a));
  stringOperand(CONTAINS, b);
  const netRange = rangeOf(net);
  const sub = parseCIDRBytes(b);
  if (sub !== null) {
    const subRange = rangeOf(sub);
    return netRange.fam === subRange.fam && subRange.lo >= netRange.lo && subRange.hi <= netRange.hi;
  }
  const ip = parseIPBytes(b);
  if (ip === null) {
    throw builtinError(CONTAINS, `not a valid textual representation of an IP address or CIDR: ${b}`);
  }
  const point = pointOf(ip);
  return point.fam === netRange.fam && point.value >= netRange.lo && point.value <= netRange.hi;
}

function cidrIntersects(a, b) {
  const left = cidrOperand(INTERSECTS, stringOperand(INTERSECTS, a));
  const right = cidrOperand(INTERSECTS, stringOperand(INTERSECTS, b));
  const l = rangeOf(left);
  const r = rangeOf(right);
  return l.fam === r.fam && l.lo <= r.hi && r.lo <= l.hi;
}

defineBuiltin('net.cidr_is_valid', { fn: ([s]) => cidrIsValid(s) });
defineBuiltin('net.cidr_contains', { fn: ([a, b]) => cidrContains(a, b) });
defineBuiltin('net.cidr_intersects', { fn: ([a, b]) => cidrIntersects(a, b) });

const bytesObject = (bytes) => objectOf([['bytes', bytes.map((b) => num(b))]]);

/** parseIP(text): the address of the IP `text` ({bytes}), or null. */
export function parseIP(text) {
  const bytes = parseIPBytes(text);
  return bytes === null ? null : bytesObject(bytes);
}

/** parseCIDR(text): the {ip, bits} prefix of the CIDR `text`, or null. */
export function parseCIDR(text) {
  const parsed = parseCIDRBytes(text);
  if (parsed === null) return null;
  return objectOf([['ip', bytesObject(parsed.bytes)], ['bits', num(parsed.bits)]]);
}
