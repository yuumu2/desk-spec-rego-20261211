import { treeNodeAt, writtenKey } from '../compiler/modules.js';
import { evalLiteral, evaluate, intercept } from '../core/eval.js';
import { num } from '../core/number.js';
import { defineHook } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { compare, isArray, isObject, isSet, objectOf } from '../core/value.js';
import { baseStep } from './eval/lookup.js';
import { nodeDocument } from './eval/rules.js';

function extent(node, ctx) {
  const entries = [];
  for (const child of node.children.values()) {
    const value = nodeDocument(child, ctx);
    if (value !== undefined) entries.push([child.key, value]);
  }
  return objectOf(entries);
}

defineHook('extent', extent);

const dataMock = Symbol('data mock');

function isMocked(node, ctx) {
  for (let mock = ctx.overrides?.[dataMock]; mock !== undefined; mock = mock.parent) {
    if (ctx.data !== mock.data && mock.path.length === node.path.length
      && node.path.every((key, index) => writtenKey(key) === mock.path[index])) return true;
  }
  return false;
}

function* markMock(literal, env, path) {
  const { ctx } = env;
  const overrides = {
    ...ctx.overrides,
    [dataMock]: { literal, path, data: ctx.data, parent: ctx.overrides?.[dataMock] },
  };
  const marked = ctx.derive({ overrides });
  marked.cache = ctx.cache;
  for (const result of evalLiteral(literal, env.withContext(marked))) {
    yield result.withContext(ctx);
  }
}

// The core stores a data replacement in ctx.data. Record its target so the
// scan can distinguish a mock from ordinary base data beside virtual children.
intercept('literal', 'With', (literal, env, next) => {
  const { target } = literal.with[0];
  if (env.ctx.overrides?.[dataMock]?.literal === literal
    || target.head.kind !== 'Var' || target.head.name !== 'data'
    || target.path.some((segment) => segment.kind !== 'Scalar')) return next();
  const path = target.path.map((segment) => segment.value);
  const node = treeNodeAt(env.ctx.program.tree, path);
  if (node?.rules !== null) return next();
  return markMock(literal, env, path.map(writtenKey));
});

function* baseEntries(base) {
  if (isArray(base)) {
    for (let i = 0; i < base.length; i += 1) yield [num(i), base[i]];
  } else if (isObject(base)) {
    yield* base.entries();
  } else if (isSet(base)) {
    for (const item of base.values()) yield [item, item];
  }
}

function scan(path, env) {
  let node = env.ctx.program.tree;
  let base = env.ctx.data;
  for (const [index, segment] of path.entries()) {
    if (node === undefined || node.rules !== null || isMocked(node, env.ctx)) return;
    let key;
    if (segment.kind === 'Scalar') {
      key = segment.value;
    } else if (segment.kind === 'Var') {
      key = env.lookup(segment.name);
      if (key === undefined) return { index, node, base, name: segment.name };
    } else {
      return;
    }
    node = node.children.get(writtenKey(key));
    base = base === undefined ? undefined : baseStep(base, key);
  }
}

function* substitute(ref, env, { index, node, base, name }) {
  const keys = new Map();
  for (const [key] of baseEntries(base)) keys.set(writtenKey(key), key);
  for (const child of node.children.values()) {
    // A function declaration contributes no document key.
    if (child.rules?.kind !== 'function') keys.set(writtenKey(child.key), child.key);
  }

  for (const key of [...keys.values()].sort(compare)) {
    const path = ref.path.slice();
    path[index] = { kind: 'Scalar', value: key, text: textOf(key) };
    yield* evaluate({ ...ref, path }, env.bind(name, key));
  }
}

intercept('node', 'Ref', (ref, env, next) => {
  if (ref.head.kind !== 'Var' || ref.head.name !== 'data' || env.isBound('data')) return next();
  const hit = scan(ref.path, env);
  return hit === undefined ? next() : substitute(ref, env, hit);
});
