// L051-object-remove-filter: object.remove, object.filter. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L051-object-remove-filter';
const stub = () => notImplemented(LEAF);

defineBuiltin('object.remove', { fn: stub });
defineBuiltin('object.filter', { fn: stub });
