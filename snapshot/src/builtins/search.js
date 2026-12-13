// L059-search: contains, indexof, indexof_n, strings.count (code point indices). Its row is in DESIGN.md "Leaves".
// The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request
// replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L059-search';
const stub = () => notImplemented(LEAF);

defineBuiltin('contains', { fn: stub });
defineBuiltin('indexof', { fn: stub });
defineBuiltin('indexof_n', { fn: stub });
defineBuiltin('strings.count', { fn: stub });
