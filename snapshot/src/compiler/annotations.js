// L095-annotations: METADATA comment blocks: their YAML, scopes and placement, the annotation errors. Its row is in
// DESIGN.md "Leaves". The seed's stub: what it exports throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole. It registers nothing: a compile stage is registered by its leaf's implementation, never
// by a stub, so the seed compiles without it (DESIGN.md "Compile stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L095-annotations';

// parseAnnotations(program): the `annotations` stage: each METADATA block read and attached to its rule, package or
// document.
export function parseAnnotations() {
  return notImplemented(LEAF);
}
