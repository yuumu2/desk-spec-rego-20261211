// L057-trim: trim, trim_left, trim_right, trim_prefix, trim_suffix, trim_space (Go's
// unicode.IsSpace). Its row is in DESIGN.md "Leaves".
//
// Everything below is measured against the real OPA v1.23.0 binary (Go 1.27's
// strings and unicode packages underneath), never guessed:
//
// - trim / trim_left / trim_right are Go's strings.Trim / TrimLeft / TrimRight:
//   the second operand is a cutset, read as a SET of code points (not a literal
//   prefix/suffix); leading and/or trailing code points that appear anywhere in
//   the cutset are removed, repeatedly, until a code point outside the set is
//   met. An empty cutset removes nothing. Iteration is by code point, so an
//   astral cutset member (e.g. an emoji) trims whole, never half a surrogate
//   pair.
// - trim_prefix / trim_suffix are Go's strings.TrimPrefix / TrimSuffix: the
//   second operand is a literal string, removed once when the value starts /
//   ends with it, and the value is returned unchanged otherwise. An empty
//   prefix/suffix matches trivially and removes nothing.
// - trim_space is Go's strings.TrimSpace: it removes leading and trailing code
//   points for which unicode.IsSpace holds. Measured code point by code point
//   against OPA (a survey over U+0000-U+0020, U+007F-U+00A1, U+1680,
//   U+2000-U+200B, U+2028, U+2029, U+202F, U+205F, U+3000, U+FEFF, U+180E):
//   the spaces are exactly U+0009-U+000D, U+0020, U+0085, U+00A0, U+1680,
//   U+2000-U+200A, U+2028, U+2029, U+202F, U+205F and U+3000 — Go's White_Space
//   table. Notably U+001C-U+001F, U+200B (zero width space), U+FEFF and U+180E
//   are NOT spaces, and JavaScript's own \s / String.prototype.trim would get
//   several of these wrong (it misses U+0085 and includes U+FEFF), so the set
//   is spelled out below and no native trim is used.
// - Every operand must be a string (eval_type_error via operandOf:
//   `<name>: operand <pos> must be string but got <type>`, measured for
//   number/boolean/null/array/object in both positions of all six names).
//   A string operand never fails, so there is no eval_builtin_error case; in
//   non-strict mode a wrong-type call leaves the call undefined, as usual.
//   None of these names is in the evaluator's SIMPLE_BUILTINS stopgap at
//   cee8630 (checked: the stopgap holds only the comparison, arithmetic, count
//   and member names), so registration alone is reached — no core file is
//   touched.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

/** Go's unicode.IsSpace, the White_Space table measured against OPA above. */
export function isGoSpace(cp) {
  return (
    (cp >= 0x09 && cp <= 0x0d) ||
    cp === 0x20 ||
    cp === 0x85 ||
    cp === 0xa0 ||
    cp === 0x1680 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

/** The code points of `s` as an array of strings, astral characters whole. */
const codePoints = (s) => Array.from(s);

/** Strip leading code points of `s` accepted by `pred`; returns the rest. */
function stripLeft(s, pred) {
  const cps = codePoints(s);
  let i = 0;
  while (i < cps.length && pred(cps[i].codePointAt(0))) i += 1;
  return cps.slice(i).join('');
}

/** Strip trailing code points of `s` accepted by `pred`; returns the rest. */
function stripRight(s, pred) {
  const cps = codePoints(s);
  let j = cps.length;
  while (j > 0 && pred(cps[j - 1].codePointAt(0))) j -= 1;
  return cps.slice(0, j).join('');
}

const cutsetPred = (cutset) => {
  const set = new Set(codePoints(cutset).map((c) => c.codePointAt(0)));
  return (cp) => set.has(cp);
};

export function trimString(s, cutset) {
  return stripRight(stripLeft(s, cutsetPred(cutset)), cutsetPred(cutset));
}

export function trimLeftString(s, cutset) {
  return stripLeft(s, cutsetPred(cutset));
}

export function trimRightString(s, cutset) {
  return stripRight(s, cutsetPred(cutset));
}

export function trimPrefixString(s, prefix) {
  return s.startsWith(prefix) ? s.slice(prefix.length) : s;
}

export function trimSuffixString(s, suffix) {
  return suffix !== '' && s.endsWith(suffix) ? s.slice(0, s.length - suffix.length) : s;
}

export function trimSpaceString(s) {
  return stripRight(stripLeft(s, isGoSpace), isGoSpace);
}

defineBuiltin('trim', {
  fn: ([s, cutset]) => {
    operandOf('trim', 1, s, 'string');
    operandOf('trim', 2, cutset, 'string');
    return trimString(s, cutset);
  },
});
defineBuiltin('trim_left', {
  fn: ([s, cutset]) => {
    operandOf('trim_left', 1, s, 'string');
    operandOf('trim_left', 2, cutset, 'string');
    return trimLeftString(s, cutset);
  },
});
defineBuiltin('trim_right', {
  fn: ([s, cutset]) => {
    operandOf('trim_right', 1, s, 'string');
    operandOf('trim_right', 2, cutset, 'string');
    return trimRightString(s, cutset);
  },
});
defineBuiltin('trim_prefix', {
  fn: ([s, prefix]) => {
    operandOf('trim_prefix', 1, s, 'string');
    operandOf('trim_prefix', 2, prefix, 'string');
    return trimPrefixString(s, prefix);
  },
});
defineBuiltin('trim_suffix', {
  fn: ([s, suffix]) => {
    operandOf('trim_suffix', 1, s, 'string');
    operandOf('trim_suffix', 2, suffix, 'string');
    return trimSuffixString(s, suffix);
  },
});
defineBuiltin('trim_space', {
  fn: ([s]) => {
    operandOf('trim_space', 1, s, 'string');
    return trimSpaceString(s);
  },
});
