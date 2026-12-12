// L079-glob: glob.match with delimiters (gobwas/glob semantics), glob.quote_meta. Its row is in DESIGN.md "Leaves".
// The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request
// replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L079-glob';
const stub = () => notImplemented(LEAF);

defineBuiltin('glob.match', { fn: stub });
defineBuiltin('glob.quote_meta', { fn: stub });
