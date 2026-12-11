// L034-rule-conflicts: Rule conflicts at compile time: rule kinds mixed on one path, several defaults, `:=` defined
// twice, arities that differ. Its row is in DESIGN.md "Leaves". The seed's stub: what it exports throws this leaf's
// not-implemented RegoError; the leaf's pull request replaces it whole. It registers nothing: a compile stage is
// registered by its leaf's implementation, never by a stub, so the seed compiles without it (DESIGN.md "Compile
// stages").

import { notImplemented } from '../core/errors.js';

const LEAF = 'L034-rule-conflicts';

// checkRuleConflicts(program): the `conflicts` stage: the conflicting rules reported.
export function checkRuleConflicts() {
  return notImplemented(LEAF);
}
