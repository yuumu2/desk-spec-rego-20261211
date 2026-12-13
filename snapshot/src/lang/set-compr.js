// L027-set-compr: Set comprehensions `{t | body}` (DESIGN.md "Scope").
// The body sees the surrounding bindings, and its own bindings stay local.
// Elements are Rego values under set semantics: equal values (by value, via
// setOf/keyOf — arrays, objects and sets included) are one element, a body
// solution whose term is undefined contributes nothing, and a body that never
// holds yields the defined empty set.

import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { setOf } from '../core/value.js';

function parse(p, first, open) {
  const body = p.parseBody('}');
  if (body.length === 0) p.fail('expected a nonempty set comprehension body');
  return { kind: 'SetCompr', text: p.text(open), term: first, body };
}

function* collect(node, env) {
  const values = [];
  for (const bodyEnv of evalBody(node.body, env)) {
    for (const [value] of evaluate(node.term, bodyEnv)) values.push(value);
  }
  yield [setOf(values), env];
}

defineSyntax('comprehension', 'set', parse);
defineNode('SetCompr', collect);
