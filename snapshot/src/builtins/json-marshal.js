// L065-json-marshal: json.marshal: Go's encoding of a value. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers and exports throws this leaf's not-implemented RegoError; the leaf's pull request replaces
// it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L065-json-marshal';
const stub = () => notImplemented(LEAF);

defineBuiltin('json.marshal', { fn: stub });

// marshal(value): the JSON text json.marshal writes for `value`.
export function marshal() {
  return notImplemented(LEAF);
}
