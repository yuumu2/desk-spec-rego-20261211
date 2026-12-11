import { evaluate, intercept, match } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineSpecial, defineSyntax } from '../core/registry.js';
import { INFIX } from '../core/syntax.js';
import { isArray, isObject, isSet } from '../core/value.js';
import { makeBuiltinRef } from '../parser/expr.js';

function parseIn(p, left, token) {
  const minPower = INFIX.in.power + 1;
  if (token.value === ',') {
    const mark = p.mark();
    const second = p.parseTerm(minPower);
    if (!p.at('in')) {
      p.reset(mark);
      return null;
    }
    p.next();
    const right = p.parseTerm(minPower);
    let call = {
      kind: 'Call',
      text: `${left.text}, ${second.text} in ${right.text}`,
      fn: makeBuiltinRef('internal.member_3'),
      args: [left, second, right],
      target: null,
      infix: 'in',
    };
    while (p.at('in')) {
      p.next();
      call = memberCall(call, p.parseTerm(minPower));
    }
    return call;
  }

  return memberCall(left, p.parseTerm(minPower));
}

function memberCall(left, right) {
  return {
    kind: 'Call',
    text: `${left.text} in ${right.text}`,
    fn: makeBuiltinRef('internal.member_2'),
    args: [left, right],
    target: null,
    infix: 'in',
  };
}

function* domainPairs(domain) {
  if (isArray(domain)) {
    for (const [index, value] of domain.entries()) yield [num(index), value];
  } else if (isObject(domain)) {
    yield* domain.entries();
  } else if (isSet(domain)) {
    for (const value of domain.values()) yield [value, value];
  }
}

function* evalMember2(call, env) {
  const [pattern, domainTerm] = call.args;
  for (const [domain, domainEnv] of evaluate(domainTerm, env)) {
    for (const [, value] of domainPairs(domain)) yield* match(pattern, value, domainEnv);
  }
}

function* evalMember3(call, env) {
  const [keyPattern, valuePattern, domainTerm] = call.args;
  for (const [domain, domainEnv] of evaluate(domainTerm, env)) {
    for (const [key, value] of domainPairs(domain)) {
      for (const keyEnv of match(keyPattern, key, domainEnv)) {
        yield* match(valuePattern, value, keyEnv);
      }
    }
  }
}

defineSyntax('infix', 'in', parseIn);
defineSpecial('internal.member_2', evalMember2);
defineSpecial('internal.member_3', evalMember3);

const isMember = (term) => term.kind === 'Call' && term.target?.kind === 'builtin'
  && (term.target.name === 'internal.member_2' || term.target.name === 'internal.member_3');

function memberEval(call, env) {
  return call.target.name === 'internal.member_2' ? evalMember2(call, env) : evalMember3(call, env);
}

intercept('literal', 'Expr', (literal, env, next) => (
  isMember(literal.term) ? memberEval(literal.term, env) : next()
));

intercept('node', 'Call', (call, env, next) => {
  if (!isMember(call)) return next();
  return (function* () {
    let matched = false;
    for (const e of memberEval(call, env)) {
      matched = true;
      yield [true, e];
    }
    if (!matched) {
      // Preserve false for value positions when the core can evaluate every operand.
      for (const [value, e] of next()) {
        if (value === false) yield [false, e];
      }
    }
  })();
});
