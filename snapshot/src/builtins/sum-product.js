// L044-sum-product: sum, product. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers throws
// this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L044-sum-product';
const stub = () => notImplemented(LEAF);

defineBuiltin('sum', { fn: stub });
defineBuiltin('product', { fn: stub });
