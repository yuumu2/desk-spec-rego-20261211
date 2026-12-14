// L080-units: units.parse, units.parse_bytes. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L080-units';
const stub = () => notImplemented(LEAF);

defineBuiltin('units.parse', { fn: stub });
defineBuiltin('units.parse_bytes', { fn: stub });
