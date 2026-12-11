// L026-array-compr: Array comprehensions `[t | body]` (DESIGN.md "Scope").
// The body sees the surrounding bindings, and its own bindings stay local.
// Elements follow body-solution order, with duplicates kept.

import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { arrayOf } from '../core/value.js';

function parse(p, first, open) {
  const body = p.parseBody(']');
  if (body.length === 0) p.fail('expected a nonempty array comprehension body');
  return { kind: 'ArrayCompr', text: p.text(open), term: first, body };
}

function* collect(node, env) {
  const values = [];
  for (const bodyEnv of evalBody(node.body, env)) {
    for (const [value] of evaluate(node.term, bodyEnv)) values.push(value);
  }
  yield [arrayOf(values), env];
}

defineSyntax('comprehension', 'array', parse);
defineNode('ArrayCompr', collect);
