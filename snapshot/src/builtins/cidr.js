// L082-cidr: net.cidr_is_valid, net.cidr_contains, net.cidr_intersects (Go's net.ParseCIDR and ParseIP). Its row is
// in DESIGN.md "Leaves". The seed's stub: everything it registers and exports throws this leaf's not-implemented
// RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L082-cidr';
const stub = () => notImplemented(LEAF);

defineBuiltin('net.cidr_is_valid', { fn: stub });
defineBuiltin('net.cidr_contains', { fn: stub });
defineBuiltin('net.cidr_intersects', { fn: stub });

// parseCIDR(text): the {ip, bits} prefix of the CIDR `text`, or null.
export function parseCIDR() {
  return notImplemented(LEAF);
}

// parseIP(text): the address of the IP `text` ({bytes}), or null.
export function parseIP() {
  return notImplemented(LEAF);
}
