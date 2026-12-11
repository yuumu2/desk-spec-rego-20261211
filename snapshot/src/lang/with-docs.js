// L029-with-docs: `with input as …` and `with data.… as …`: replaced documents, several modifiers, the merge error.
// Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented
// RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineNode } from '../core/registry.js';

const LEAF = 'L029-with-docs';
const stub = () => notImplemented(LEAF);

defineNode('With', stub);
