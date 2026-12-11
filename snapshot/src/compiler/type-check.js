// L035-type-check: The type checker: arguments against builtin declarations, rule and function result types,
// undefined functions, rego_type_error. Its row is in DESIGN.md "Leaves". The seed's stub: what it exports throws
// this leaf's not-implemented RegoError; the leaf's pull request replaces it whole. It registers nothing: a compile
// stage is registered by its leaf's implementation, never by a stub, so the seed compiles without it (DESIGN.md
// "Compile stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L035-type-check';

// checkFunctions(program): the `functions` stage: every call of an undefined function reported.
export function checkFunctions() {
  return notImplemented(LEAF);
}

// checkTypes(program): the `types` stage: every body type-checked.
export function checkTypes() {
  return notImplemented(LEAF);
}
