// L081-semver: semver.is_valid, semver.compare. Its row is in DESIGN.md "Leaves".
//
// Everything below is measured against the real OPA v1.23.0 binary (the
// Masterminds/semver-style strict grammar OPA exposes), never guessed:
//
// - The grammar is strict SemVer 2.0.0 with ONE relaxation: an optional
//   leading lowercase "v" ("v1.2.3" is valid and compares equal to
//   "1.2.3"; "V1.2.3" and "v1.2" are invalid). Core identifiers are
//   decimal with no leading zeros; prerelease identifiers are
//   dot-separated [0-9A-Za-z-]+, non-empty, and a purely numeric one has
//   no leading zeros ("0" itself is fine, "0a" is alphanumeric and fine,
//   "-" alone is a valid identifier); build identifiers are
//   dot-separated [0-9A-Za-z-]+, non-empty, leading zeros allowed.
//   Nothing else: no spaces, no underscores, no non-ASCII, no partial
//   forms ("1", "1.2", "1.2.3.4" are all invalid).
// - Core numbers are bounded by the signed 64-bit range: each of major,
//   minor and patch must be <= 9223372036854775807 (measured at the
//   boundary in all three positions, with and without the "v" prefix;
//   9223372036854775808 is invalid). Prerelease and build identifiers
//   carry no such bound: a 26-digit numeric prerelease identifier is
//   valid, and numeric prerelease identifiers compare by exact integer
//   value (BigInt here), however long.
// - semver.is_valid NEVER raises: a non-string operand (number,
//   boolean, null, array, object, set) is simply false, in strict mode
//   too, and an invalid string is false. Measured for every operand
//   type in both modes.
// - semver.compare orders by core numerically, then a version WITH a
//   prerelease precedes the same version without one; prerelease
//   identifiers compare left to right: numeric < alphanumeric, numeric
//   by value, alphanumeric by ASCII lexical order, and a shorter list
//   that is a prefix of a longer one comes first. Build metadata is
//   ignored entirely ("1.2.3+01" == "1.2.3+2"). The result is exactly
//   -1, 0 or 1.
// - semver.compare's errors, measured case by case: both operands are
//   type-checked first (eval_type_error via operandOf:
//   `semver.compare: operand <n> must be string but got <type>` — a
//   non-string operand 2 is reported even when operand 1 is an invalid
//   string), then operand 1 is parsed before operand 2, and an invalid
//   string is eval_builtin_error
//   `semver.compare: operand <n>: string "<Go-quoted>" is not a valid SemVer`
//   (the string is quoted with Go's strconv.Quote, core/text.js's
//   quote()). In non-strict mode either error leaves the call undefined.
// - Measured OPA pathology, NOT reproduced: comparing two versions
//   whose deciding prerelease identifiers are both numeric with values
//   whose float64 rounding is >= 1e19 (e.g. 18446744073709551616 vs
//   18446744073709551615, or 10000000000000000001 vs
//   10000000000000000000) does not return from OPA v1.23.0 within 110 s
//   of CPU time. This implementation answers those by the SemVer rules
//   (exact numeric order) in normal time; the differential battery
//   documents the exclusion precisely. Pairs where only one side is
//   that large, or both are below that range, return from OPA normally
//   and are all in the battery's scope.
// - Neither name is in the evaluator's SIMPLE_BUILTINS stopgap at
//   cee8630 (checked: the stopgap holds only the comparison, arithmetic,
//   count and member names), so registration alone is reached — no core
//   file is touched.

import { builtinError, operandOf } from '../core/operands.js';
import { num } from '../core/number.js';
import { defineBuiltin } from '../core/registry.js';
import { quote } from '../core/text.js';

const MAX_CORE = 9223372036854775807n;

// The strict grammar: optional "v", core with no leading zeros,
// prerelease identifiers numeric-without-leading-zeros or alphanumeric
// ([0-9A-Za-z-] with at least one non-digit or a leading "-"), build
// identifiers any non-empty [0-9A-Za-z-]+ runs.
const SEMVER_RE = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

/**
 * Parse `s` under the measured grammar: { core: [bigint, bigint,
 * bigint], pre: string[] | null } or null when invalid (including a
 * core number above the signed 64-bit bound).
 */
export function parseSemver(s) {
  const m = SEMVER_RE.exec(s);
  if (m === null) return null;
  const core = [BigInt(m[1]), BigInt(m[2]), BigInt(m[3])];
  if (core.some((n) => n > MAX_CORE)) return null;
  return { core, pre: m[4] === undefined ? null : m[4].split('.') };
}

/** semver.is_valid(x): false for a non-string, else whether `x` parses. */
export function semverIsValid(x) {
  return typeof x === 'string' && parseSemver(x) !== null;
}

const isNumericId = (id) => /^\d+$/.test(id);

function comparePrereleaseId(a, b) {
  if (a === b) return 0;
  const an = isNumericId(a);
  const bn = isNumericId(b);
  if (an && bn) {
    const x = BigInt(a);
    const y = BigInt(b);
    return x < y ? -1 : 1;
  }
  if (an) return -1;
  if (bn) return 1;
  return a < b ? -1 : 1;
}

function compareParsed(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] < b.core[i] ? -1 : 1;
  }
  if (a.pre === null && b.pre === null) return 0;
  if (a.pre === null) return 1;
  if (b.pre === null) return -1;
  const n = Math.min(a.pre.length, b.pre.length);
  for (let i = 0; i < n; i++) {
    const c = comparePrereleaseId(a.pre[i], b.pre[i]);
    if (c !== 0) return c;
  }
  if (a.pre.length === b.pre.length) return 0;
  return a.pre.length < b.pre.length ? -1 : 1;
}

/** semver.compare(a, b): -1, 0 or 1 as a Rego number; throws compare's errors. */
export function semverCompare(a, b) {
  operandOf('semver.compare', 1, a, 'string');
  operandOf('semver.compare', 2, b, 'string');
  const pa = parseSemver(a);
  if (pa === null) {
    throw builtinError('semver.compare', `operand 1: string ${quote(a)} is not a valid SemVer`);
  }
  const pb = parseSemver(b);
  if (pb === null) {
    throw builtinError('semver.compare', `operand 2: string ${quote(b)} is not a valid SemVer`);
  }
  return num(BigInt(compareParsed(pa, pb)));
}

defineBuiltin('semver.is_valid', { fn: ([x]) => semverIsValid(x) });
defineBuiltin('semver.compare', { fn: ([a, b]) => semverCompare(a, b) });
