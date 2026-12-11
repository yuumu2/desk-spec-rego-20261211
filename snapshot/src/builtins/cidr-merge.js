// L085-cidr-merge: net.cidr_merge. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers throws
// this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L085-cidr-merge';
const stub = () => notImplemented(LEAF);

defineBuiltin('net.cidr_merge', { fn: stub });
