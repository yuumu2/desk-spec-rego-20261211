// L077-regex-template: regex.template_match. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L077-regex-template';
const stub = () => notImplemented(LEAF);

defineBuiltin('regex.template_match', { fn: stub });
