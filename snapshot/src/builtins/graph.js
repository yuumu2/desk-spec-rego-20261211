// L069-graph: graph.reachable, graph.reachable_paths. Its row is in DESIGN.md "Leaves". The seed's stub: everything
// it registers throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L069-graph';
const stub = () => notImplemented(LEAF);

defineBuiltin('graph.reachable', { fn: stub });
defineBuiltin('graph.reachable_paths', { fn: stub });
