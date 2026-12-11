// L074-regex-find: regex.find_n, regex.find_all_string_submatch_n. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L074-regex-find';
const stub = () => notImplemented(LEAF);

defineBuiltin('regex.find_n', { fn: stub });
defineBuiltin('regex.find_all_string_submatch_n', { fn: stub });
