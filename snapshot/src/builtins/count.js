// L043-count: count over arrays, objects, sets and strings (code points). Its row is in DESIGN.md "Leaves".
//
// OPA v1.23.0's count (v1/topdown/aggregates.go, builtinCount): the number of elements of an array,
// the number of keys of an object, the size of a set, or the number of Unicode code points (runes)
// of a string. A string's count is NOT its byte length and NOT its UTF-16 code-unit length: an
// astral-plane character is one code point however it is encoded ("😀" counts 1, "𝄞𝄞" counts 2),
// a combining mark is its own code point ("e" + U+0301 counts 2), a regional-indicator flag pair
// counts 2 and a ZWJ sequence counts every joined emoji and joiner ("👨‍👩‍👧" counts 5) — all
// measured against the real binary. JavaScript string iteration yields code points in exactly
// this sense, so `[...s].length` is the count; the seed stopgap's `s.length` (UTF-16 code units)
// overcounts every astral character.
//
// The operand must be one of those four types: any other value is OPA's eval_type_error
// `count: operand 1 must be one of {array, object, set, string} but got <type>`, measured against
// the real binary with --strict-builtin-errors on dynamic (input) values, since literal bad
// operands are caught earlier by the type checker as `count: invalid argument(s)` (that check is
// L035's, queued ahead of this leaf). In non-strict mode the error leaves the call undefined, as
// usual — the evaluator's builtin-table path owns that, never this function. An undefined operand
// never reaches here at all: the call is undefined in both modes.
//
// Registering the table entry alone would never be reached while the evaluator's stopgap answers
// this name, so this module also retires `count` from SIMPLE_BUILTINS, the L015-compare /
// L038-arith pattern: from then on the evaluator's builtin-table path (output argument, strict
// errors and all) calls the function below.

import { num } from '../core/number.js';
import { operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray, isString } from '../core/value.js';
import { SIMPLE_BUILTINS } from '../eval/eval/builtins.js';

SIMPLE_BUILTINS.delete('count');

/** The count of `v` with OPA's operand check: elements, keys, set size, or string code points. */
export function countOf(v) {
  operandOf('count', 1, v, 'array', 'object', 'set', 'string');
  if (isString(v)) return num(BigInt([...v].length));
  if (isArray(v)) return num(BigInt(v.length));
  return num(BigInt(v.size));
}

defineBuiltin('count', { fn: ([v]) => countOf(v) });
