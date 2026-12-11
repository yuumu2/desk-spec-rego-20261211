// L041-to-number: to_number, format_int. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers
// throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L041-to-number';
const stub = () => notImplemented(LEAF);

defineBuiltin('to_number', { fn: stub });
defineBuiltin('format_int', { fn: stub });
