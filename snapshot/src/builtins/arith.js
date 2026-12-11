// L038-arith: Arithmetic: `+ - * / %` and unary minus, exact over arbitrary-precision numbers, set difference, the
// text of a result. Its row is in DESIGN.md "Leaves". The seed's stub: everything it registers and exports throws
// this leaf's not-implemented RegoError; the leaf's pull request replaces it whole.

import { notImplemented } from '../core/errors.js';
import { defineBuiltin } from '../core/registry.js';

const LEAF = 'L038-arith';
const stub = () => notImplemented(LEAF);

defineBuiltin('plus', { fn: stub });
defineBuiltin('minus', { fn: stub });
defineBuiltin('mul', { fn: stub });
defineBuiltin('div', { fn: stub });
defineBuiltin('rem', { fn: stub });

// add(a, b): the RegoNumber a + b.
export function add() {
  return notImplemented(LEAF);
}

// subtract(a, b): the RegoNumber a - b.
export function subtract() {
  return notImplemented(LEAF);
}

// multiply(a, b): the RegoNumber a * b.
export function multiply() {
  return notImplemented(LEAF);
}

// divide(a, b): the RegoNumber a / b; throws div's errors.
export function divide() {
  return notImplemented(LEAF);
}
