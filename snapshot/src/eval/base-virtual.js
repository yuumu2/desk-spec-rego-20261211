// L020-base-virtual: Virtual over base documents: base data and rules under one path, merged. Its row is in DESIGN.md
// "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull
// request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineHook } from '../core/registry.js';

const LEAF = 'L020-base-virtual';
const stub = () => notImplemented(LEAF);

defineHook('merge', stub);
