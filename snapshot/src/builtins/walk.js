// L068-walk: walk: every [path, value] of a document, as a relation. Its row is in DESIGN.md "Leaves". The seed's
// stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it
// whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L068-walk';
const stub = () => notImplemented(LEAF);

defineBuiltin('walk', { fn: stub });
