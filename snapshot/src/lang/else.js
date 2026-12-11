// L017-else: a definition answers only when its body and head yield a value.
import { afterStages } from '../core/compile.js';
import { anyValue, headValues } from '../core/definitions.js';
import { intercept } from '../core/eval.js';
import { defineRule } from '../core/registry.js';
import { keyOf } from '../core/value.js';

function* walkEntries(start, env, accepts) {
  for (let link = start; link !== null; link = link.else) {
    let held = false;
    for (const value of headValues(link, env)) {
      if (!accepts(value)) continue;
      held = true;
      yield [value, link];
    }
    if (held) return;
  }
}

function* walkValues(start, env, accepts = anyValue) {
  for (const [value] of walkEntries(start, env, accepts)) yield value;
}

function* values(rule, env, args, accepts = anyValue) {
  yield* walkValues(rule.else, env, accepts);
}

function* entries(rule, env) {
  yield* walkEntries(rule.else, env, anyValue);
}

defineRule('else', { values, entries });

const chains = new WeakMap();
const pathKey = (path) => JSON.stringify(path.map(keyOf));

function chainCall(path) {
  return {
    kind: 'Call',
    text: '',
    fn: {
      kind: 'Ref',
      text: '',
      head: { kind: 'Var', name: 'data', text: 'data' },
      path: path.map((value) => ({ kind: 'Scalar', text: JSON.stringify(value), value })),
    },
    args: [],
    target: { kind: 'function', path },
    infix: null,
  };
}

// Route every chained complete definition through the walker so an undefined
// head falls through even when its body holds. The synthetic head leaves
// agreement, conflicts, and defaults to the complete evaluator.
afterStages((program) => {
  if (program.tree === null) return;
  const definitions = new Map();
  const pending = [program.tree];
  while (pending.length > 0) {
    const { children, rules } = pending.pop();
    for (const child of children.values()) pending.push(child);
    if (rules?.kind !== 'complete') continue;
    rules.rules = rules.rules.map((rule) => {
      if (rule.else === null) return rule;
      const path = [...rules.path, `else$chain$${definitions.size}`];
      definitions.set(pathKey(path), rule);
      return { ...rule, body: [], else: null, value: chainCall(path) };
    });
  }
  if (definitions.size > 0) chains.set(program, definitions);
});

function* evaluateChain(rule, env) {
  for (const value of walkValues(rule, env)) yield [value, env];
}

intercept('node', 'Call', (call, env, next) => {
  if (call.target?.kind !== 'function') return next();
  const rule = chains.get(env.ctx.program)?.get(pathKey(call.target.path));
  return rule === undefined ? next() : evaluateChain(rule, env);
});
