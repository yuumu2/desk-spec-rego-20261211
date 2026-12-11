// L084-cidr-expand: net.cidr_expand. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers
// throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L084-cidr-expand';
const stub = () => notImplemented(LEAF);

defineBuiltin('net.cidr_expand', { fn: stub });
