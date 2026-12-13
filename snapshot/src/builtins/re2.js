// L073-re2: The RE2 engine, Go's regexp syntax and leftmost-first matching, regex.match, regex.is_valid. Its row is
// in DESIGN.md "Leaves". The seed's stub: everything it registers and exports throws this leaf's not-implemented
// RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L073-re2';
const stub = () => notImplemented(LEAF);

defineBuiltin('regex.match', { fn: stub });
defineBuiltin('regex.is_valid', { fn: stub });

// compileRegex(pattern): the compiled RE2 program of `pattern` ({exec(text, from)}), or a RegoError of Go's parse
// message.
export function compileRegex() {
  return notImplemented(LEAF);
}
