// L053-object-subset: object.subset. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers
// throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L053-object-subset';
const stub = () => notImplemented(LEAF);

defineBuiltin('object.subset', { fn: stub });
