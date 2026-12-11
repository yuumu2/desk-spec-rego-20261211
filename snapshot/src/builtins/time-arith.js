// L093-time-arith: time.add_date (Go's normalisation), time.diff. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L093-time-arith';
const stub = () => notImplemented(LEAF);

defineBuiltin('time.add_date', { fn: stub });
defineBuiltin('time.diff', { fn: stub });
