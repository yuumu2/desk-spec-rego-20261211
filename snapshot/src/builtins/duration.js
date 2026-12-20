// L094-duration: time.parse_duration_ns (Go's time.ParseDuration). Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L094-duration';
const stub = () => notImplemented(LEAF);

defineBuiltin('time.parse_duration_ns', { fn: stub });
