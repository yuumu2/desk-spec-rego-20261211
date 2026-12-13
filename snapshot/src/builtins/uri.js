// L072-uri: uri.parse, uri.is_valid (Go's net/url). Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L072-uri';
const stub = () => notImplemented(LEAF);

defineBuiltin('uri.parse', { fn: stub });
defineBuiltin('uri.is_valid', { fn: stub });
