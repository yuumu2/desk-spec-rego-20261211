// L055-concat-split: concat, split, strings.split_n. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L055-concat-split';
const stub = () => notImplemented(LEAF);

defineBuiltin('concat', { fn: stub });
defineBuiltin('split', { fn: stub });
defineBuiltin('strings.split_n', { fn: stub });
