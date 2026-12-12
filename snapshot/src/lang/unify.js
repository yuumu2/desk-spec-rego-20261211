// L013-unify: Unification `=`: unbound variables on either side, arrays and objects as patterns, refs and calls on
// either side. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers and exports throws this
// leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineMatch, defineSpecial } from '../core/registry.js';

const LEAF = 'L013-unify';
const stub = () => notImplemented(LEAF);

defineSpecial('eq', stub);
defineMatch('ArrayTerm', stub);
defineMatch('ObjectTerm', stub);

// unifyTerms(a, b, env): the envs under which the terms `a` and `b` are equal.
export function unifyTerms() {
  return notImplemented(LEAF);
}
