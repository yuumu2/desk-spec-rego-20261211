// L018-ref-heads: General ref heads: `p.q[x].r := v`, `a.b contains x`, variables anywhere in a head. Its row is in
// DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the
// leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineRule } from '../core/registry.js';

const LEAF = 'L018-ref-heads';
const stub = () => notImplemented(LEAF);

defineRule('ref', stub);
