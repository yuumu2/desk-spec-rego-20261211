// L058-case-reverse: lower, upper (Go's per-rune case maps), strings.reverse.
// Its row is in DESIGN.md "Leaves".
//
// Everything below is measured against the real OPA v1.23.0 binary (Go 1.27's
// unicode package underneath), never guessed:
//
// - lower / upper are Go's strings.ToLower / strings.ToUpper: every code
//   point is mapped on its own through the Unicode SIMPLE case mapping
//   (unicode.ToLower / unicode.ToUpper) — a one-code-point-to-one-code-point
//   map with no expansions and no context. That differs from JavaScript's
//   String.prototype.toLowerCase / toUpperCase, which apply the FULL default
//   case conversion: they expand some code points to several (U+00DF upper
//   is "SS", U+FB00 upper is "FF", U+0130 lower is "i" + U+0307, U+0587
//   upper is two code points) and they are context-sensitive (a word-final
//   U+03A3 lowercases to U+03C2, the final sigma). Per-code-point native
//   mapping, keeping the original code point whenever the native map
//   expands to anything but exactly one code point, reproduces the simple
//   map for all but 28 of the 1,112,064 non-surrogate code points —
//   verified by a full-range scan against OPA (work-L058/probe_scan.mjs).
//   The 28 measured exceptions are spelled out in mapCasePoint below:
//   U+0130 lowercases to plain "i" (its simple lowercase mapping), and the
//   Greek ypogegrammeni small letters (U+1F80-U+1F87, U+1F90-U+1F97,
//   U+1FA0-U+1FA7, U+1FB3, U+1FC3, U+1FF3) uppercase to the corresponding
//   capital-with-ypogegrammeni code point (+8 in the three ranges, +9 for
//   the three singles), where the native full map expands to a capital
//   letter plus a separate iota instead. Notable measured consequences of
//   the simple map: "ß" uppercases to itself, "straße" to "STRAßE", the
//   ligatures U+FB00-U+FB06 are caseless, and "ΟΣ" lowercases to "οσ"
//   (never the final sigma).
// - strings.reverse reverses by CODE POINT (Go rune), nothing smarter:
//   measured against OPA with combining marks, ZWJ sequences, skin tones,
//   regional-indicator pairs, keycap sequences and variation selectors —
//   every sequence is torn apart and its code points come back in exact
//   reverse order (the keycap "2\uFE0F\u20E3" reverses to
//   "\u20E3\uFE0F2"; a flag's two regional indicators swap). It is NOT a
//   grapheme-cluster reverse.
// - Every operand must be a string (eval_type_error via operandOf:
//   `<name>: operand 1 must be string but got <type>`, measured for
//   number/boolean/null/array/object for all three names — the reverse
//   builtin reports under its full name `strings.reverse`). A string
//   operand never fails, so there is no eval_builtin_error case; in
//   non-strict mode a wrong-type call leaves the call undefined, as usual.
//   None of the three names is in the evaluator's SIMPLE_BUILTINS stopgap
//   at cee8630 (checked: the stopgap holds only the comparison, arithmetic,
//   count and member names), so registration alone is reached — no core
//   file is touched.

import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

/**
 * Go's unicode.ToLower / unicode.ToUpper for one code point (given as a
 * one-code-point string): the native per-code-point map when it stays a
 * single code point, the original when the native full map expands, plus
 * the 28 exceptions measured against OPA (see the header comment).
 */
function mapCasePoint(ch, cp, up) {
  if (up) {
    if (cp >= 0x1f80 && cp <= 0x1f87) return String.fromCodePoint(cp + 8);
    if (cp >= 0x1f90 && cp <= 0x1f97) return String.fromCodePoint(cp + 8);
    if (cp >= 0x1fa0 && cp <= 0x1fa7) return String.fromCodePoint(cp + 8);
    if (cp === 0x1fb3) return String.fromCodePoint(0x1fbc);
    if (cp === 0x1fc3) return String.fromCodePoint(0x1fcc);
    if (cp === 0x1ff3) return String.fromCodePoint(0x1ffc);
  } else if (cp === 0x130) {
    return 'i';
  }
  const mapped = up ? ch.toUpperCase() : ch.toLowerCase();
  return Array.from(mapped).length === 1 ? mapped : ch;
}

const mapCase = (s, up) =>
  Array.from(s, (ch) => mapCasePoint(ch, ch.codePointAt(0), up)).join('');

export function lowerString(s) {
  return mapCase(s, false);
}

export function upperString(s) {
  return mapCase(s, true);
}

export function reverseString(s) {
  return Array.from(s).reverse().join('');
}

defineBuiltin('lower', {
  fn: ([s]) => {
    operandOf('lower', 1, s, 'string');
    return lowerString(s);
  },
});
defineBuiltin('upper', {
  fn: ([s]) => {
    operandOf('upper', 1, s, 'string');
    return upperString(s);
  },
});
defineBuiltin('strings.reverse', {
  fn: ([s]) => {
    operandOf('strings.reverse', 1, s, 'string');
    return reverseString(s);
  },
});
