// L022-some: declared locals and their scope (DESIGN.md "The parser", "The AST", "Leaves").
// When `in` follows a variable or pair, this parser passes those Var terms to
// the L024-some-in literal entry as its third argument, leaving `in` unread.
// While L024 is a stub, its not-implemented error triggers the core fallback.
// L012-assign renames locals apart and rejects unused declarations, so the
// evaluator yields the environment it receives once.

import { notImplemented } from '../core/errors.js';
import { defineNode, defineSyntax, syntaxOf } from '../core/registry.js';

const LEAF = 'L022-some';

function parseDeclaredVar(p) {
  const tok = p.peek();
  if (tok.type !== 'ident') p.fail('expected variable');
  p.next();
  return { kind: 'Var', name: tok.value === '_' ? p.freshWildcard() : tok.value, text: tok.text };
}

function parseSomeIn(p, token, vars) {
  const entry = syntaxOf('literal', 'some in');
  if (entry === undefined) throw notImplemented(LEAF);
  return entry(p, token, vars);
}

function parseSome(p, token) {
  const vars = [parseDeclaredVar(p)];
  if (p.at('in')) return parseSomeIn(p, token, vars);
  while (p.accept(',')) {
    vars.push(parseDeclaredVar(p));
    if (vars.length === 2 && p.at('in')) return parseSomeIn(p, token, vars);
  }
  return { kind: 'Some', text: p.text(token), vars, negated: false, with: [] };
}

function* evaluateSome(_node, env) {
  yield env;
}

defineSyntax('literal', 'some', parseSome);
defineNode('Some', evaluateSome);
