// L024-some-in: `some x in xs` and `some k, v in xs`: iteration with patterns. Its row is in DESIGN.md "Leaves". The
// seed's stub: everything it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces
// it whole.

import { notImplemented } from '../core/errors.js';
import { defineNode, defineSyntax } from '../core/registry.js';

const LEAF = 'L024-some-in';
const stub = () => notImplemented(LEAF);

defineSyntax('literal', 'some in', stub);
defineNode('SomeIn', stub);
