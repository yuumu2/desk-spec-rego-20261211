// L021-not: `not expr` (DESIGN.md "Evaluation"). Negation holds in the incoming env when the inner
// expression is undefined or yields only false. Any holding inner result makes the negation fail.
// The core's approximation refuses every negated Call and scalar false. This leaf replaces it
// through the literal intercept so all inner expressions use the same evaluation rules.

import { evalLiteral, intercept } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { ASSIGN, UNIFY } from '../core/syntax.js';
import { makeBuiltinRef, tryCommaIn } from '../parser/expr.js';

function parseNot(p, token) {
  let term = tryCommaIn(p, p.parseTerm(0));
  if (p.at('=') || p.at(':=')) {
    const op = p.next();
    const right = p.parseTerm(0);
    term = {
      kind: 'Call', text: p.text(token), fn: makeBuiltinRef(op.value === ':=' ? ASSIGN : UNIFY),
      args: [term, right], target: null, infix: op.value,
    };
  }
  return { kind: 'Expr', text: p.text(token), term, negated: true, with: [] };
}

defineSyntax('literal', 'not', parseNot);

function* evalNot(literal, env) {
  const inner = { ...literal, negated: false };
  const results = evalLiteral(inner, env)[Symbol.iterator]();
  if (results.next().done) {
    yield env;
    return;
  }
  results.return?.();
}

defineNode('Not', evalNot);
intercept('literal', 'Not', (literal, env, next) => evalNot(literal, env));
