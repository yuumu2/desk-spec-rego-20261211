// L060-replace-substring: replace, strings.replace_n, substring. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L060-replace-substring';
const stub = () => notImplemented(LEAF);

defineBuiltin('replace', { fn: stub });
defineBuiltin('strings.replace_n', { fn: stub });
defineBuiltin('substring', { fn: stub });
