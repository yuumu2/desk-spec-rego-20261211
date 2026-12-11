// L052-object-union: object.union, object.union_n (the recursive merge). Its row is in DESIGN.md "Leaves". The seed's
// stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it
// whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L052-object-union';
const stub = () => notImplemented(LEAF);

defineBuiltin('object.union', { fn: stub });
defineBuiltin('object.union_n', { fn: stub });
