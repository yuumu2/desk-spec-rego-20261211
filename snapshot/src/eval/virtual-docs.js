// L019-virtual-docs: Virtual documents: a ref that stops above rules (a package as an object), variables in refs over
// the rule tree, dynamic dispatch. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers throws
// this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineHook } from '../core/registry.js';

const LEAF = 'L019-virtual-docs';
const stub = () => notImplemented(LEAF);

defineHook('extent', stub);
