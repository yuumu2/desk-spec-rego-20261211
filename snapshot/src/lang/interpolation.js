// L036-interpolation: Template strings `$"…{expr}…"` and `` $`…` ``: values as text, escapes, undefined parts. Its
// row is in DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented
// RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin, defineLexeme, defineNode, defineSyntax } from '../core/registry.js';

const LEAF = 'L036-interpolation';
const stub = () => notImplemented(LEAF);

defineLexeme('$', stub);
defineSyntax('term', 'template', stub);
defineNode('Template', stub);
defineBuiltin('internal.template_string', { fn: stub });
