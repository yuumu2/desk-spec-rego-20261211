// L050-object-get-keys: object.get (a key or a path), object.keys. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L050-object-get-keys';
const stub = () => notImplemented(LEAF);

defineBuiltin('object.get', { fn: stub });
defineBuiltin('object.keys', { fn: stub });
