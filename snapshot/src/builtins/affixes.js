// L056-affixes: startswith, endswith, strings.any_prefix_match, strings.any_suffix_match. Its row is in DESIGN.md
// "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L056-affixes';
const stub = () => notImplemented(LEAF);

defineBuiltin('startswith', { fn: stub });
defineBuiltin('endswith', { fn: stub });
defineBuiltin('strings.any_prefix_match', { fn: stub });
defineBuiltin('strings.any_suffix_match', { fn: stub });
