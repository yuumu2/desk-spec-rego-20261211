// L090-time-rfc3339: time.parse_rfc3339_ns in UTC. Its row is in DESIGN.md "Leaves".
//
// The builtin is OPA v1.23.0's, which is Go's time.Parse with the layout
// "2006-01-02T15:04:05Z07:00" (time.RFC3339), followed by an int64-nanosecond
// range check. Everything below is measured against the real OPA v1.23.0 binary:
//
//   Parse, field by field: a 4-digit year, a 2-digit month, a 2-digit day, the
//   literal 'T', an hour of 1 or 2 digits, a 2-digit minute, a 2-digit second,
//   an optional fraction ('.' or ',' then 1+ digits, truncated past 9 digits),
//   and a zone: 'Z' or a signed offset of exactly 2 digits, ':', 2 digits.
//   A field that does not match is eval_builtin_error
//   `parsing time "<text>" as "2006-01-02T15:04:05Z07:00": cannot parse
//   "<remaining>" as "<layout element>"` (a bad zone is reported whole, as
//   "Z07:00"); text left over after the zone is
//   `parsing time "<text>": extra text: "<extra>"` (Go's %q quoting).
//   Each field's range is checked the moment it is parsed, before the next
//   field is read — month 1-12, hour 0-23, minute 0-59, second 0-59 (a leap
//   second, 60, is out of range), zone minute 0-60, zone hour 0-24 — with
//   `parsing time "<text>": <field> out of range` ("time zone offset minute /
//   hour out of range" for the zone). The day is the exception: it is checked
//   last, after the extra-text check, against the month's length in the
//   proleptic Gregorian calendar (leap years divisible by 4, except centuries
//   not divisible by 400), as "day out of range".
//   The instant is the wall time minus the zone offset ('-00:00' is 0, like
//   '+00:00'); its nanoseconds since the epoch must fit an int64, else
//   eval_builtin_error `time outside of valid range` (the extremes are
//   1677-09-21T00:12:43.145224192Z and 2262-04-11T23:47:16.854775807Z).
//   A non-string operand is the usual eval_type_error. In non-strict mode any
//   of these errors leaves the call undefined — the evaluator's split.
//
// civilOf(ns) is the shared export for the calendar leaves below this one
// (L091-L093): the UTC civil time of a nanosecond count (a bigint), as
// {year, month, day, hour, minute, second, nanos, weekday, yday} of plain
// numbers — weekday in Go's numbering (Sunday 0 to Saturday 6), yday the
// 1-based day of the year. The calendar is proleptic Gregorian throughout.

import { CODES, regoError } from '../core/errors.js';
import { num } from '../core/number.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const NAME = 'time.parse_rfc3339_ns';
const LAYOUT = '2006-01-02T15:04:05Z07:00';
const MIN_NS = -(2n ** 63n);
const MAX_NS = 2n ** 63n - 1n;
const SEC_NS = 1000000000n;
const DAY_NS = 86400n * SEC_NS;

const isDigit = (ch) => ch >= '0' && ch <= '9';

const GO_ESCAPES = {
  '"': '\\"', '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t',
  '\x07': '\\a', '\b': '\\b', '\f': '\\f', '\v': '\\v',
};
const GO_PRINT = /^[\p{L}\p{M}\p{N}\p{P}\p{S} ]$/u;

/** Go's strconv.Quote: the double-quoted Go string literal of `s`. */
function goQuote(s) {
  let out = '"';
  for (const ch of s) {
    const esc = GO_ESCAPES[ch];
    if (esc !== undefined) { out += esc; continue; }
    const cp = ch.codePointAt(0);
    if (cp < 0x20 || cp === 0x7f) out += `\\x${cp.toString(16).padStart(2, '0')}`;
    else if (GO_PRINT.test(ch)) out += ch;
    else if (cp < 0x10000) out += `\\u${cp.toString(16).padStart(4, '0')}`;
    else out += `\\U${cp.toString(16).padStart(8, '0')}`;
  }
  return `${out}"`;
}

const cannotParse = (value, rest, elem) => {
  throw regoError(CODES.evalBuiltin,
    `${NAME}: parsing time ${goQuote(value)} as ${goQuote(LAYOUT)}: cannot parse ${goQuote(rest)} as ${goQuote(elem)}`);
};

const rangeError = (value, message) => {
  throw regoError(CODES.evalBuiltin, `${NAME}: parsing time ${goQuote(value)}: ${message}`);
};

/** Go's getnum with fixed width: exactly `width` digits at `pos`, else the cannot-parse error. */
function getnumFixed(value, pos, width, elem) {
  const rest = value.slice(pos);
  if (rest.length < width) cannotParse(value, rest, elem);
  let n = 0;
  for (let i = 0; i < width; i += 1) {
    if (!isDigit(rest[i])) cannotParse(value, rest, elem);
    n = n * 10 + (rest.charCodeAt(i) - 48);
  }
  return [n, pos + width];
}

/** Go's getnum without fixed width (the hour): 1 or 2 digits at `pos`. */
function getnumFlex(value, pos, elem) {
  const rest = value.slice(pos);
  if (!isDigit(rest[0])) cannotParse(value, rest, elem);
  let n = rest.charCodeAt(0) - 48;
  let end = pos + 1;
  if (isDigit(rest[1])) { n = n * 10 + (rest.charCodeAt(1) - 48); end += 1; }
  return [n, end];
}

