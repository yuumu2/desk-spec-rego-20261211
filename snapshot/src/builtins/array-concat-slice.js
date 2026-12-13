// L047-array-concat-slice: array.concat, array.slice. Its row is in DESIGN.md "Leaves". The seed's stub: everything
// it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L047-array-concat-slice';
const stub = () => notImplemented(LEAF);

defineBuiltin('array.concat', { fn: stub });
defineBuiltin('array.slice', { fn: stub });
