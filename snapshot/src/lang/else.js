// L017-else: `else` chains on complete rules and functions. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineRule } from '../core/registry.js';

const LEAF = 'L017-else';
const stub = () => notImplemented(LEAF);

defineRule('else', stub);
