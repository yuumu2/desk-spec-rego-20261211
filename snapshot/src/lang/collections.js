// L014-collections: Array, object and set terms: `[…]`, `{k: v}`, `{a, b}`, `set()`, any value as a key, their
// elements evaluated. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's
// not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineNode, defineSyntax } from '../core/registry.js';

const LEAF = 'L014-collections';
const stub = () => notImplemented(LEAF);

defineSyntax('term', '[', stub);
defineSyntax('term', '{', stub);
defineSyntax('term', 'set()', stub);
defineNode('ArrayTerm', stub);
defineNode('ObjectTerm', stub);
defineNode('SetTerm', stub);
