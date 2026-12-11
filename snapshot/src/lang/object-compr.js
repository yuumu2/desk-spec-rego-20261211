// L028-object-compr: Object comprehensions `{k: v | body}` and their key conflict. Its row is in DESIGN.md "Leaves".
// The seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request
// replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineNode, defineSyntax } from '../core/registry.js';

const LEAF = 'L028-object-compr';
const stub = () => notImplemented(LEAF);

defineSyntax('comprehension', 'object', stub);
defineNode('ObjectCompr', stub);
