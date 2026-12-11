// L032-declarations: Declaration errors: a variable assigned twice, referenced before its `:=`, declared twice. Its
// row is in DESIGN.md "Leaves". The seed's stub: what it exports throws this leaf's not-implemented RegoError; the
// leaf's pull request replaces it whole. It registers nothing: a compile stage is registered by its leaf's
// implementation, never by a stub, so the seed compiles without it (DESIGN.md "Compile stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L032-declarations';

// checkDeclarations(program): the `declarations` stage: the rego_compile_error of each misused local.
export function checkDeclarations() {
  return notImplemented(LEAF);
}
