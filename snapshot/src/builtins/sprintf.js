// L061-sprintf: sprintf: Go's fmt verbs, flags, width and precision over Rego values. Its row is in DESIGN.md
// "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L061-sprintf';
const stub = () => notImplemented(LEAF);

defineBuiltin('sprintf', { fn: stub });
