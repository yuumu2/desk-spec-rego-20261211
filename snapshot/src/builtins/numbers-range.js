// L040-numbers-range: numbers.range, numbers.range_step. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L040-numbers-range';
const stub = () => notImplemented(LEAF);

defineBuiltin('numbers.range', { fn: stub });
defineBuiltin('numbers.range_step', { fn: stub });
