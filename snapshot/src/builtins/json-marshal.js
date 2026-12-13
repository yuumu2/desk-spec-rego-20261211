// L065-json-marshal: json.marshal: Go's encoding of a value. Its row is in DESIGN.md "Leaves".
//
// json.marshal is OPA v1.23.0's builtin, measured case by case
// against the real binary (probes run 2026-12-14 before this
// file was authored; see outcomes/L065-json-marshal.md for the
// measured points). OPA hands the value to Go's encoding/json
// (through the AST value's own marshaling), and the text that
// comes back differs from this program's canonical serializer
// (src/result.js jsonOf) in exactly the string escaping, so
// this leaf implements Go's rules itself:
//
// - A number is written as its text, verbatim: a literal 1.0
//   stays `1.0`, 1e6 stays `1e6`, 1E2 stays `1E2`, an input
//   number 1e+06 stays `1e+06`, -0 stays `-0`, and a 40-digit
//   integer keeps every digit. (What text a computed number
//   carries is the arithmetic leaf's business; marshal never
//   reformats it — 1e109 / 1e100 arrives as 1000000000 and is
//   written as `1000000000`.)
// - A string is written with Go's encoding/json escaping
//   (HTML escaping on, as json.Marshal does): `"` and `\` are
//   backslashed; \n, \r, \t, \b (0x08) and \f (0x0c) use
//   their short forms; every other control character below
//   0x20 is \u00xx (lowercase hex — 0x07 and 0x0b included,
//   they have no short form); `<`, `>` and `&` become
//   \u003c, \u003e and \u0026; U+2028 and U+2029 become
//   \u2028 and \u2029. Everything else is raw UTF-8: DEL
//   (0x7f), U+0085, ordinary non-ASCII and emoji are NOT
//   escaped, and `/` is not escaped. A lone surrogate has no
//   UTF-8 encoding: every way OPA itself can build such a
//   string (a \u escape in a literal or in a JSON text)
//   already replaces it with U+FFFD in the value, and that
//   replacement character is written raw — so a lone
//   surrogate met here is written as U+FFFD, raw.
// - An array keeps its order. A set is written as an array
//   of its elements in compare() order ({3, 1, 2} writes
//   `[1,2,3]`, a mixed set follows the total order).
// - An object entry's output key is the key itself when it
//   is a string, and the key's own marshal text otherwise
//   ({1: "a"} writes `{"1":"a"}`, {[1, 2]: "x"} writes
//   `{"[1,2]":"x"}`, {{"s"}: 1} writes `{"[\"s\"]":1}` —
//   the escaping of this leaf applies inside that text too,
//   so {["<"]: 1} has the key `["\u003c"]`). Entries arrive
//   in compare() order of the original keys and a later
//   entry whose output key collides with an earlier one
//   stands ({1: "a", "1": "b"} writes `{"1":"b"}`; {0: "c",
//   "0": "b"} writes `{"0":"b"}`). The surviving entries
//   are then written sorted by their output key in Go's
//   string (UTF-8 byte) order — {"1", "10", "2"}, not the
//   numeric order of any keys they came from, and
//   "[1,2]" before "[1]".
//
// json.marshal has no builtin error of its own: every Rego
// value marshals (measured in strict mode over dynamic
// values of every type, nested included). An undefined
// operand leaves the call undefined in both modes — the
// evaluator's business, never this function. The operand
// is never mutated. json.marshal is not in the evaluator's
// SIMPLE_BUILTINS stopgap at cee8630 (checked by reading
// src/eval/eval/builtins.js — the stopgap holds only equal/
// neq/gt/gte/lt/lte/plus/minus/mul/div/rem/count/internal.
// member_2/internal.member_3), so registering the table
// entry below is sufficient; nothing is retired and no
// core file is touched.

import { RegoNumber } from '../core/number.js';
import { defineBuiltin } from '../core/registry.js';
import { RegoObject, RegoSet, compareStrings, isString } from '../core/value.js';

const SHORT_ESCAPES = {
  0x08: '\\b',
  0x09: '\\t',
  0x0a: '\\n',
  0x0c: '\\f',
  0x0d: '\\r',
};

/** Go's encoding/json quoting of the string `s` (HTML escaping on), quotes included. */
function quoteString(s) {
  let out = '"';
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c === 0x22) { out += '\\"'; continue; }
    if (c === 0x5c) { out += '\\\\'; continue; }
    if (SHORT_ESCAPES[c] !== undefined) { out += SHORT_ESCAPES[c]; continue; }
    if (c < 0x20) { out += `\\u${c.toString(16).padStart(4, '0')}`; continue; }
    if (c === 0x3c) { out += '\\u003c'; continue; }
    if (c === 0x3e) { out += '\\u003e'; continue; }
    if (c === 0x26) { out += '\\u0026'; continue; }
    if (c === 0x2028) { out += '\\u2028'; continue; }
    if (c === 0x2029) { out += '\\u2029'; continue; }
    if (c >= 0xd800 && c <= 0xdfff) {
      // A surrogate: a proper pair is one raw character; a lone one is U+FFFD.
      if (c <= 0xdbff && i + 1 < s.length) {
        const next = s.charCodeAt(i + 1);
        if (next >= 0xdc00 && next <= 0xdfff) {
          out += s[i] + s[i + 1];
          i += 1;
          continue;
        }
      }
      out += '�';
      continue;
    }
    out += s[i];
  }
  return `${out}"`;
}

function scalarText(value) {
  if (value === null) return 'null';
  if (value === true) return 'true';
  if (value === false) return 'false';
  if (value instanceof RegoNumber) return value.text;
  if (typeof value === 'string') return quoteString(value);
  return null;
}

function pushSeq(stack, items) {
  stack.push(']');
  for (let i = items.length - 1; i >= 0; i -= 1) {
    stack.push({ v: items[i] });
    if (i > 0) stack.push(',');
  }
}

function pushObject(stack, obj) {
  // A non-string key is written as its own marshal text, so distinct keys can land on one
  // output key ({1: "a", "1": "b"}): entries arrive in compare() order and the later one stands.
  // The survivors are written sorted by output key, in Go's string order.
  const byOutKey = new Map();
  for (const [k, v] of obj.entries()) byOutKey.set(isString(k) ? k : marshal(k), v);
  const pairs = [...byOutKey.entries()];
  pairs.sort((a, b) => compareStrings(a[0], b[0]));
  stack.push('}');
  for (let i = pairs.length - 1; i >= 0; i -= 1) {
    stack.push({ v: pairs[i][1] }, `${quoteString(pairs[i][0])}:`);
    if (i > 0) stack.push(',');
  }
}

/** marshal(value): the JSON text json.marshal writes for `value` (Go's encoding/json rules). */
export function marshal(value) {
  const fast = scalarText(value);
  if (fast !== null) return fast;
  const parts = [];
  const stack = [{ v: value }];
  while (stack.length > 0) {
    const item = stack.pop();
    if (typeof item === 'string') {
      parts.push(item);
      continue;
    }
    const v = item.v;
    const s = scalarText(v);
    if (s !== null) {
      parts.push(s);
    } else if (Array.isArray(v)) {
      parts.push('[');
      pushSeq(stack, v);
    } else if (v instanceof RegoSet) {
      parts.push('[');
      pushSeq(stack, v.values());
    } else if (v instanceof RegoObject) {
      parts.push('{');
      pushObject(stack, v);
    } else {
      throw new Error(`cannot marshal value to JSON: ${String(v)}`);
    }
  }
  return parts.join('');
}

defineBuiltin('json.marshal', { fn: ([value]) => marshal(value) });
