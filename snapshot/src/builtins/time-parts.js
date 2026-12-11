// L092-time-parts: time.date, time.clock, time.weekday. Its row is in DESIGN.md "Leaves". The seed's stub: everything
// it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L092-time-parts';
const stub = () => notImplemented(LEAF);

defineBuiltin('time.date', { fn: stub });
defineBuiltin('time.clock', { fn: stub });
defineBuiltin('time.weekday', { fn: stub });
