// L087-hmac: crypto.hmac.md5, .sha1, .sha256, .sha512, crypto.hmac.equal. Its row is in DESIGN.md "Leaves". The
// seed's stub: everything it registers and exports throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L087-hmac';
const stub = () => notImplemented(LEAF);

defineBuiltin('crypto.hmac.md5', { fn: stub });
defineBuiltin('crypto.hmac.sha1', { fn: stub });
defineBuiltin('crypto.hmac.sha256', { fn: stub });
defineBuiltin('crypto.hmac.sha512', { fn: stub });
defineBuiltin('crypto.hmac.equal', { fn: stub });

// hmac(algorithm, key, message): the HMAC (a Uint8Array) of the bytes `message` under `key`.
export function hmac() {
  return notImplemented(LEAF);
}
