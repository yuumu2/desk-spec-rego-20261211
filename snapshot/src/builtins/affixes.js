// L056-affixes: startswith, endswith, strings.any_prefix_match, strings.any_suffix_match. Its row is in
// DESIGN.md "Leaves".
//
// All four are OPA v1.23.0's builtins, measured case by case
// against the real binary (probes run 2026-12-14 before this
// file was authored; see outcomes/L056-affixes.md for the
// measured points).
//
// startswith(s, prefix) / endswith(s, suffix) are Go's
// strings.HasPrefix / strings.HasSuffix: a plain prefix /
// suffix test on the whole string, so the empty affix always
// matches (startswith("", "") is true) and an affix longer
// than the string never does. Both operands must be strings
// (`startswith: operand <pos> must be string but got <type>`,
// checked in operand order).
//
// strings.any_prefix_match(strings, prefixes) is true when
// some string in the first operand starts with some prefix
// in the second; strings.any_suffix_match is the suffix
// twin. Each operand may be a single string (treated as a
// one-element collection), an array, or a set (taken in
// OPA's value order). Any other type is refused with
// `<name>: operand <pos> must be one of {string, set, array}
// but got <type>`. Every element of a composite operand
// must be a string — the first non-string element, in
// iteration order, is reported as `<name>: operand <pos>
// must be array of strings but got array containing <type>`
// (or `set of strings ... set containing <type>` for a set).
// Both operands are validated completely, operand 1 first
// and then operand 2, BEFORE any matching happens: measured
// on the real binary, strings.any_prefix_match(["a/b", 1],
// ["a/"]) errors on the number even though "a/b" already
// matches "a/", strings.any_prefix_match("a/b", ["a/", 1])
// errors on operand 2 even though the match is already
// found, and strings.any_prefix_match([], [1]) still errors
// on operand 2. The empty string is an ordinary element: as
// a prefix or suffix it matches every string, so
// any_prefix_match(["a/b"], [""]) is true, while an empty
// collection on either side matches nothing.
//
// All error texts above were measured against the real
// binary with --strict-builtin-errors on dynamic (input)
// values, since literal bad operands are caught earlier by
// the type checker as `<name>: invalid argument(s)` (that
// check is L035's, queued ahead of this leaf). In
// non-strict mode any of these failures leaves the call
// undefined, and an undefined operand leaves the call
// undefined in both modes — both owned by the evaluator's
// builtin-table path, never these functions. No operand is
// ever mutated.
//
// None of the four names is in the evaluator's
// SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap
// holds only equal/neq/gt/gte/lt/lte/plus/minus/mul/div/rem/
// count/internal.member_2/internal.member_3), so registering
// the table entries below is sufficient; nothing is retired
// and no core file is touched.

import { operandElementError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, isSet, isString } from '../core/value.js';

/** startswith(s, prefix): Go's strings.HasPrefix. */
export function startsWithOf(s, prefix) {
  operandOf('startswith', 1, s, 'string');
  operandOf('startswith', 2, prefix, 'string');
  return s.startsWith(prefix);
}

/** endswith(s, suffix): Go's strings.HasSuffix. */
export function endsWithOf(s, suffix) {
  operandOf('endswith', 1, s, 'string');
  operandOf('endswith', 2, suffix, 'string');
  return s.endsWith(suffix);
}

/**
 * One any_*_match operand as an array of strings, with OPA's checks: a string is a one-element
 * collection; an array or set must contain only strings (first bad element, in iteration order).
 */
function stringCollection(name, pos, value) {
  operandOf(name, pos, value, 'string', 'set', 'array');
  if (isString(value)) return [value];
  const elements = isArray(value) ? value : value.values();
  for (const el of elements) {
    if (!isString(el)) throw operandElementError(name, pos, value, el, 'string');
  }
  return elements;
}

/** Shared body of the any_* pair: validate both operands fully, then test every pair with `test`. */
function anyMatch(name, strings, affixes, test) {
  const ss = stringCollection(name, 1, strings);
  const as = stringCollection(name, 2, affixes);
  for (const s of ss) {
    for (const a of as) {
      if (test(s, a)) return true;
    }
  }
  return false;
}

/** strings.any_prefix_match(strings, prefixes): some string starts with some prefix. */
export function anyPrefixMatchOf(strings, prefixes) {
  return anyMatch('strings.any_prefix_match', strings, prefixes, (s, p) => s.startsWith(p));
}

/** strings.any_suffix_match(strings, suffixes): some string ends with some suffix. */
export function anySuffixMatchOf(strings, suffixes) {
  return anyMatch('strings.any_suffix_match', strings, suffixes, (s, p) => s.endsWith(p));
}

defineBuiltin('startswith', { fn: ([s, prefix]) => startsWithOf(s, prefix) });
defineBuiltin('endswith', { fn: ([s, suffix]) => endsWithOf(s, suffix) });
defineBuiltin('strings.any_prefix_match', { fn: ([s, p]) => anyPrefixMatchOf(s, p) });
defineBuiltin('strings.any_suffix_match', { fn: ([s, p]) => anySuffixMatchOf(s, p) });
