// L081-semver: semver.is_valid, semver.compare. Its row is in DESIGN.md "Leaves". The seed's stub: everything it
// registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L081-semver';
const stub = () => notImplemented(LEAF);

defineBuiltin('semver.is_valid', { fn: stub });
defineBuiltin('semver.compare', { fn: stub });
