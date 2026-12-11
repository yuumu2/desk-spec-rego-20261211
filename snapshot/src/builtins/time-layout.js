// L091-time-layout: time.parse_ns and time.format with Go's reference layouts, in UTC. Its row is in DESIGN.md
// "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L091-time-layout';
const stub = () => notImplemented(LEAF);

defineBuiltin('time.parse_ns', { fn: stub });
defineBuiltin('time.format', { fn: stub });
