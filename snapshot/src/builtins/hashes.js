// L086-hashes: crypto.md5, crypto.sha1, crypto.sha256 in plain JavaScript. Its row is in DESIGN.md "Leaves". The
// seed's stub: everything it registers and exports throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L086-hashes';
const stub = () => notImplemented(LEAF);

defineBuiltin('crypto.md5', { fn: stub });
defineBuiltin('crypto.sha1', { fn: stub });
defineBuiltin('crypto.sha256', { fn: stub });

// digest(algorithm, bytes): the digest (a Uint8Array) of `bytes` under md5, sha1 or sha256.
export function digest() {
  return notImplemented(LEAF);
}