function expectLit(value, pos, lit) {
  if (value[pos] !== lit) cannotParse(value, value.slice(pos), lit);
  return pos + 1;
}

const isLeap = (y) => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const daysIn = (month, year) => (month === 2 && isLeap(year) ? 29 : DAYS_IN[month - 1]);

/** Days from 1970-01-01 to y-m-d in the proleptic Gregorian calendar (Hinnant's algorithm). */
function daysFromCivil(y, m, d) {
  const yy = m <= 2 ? y - 1 : y;
  const era = Math.floor(yy / 400);
  const yoe = yy - era * 400;
  const mp = (m + 9) % 12;
  const doy = Math.floor((153 * mp + 2) / 5) + d - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

/** The civil {year, month, day} of a day count from 1970-01-01 (Hinnant's inverse). */
function civilFromDays(z) {
  const zz = z + 719468;
  const era = Math.floor(zz / 146097);
  const doe = zz - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const y = yoe + era * 400;
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return { year: month <= 2 ? y + 1 : y, month, day };
}

/**
 * The UTC civil time of the nanoseconds `ns` (a bigint):
 * {year, month, day, hour, minute, second, nanos, weekday, yday} as plain
 * numbers, weekday Sunday 0 to Saturday 6 (Go's Weekday), yday 1-based.
 */
export function civilOf(ns) {
  const days = ns / DAY_NS - (ns % DAY_NS < 0n ? 1n : 0n);
  let rem = ns - days * DAY_NS;
  const hour = Number(rem / (3600n * SEC_NS)); rem -= BigInt(hour) * 3600n * SEC_NS;
  const minute = Number(rem / (60n * SEC_NS)); rem -= BigInt(minute) * 60n * SEC_NS;
  const second = Number(rem / SEC_NS);
  const nanos = Number(rem - BigInt(second) * SEC_NS);
  const dayCount = Number(days);
  const { year, month, day } = civilFromDays(dayCount);
  const weekday = (((dayCount + 4) % 7) + 7) % 7;
  const yday = dayCount - daysFromCivil(year, 1, 1) + 1;
  return { year, month, day, hour, minute, second, nanos, weekday, yday };
}

/** Go's signed zone offset at `pos`: sign, 2 digits, ':', 2 digits — any miss is the "Z07:00" error. */
function parseOffset(value, pos) {
  const rest = value.slice(pos);
  const fail = () => cannotParse(value, rest, 'Z07:00');
  const sign = rest[0] === '-' ? -1 : rest[0] === '+' ? 1 : fail();
  if (!isDigit(rest[1]) || !isDigit(rest[2]) || rest[3] !== ':' || !isDigit(rest[4]) || !isDigit(rest[5])) fail();
  const hour = (rest.charCodeAt(1) - 48) * 10 + (rest.charCodeAt(2) - 48);
  const minute = (rest.charCodeAt(4) - 48) * 10 + (rest.charCodeAt(5) - 48);
  if (minute > 60) rangeError(value, 'time zone offset minute out of range');
  if (hour > 24) rangeError(value, 'time zone offset hour out of range');
  return [sign * (hour * 3600 + minute * 60), pos + 6];
}

/** The nanoseconds of the RFC3339 text `value`, exactly as Go's time.Parse + OPA's range check give them. */
function parseNs(value) {
  let pos = 0;
  let year; let month; let day; let hour; let minute; let second;
  [year, pos] = getnumFixed(value, pos, 4, '2006');
  pos = expectLit(value, pos, '-');
  [month, pos] = getnumFixed(value, pos, 2, '01');
  if (month < 1 || month > 12) rangeError(value, 'month out of range');
  pos = expectLit(value, pos, '-');
  [day, pos] = getnumFixed(value, pos, 2, '02');
  pos = expectLit(value, pos, 'T');
  [hour, pos] = getnumFlex(value, pos, '15');
  if (hour > 23) rangeError(value, 'hour out of range');
  pos = expectLit(value, pos, ':');
  [minute, pos] = getnumFixed(value, pos, 2, '04');
  if (minute > 59) rangeError(value, 'minute out of range');
  pos = expectLit(value, pos, ':');
  [second, pos] = getnumFixed(value, pos, 2, '05');
  if (second > 59) rangeError(value, 'second out of range');
  let nanos = 0;
  if ((value[pos] === '.' || value[pos] === ',') && isDigit(value[pos + 1])) {
    let end = pos + 1;
    while (isDigit(value[end])) end += 1;
    nanos = Number(value.slice(pos + 1, end).slice(0, 9).padEnd(9, '0'));
    pos = end;
  }
  let offset = 0;
  if (value[pos] === 'Z') pos += 1;
  else [offset, pos] = parseOffset(value, pos);
  if (pos < value.length) {
    throw regoError(CODES.evalBuiltin,
      `${NAME}: parsing time ${goQuote(value)}: extra text: ${goQuote(value.slice(pos))}`);
  }
  if (day < 1 || day > daysIn(month, year)) rangeError(value, 'day out of range');
  const secs = daysFromCivil(year, month, day) * 86400 + hour * 3600 + minute * 60 + second - offset;
  const ns = BigInt(secs) * SEC_NS + BigInt(nanos);
  if (ns < MIN_NS || ns > MAX_NS) throw builtinError(NAME, 'time outside of valid range');
  return ns;
}

defineBuiltin(NAME, {
  fn: ([v]) => {
    operandOf(NAME, 1, v, 'string');
    return num(parseNs(v));
  },
});
