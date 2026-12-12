// L011-functions: Functions: `f(x) := y if …`, `f(x) if …`, several definitions, arguments matched as patterns, the
// output argument, the conflict error. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers and
// exports throws this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineRule } from '../core/registry.js';

const LEAF = 'L011-functions';
const stub = () => notImplemented(LEAF);

defineRule('function', stub);

// callFunction(ruleSet, args, env): every value of the function `ruleSet` on the argument values `args`.
export function callFunction() {
  return notImplemented(LEAF);
}
