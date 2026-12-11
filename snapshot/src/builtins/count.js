// L043-count: count over arrays, objects, sets and strings (code points). Its row is in DESIGN.md "Leaves". The
// seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces
// it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L043-count';
const stub = () => notImplemented(LEAF);

defineBuiltin('count', { fn: stub });
