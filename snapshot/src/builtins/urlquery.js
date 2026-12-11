// L071-urlquery: urlquery.encode, .decode, .encode_object, .decode_object (Go's net/url). Its row is in DESIGN.md
// "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L071-urlquery';
const stub = () => notImplemented(LEAF);

defineBuiltin('urlquery.encode', { fn: stub });
defineBuiltin('urlquery.decode', { fn: stub });
defineBuiltin('urlquery.encode_object', { fn: stub });
defineBuiltin('urlquery.decode_object', { fn: stub });
