// L031-safety: Safety: bodies reordered so every variable is bound before use, rego_unsafe_var_error. Its row is in
// DESIGN.md "Leaves". The seed's stub: what it exports throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole. It registers nothing: a compile stage is registered by its leaf's implementation, never
// by a stub, so the seed compiles without it (DESIGN.md "Compile stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L031-safety';

// checkSafety(program): the `safety` stage: each body reordered, the unsafe variables reported.
export function checkSafety() {
  return notImplemented(LEAF);
}
