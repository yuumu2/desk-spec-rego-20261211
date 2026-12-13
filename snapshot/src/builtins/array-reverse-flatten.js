// L048-array-reverse-flatten: array.reverse, array.flatten. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L048-array-reverse-flatten';
const stub = () => notImplemented(LEAF);

defineBuiltin('array.reverse', { fn: stub });
defineBuiltin('array.flatten', { fn: stub });
