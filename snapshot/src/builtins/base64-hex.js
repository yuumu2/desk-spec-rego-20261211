// L070-base64-hex: base64.encode, .decode, .is_valid, base64url.encode, .encode_no_pad, .decode, hex.encode, .decode
// (UTF-8 bytes in strings). Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers and exports
// throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L070-base64-hex';
const stub = () => notImplemented(LEAF);

defineBuiltin('base64.encode', { fn: stub });
defineBuiltin('base64.decode', { fn: stub });
defineBuiltin('base64.is_valid', { fn: stub });
defineBuiltin('base64url.encode', { fn: stub });
defineBuiltin('base64url.encode_no_pad', { fn: stub });
defineBuiltin('base64url.decode', { fn: stub });
defineBuiltin('hex.encode', { fn: stub });
defineBuiltin('hex.decode', { fn: stub });

// base64UrlDecode(text): the bytes of the base64url `text`, padded or not, or null.
export function base64UrlDecode() {
  return notImplemented(LEAF);
}
