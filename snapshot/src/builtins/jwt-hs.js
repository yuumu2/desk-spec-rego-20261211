// L089-jwt-hs: io.jwt.verify_hs256, .verify_hs384, .verify_hs512. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L089-jwt-hs';
const stub = () => notImplemented(LEAF);

defineBuiltin('io.jwt.verify_hs256', { fn: stub });
defineBuiltin('io.jwt.verify_hs384', { fn: stub });
defineBuiltin('io.jwt.verify_hs512', { fn: stub });
