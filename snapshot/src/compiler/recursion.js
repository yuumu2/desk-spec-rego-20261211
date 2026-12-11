// L033-recursion: Recursion: rules and functions that depend on themselves, rego_recursion_error. Its row is in
// DESIGN.md "Leaves". The seed's stub: what it exports throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole. It registers nothing: a compile stage is registered by its leaf's implementation, never
// by a stub, so the seed compiles without it (DESIGN.md "Compile stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L033-recursion';

// checkRecursion(program): the `recursion` stage: every cycle of the rule graph reported.
export function checkRecursion() {
  return notImplemented(LEAF);
}
