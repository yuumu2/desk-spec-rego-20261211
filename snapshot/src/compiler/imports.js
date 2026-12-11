// L016-imports: Imports: `import data.…` and `import input.…`, with and without `as`, the no-op imports (`rego.v1`,
// `future.keywords.*`), their compile errors. Its row is in DESIGN.md "Leaves". The seed's stub: what it exports
// throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole. It registers nothing: a
// compile stage is registered by its leaf's implementation, never by a stub, so the seed compiles without it
// (DESIGN.md "Compile stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L016-imports';

// resolveImports(program): the `imports` stage: every alias resolved to its ref, the import errors.
export function resolveImports() {
  return notImplemented(LEAF);
}
