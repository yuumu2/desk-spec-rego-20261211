// L067-json-unmarshal: json.unmarshal, json.is_valid, Go's messages for a bad text. Its row is in DESIGN.md "Leaves".
// The seed's stub: everything it registers and exports throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L067-json-unmarshal';
const stub = () => notImplemented(LEAF);

defineBuiltin('json.unmarshal', { fn: stub });
defineBuiltin('json.is_valid', { fn: stub });

// unmarshal(name, text): the value of the JSON `text`; throws the eval_builtin_error of the builtin `name`.
export function unmarshal() {
  return notImplemented(LEAF);
}
