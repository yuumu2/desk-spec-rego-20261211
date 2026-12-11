// L096-metadata: rego.metadata.rule, rego.metadata.chain. Its row is in DESIGN.md "Leaves". The seed's stub:
// everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L096-metadata';
const stub = () => notImplemented(LEAF);

defineBuiltin('rego.metadata.rule', { fn: stub });
defineBuiltin('rego.metadata.chain', { fn: stub });
