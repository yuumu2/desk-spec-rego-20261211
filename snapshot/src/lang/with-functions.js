// L030-with-functions: `with` on functions and builtins: replaced by a value or by another function. Its row is in
// DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the
// leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineHook } from '../core/registry.js';

const LEAF = 'L030-with-functions';
const stub = () => notImplemented(LEAF);

defineHook('with-function', stub);
