// L037-logic-ops: `and` and `or` under `import rego.v2` or `future.keywords.and`/`.or`, grouping, `not (…)`. Its row
// is in DESIGN.md "Leaves". The seed's stub: everything it registers throws this leaf's not-implemented RegoError;
// the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineNode, defineSyntax } from '../core/registry.js';

const LEAF = 'L037-logic-ops';
const stub = () => notImplemented(LEAF);

defineSyntax('logic', 'and', stub);
defineSyntax('logic', 'or', stub);
defineNode('And', stub);
defineNode('Or', stub);
