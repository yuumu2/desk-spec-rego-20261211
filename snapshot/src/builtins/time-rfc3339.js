// L090-time-rfc3339: time.parse_rfc3339_ns in UTC. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers and exports throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L090-time-rfc3339';
const stub = () => notImplemented(LEAF);

defineBuiltin('time.parse_rfc3339_ns', { fn: stub });

// civilOf(ns): the UTC civil time {year, month, day, hour, minute, second, nanos, weekday, yday} of the nanoseconds
// `ns` (a bigint).
export function civilOf() {
  return notImplemented(LEAF);
}
