// L076-regex-replace: regex.replace with Go's `$1` and `${name}` expansion. Its row is in DESIGN.md "Leaves". The
// seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces
// it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L076-regex-replace';
const stub = () => notImplemented(LEAF);

defineBuiltin('regex.replace', { fn: stub });
