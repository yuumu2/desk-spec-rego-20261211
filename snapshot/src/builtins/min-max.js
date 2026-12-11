// L045-min-max: max, min over arrays and sets. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L045-min-max';
const stub = () => notImplemented(LEAF);

defineBuiltin('max', { fn: stub });
defineBuiltin('min', { fn: stub });
