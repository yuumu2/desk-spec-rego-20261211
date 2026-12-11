// L049-sets: `&`, `|`, intersection, union. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L049-sets';
const stub = () => notImplemented(LEAF);

defineBuiltin('and', { fn: stub });
defineBuiltin('or', { fn: stub });
defineBuiltin('intersection', { fn: stub });
defineBuiltin('union', { fn: stub });
