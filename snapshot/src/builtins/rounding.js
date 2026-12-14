// L039-rounding: abs, ceil, floor, round. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers
// throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L039-rounding';
const stub = () => notImplemented(LEAF);

defineBuiltin('abs', { fn: stub });
defineBuiltin('ceil', { fn: stub });
defineBuiltin('floor', { fn: stub });
defineBuiltin('round', { fn: stub });
