// L058-case-reverse: lower, upper (Go's per-rune case maps), strings.reverse. Its row is in DESIGN.md "Leaves". The
// seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces
// it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L058-case-reverse';
const stub = () => notImplemented(LEAF);

defineBuiltin('lower', { fn: stub });
defineBuiltin('upper', { fn: stub });
defineBuiltin('strings.reverse', { fn: stub });
