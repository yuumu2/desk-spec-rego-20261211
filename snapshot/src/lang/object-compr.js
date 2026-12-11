import { CODES, regoError } from '../core/errors.js';
import { evalBody, evaluate } from '../core/eval.js';
import { defineNode, defineSyntax } from '../core/registry.js';
import { equal, keyOf, objectOf } from '../core/value.js';

function parse(p, first, open) {
  if (p.at('}')) p.fail('unexpected "}"');
  const body = p.parseBody('}');
  return { kind: 'ObjectCompr', text: p.text(open), key: first[0], value: first[1], body };
}

function* evalObjectCompr(node, env) {
  const pairs = new Map();
  for (const bodyEnv of evalBody(node.body, env)) {
    for (const [key, keyEnv] of evaluate(node.key, bodyEnv)) {
      for (const [value] of evaluate(node.value, keyEnv)) {
        const id = keyOf(key);
        const previous = pairs.get(id);
        if (previous === undefined) pairs.set(id, [key, value]);
        else if (!equal(previous[1], value)) {
          throw regoError(CODES.evalConflict, 'object keys must be unique');
        }
      }
    }
  }
  yield [objectOf(pairs.values()), env];
}

defineSyntax('comprehension', 'object', parse);
defineNode('ObjectCompr', evalObjectCompr);
