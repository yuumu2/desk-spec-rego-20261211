// L078-regex-globs: regex.globs_match: whether two regular expressions over a glob subset intersect. Its row is in
// DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the
// leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L078-regex-globs';
const stub = () => notImplemented(LEAF);

defineBuiltin('regex.globs_match', { fn: stub });
