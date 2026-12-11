// L057-trim: trim, trim_left, trim_right, trim_prefix, trim_suffix, trim_space (Go's unicode.IsSpace). Its row is in
// DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the
// leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L057-trim';
const stub = () => notImplemented(LEAF);

defineBuiltin('trim', { fn: stub });
defineBuiltin('trim_left', { fn: stub });
defineBuiltin('trim_right', { fn: stub });
defineBuiltin('trim_prefix', { fn: stub });
defineBuiltin('trim_suffix', { fn: stub });
defineBuiltin('trim_space', { fn: stub });
