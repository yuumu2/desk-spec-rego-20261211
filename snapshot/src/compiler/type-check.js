import { mapChildren } from '../core/ast.js';
import { catalogueEntry } from '../core/catalogue.js';
import { onStageError } from '../core/compile.js';
import { CODES, RegoError } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { refPathText } from '../core/text.js';
import { declText, typeText } from '../core/types.js';
import { treeNodeAt, writtenKey } from './modules.js';
import { collectBodyLocals, collectBoundNames, dottedNameOf } from './modules/resolve.js';
import { ANY, BOOLEAN, array, intersection, keysOf, lookup, object, scalar, set, tuple, union } from './type-check/types.js';

const ruleSetAt = (tree, path) => tree && treeNodeAt(tree, path)?.rules;
const arityOf = (set) => set.rules[0]?.args?.length ?? set.default?.args?.length ?? 0;
const wrongArity = (count, arity, output) => count < arity || count > arity + Number(output);
const dataRef = (ref) => ref.kind === 'Ref' && ref.head.kind === 'Var' && ref.head.name === 'data';

function report(messages) {
  if (messages.length) throw new RegoError(messages.map((message) => ({ code: CODES.type, message })));
}

function* nodesOf(tree) {
  if (!tree) return;
  yield tree;
  for (const child of tree.children.values()) yield* nodesOf(child);
}

onStageError((stage, error, { tree }) => {
  if (stage !== 'modules' || !(error instanceof RegoError) || error.code !== CODES.type) return false;
  return error.errors.every(({ code, message }) => {
    if (code !== CODES.type) return false;
    if (/^function .+ has arity \d+, got 1 arguments$/.test(message)) return true;
    return message.startsWith('undefined function ') && Array.from(nodesOf(tree)).some(
      (node) => node.rules && message === `undefined function data.${node.path.join('.')}`,
    );
  });
});

function* ruleBranches(rule) {
  for (let branch = rule; branch; branch = branch.else) yield branch;
}

function collectCallLocals(body, locals, tree) {
  collectBodyLocals(body, locals);
  for (const literal of body) {
    if (literal.kind === 'And' || literal.kind === 'Or') {
      collectCallLocals(literal.left, locals, tree);
      collectCallLocals(literal.right, locals, tree);
    }
    if (literal.kind !== 'Expr' || literal.term.kind !== 'Call' || literal.negated) continue;
    const { args, target } = literal.term;
    if (target?.kind === 'builtin' && target.name === 'eq') {
      args.forEach((arg) => collectBoundNames(arg, locals));
    } else {
      const rules = target?.kind === 'function' && ruleSetAt(tree, target.path);
      const arity = rules ? arityOf(rules) : catalogueEntry(target?.name)?.arity;
      if (args.length === arity + 1) collectBoundNames(args[arity], locals);
    }
  }
}

export function checkFunctions({ modules, query, tree }) {
  const messages = [];
  function visit(node, locals, inQuery, top = false) {
    const child = (term) => visit(term, locals, inQuery);
    if (node.kind === 'Expr') {
      visit(node.term, locals, inQuery, true);
      for (const { value } of node.with ?? []) child(value);
    } else if (node.kind === 'Call') {
      node.args.forEach(child);
      child(node.fn);
      const { target, fn, args } = node;
      if (target?.kind === 'builtin') {
        const entry = catalogueEntry(target.name);
        if (entry && wrongArity(args.length, entry.arity, top)) messages.push(`${target.name}: arity mismatch`);
        return;
      }
      if (!target && fn.head?.kind === 'Var' && locals.has(fn.head.name)) return;
      const path = target?.path ?? (dataRef(fn) && fn.path.every((s) => s.kind === 'Scalar')
        ? fn.path.map((s) => s.value) : null);
      const set = path && ruleSetAt(tree, path);
      if (set) {
        const arity = arityOf(set);
        if (wrongArity(args.length, arity, top && set.kind === 'function')) {
          const name = refPathText(path);
          messages.push(inQuery ? `${name}: arity mismatch`
            : `function ${name} has arity ${arity}, got ${args.length} argument${args.length === 1 ? '' : 's'}`);
        }
      } else if (!target) {
        messages.push(`undefined function ${dottedNameOf(fn) ?? fn.text}`);
      }
    } else if (node.kind === 'SomeIn' || node.kind === 'Every') {
      child(node.domain);
      if (node.kind === 'Every') {
        const inner = new Set(locals);
        collectBoundNames(node.key, inner);
        collectBoundNames(node.value, inner);
        visitBody(node.body, inner, inQuery);
      }
      for (const { value } of node.with ?? []) child(value);
    } else if (node.kind.endsWith('Compr')) {
      const inner = new Set(locals);
      collectCallLocals(node.body, inner, tree);
      mapChildren(node, (term) => visit(term, inner, inQuery));
    } else {
      const { with: modifiers, ...plain } = node;
      mapChildren(plain, child);
      for (const { value } of modifiers ?? []) child(value);
    }
  }

  function visitBody(body, locals, inQuery) {
    collectCallLocals(body, locals, tree);
    for (const literal of body) visit(literal, locals, inQuery);
  }

  for (const mod of modules) {
    for (const rule of mod.rules) {
      for (const branch of ruleBranches(rule)) {
        const locals = new Set();
        for (const arg of branch.args ?? []) collectBoundNames(arg, locals);
        collectCallLocals(branch.body, locals, tree);
        for (const term of [...branch.ref.path, branch.key, branch.value]) {
          if (term) visit(term, locals, false);
        }
        visitBody(branch.body, locals, false);
      }
    }
  }
  visitBody(query, new Set(), true);
  report(messages);
}

defineStage('functions', checkFunctions);

const membership = new Set(['internal.member_2', 'internal.member_3']);

function objectType(entries) {
  const fields = new Map();
  const keys = [];
  const values = [];
  for (const { term, key, value } of entries) {
    if (term?.kind === 'Scalar') {
      fields.set(term.value, union(fields.has(term.value) ? [fields.get(term.value), value] : [value]));
    } else {
      keys.push(key);
      values.push(value);
    }
  }
  return object(fields.size ? [...fields].map(([key, value]) => ({ key, value })) : null,
    keys.length ? { key: union(keys), value: union(values) } : null);
}

class Inference {
  constructor(tree, types, signatures) {
    this.tree = tree;
    this.types = types;
    this.signatures = signatures;
  }

  refine(pattern, type, scope) {
    if (!pattern || !scope.narrow) return;
    switch (pattern.kind) {
      case 'Var': {
        const previous = scope.env.get(pattern.name) ?? ANY;
        const next = intersection(previous, type);
        // Retain disjoint evidence so validation can still diagnose the call.
        if (next && typeText(next) !== typeText(previous)) {
          scope.env.set(pattern.name, next);
          scope.changed = true;
        }
        break;
      }
      case 'ArrayTerm':
        pattern.items.forEach((item, i) => this.refine(item, lookup(type, true, i), scope));
        break;
      case 'SetTerm':
        for (const item of pattern.items) this.refine(item, lookup(type, false), scope);
        break;
      case 'ObjectTerm':
        for (const [key, value] of pattern.entries) {
          this.refine(key, keysOf(type), scope);
          this.refine(value, lookup(type, key.kind === 'Scalar', key.value), scope);
        }
        break;
      default:
        break;
    }
  }

  ref(term, scope) {
    let type = this.term(term.head, scope);
    for (const segment of term.path) this.term(segment, scope);
    let start = 0;
    if (dataRef(term) && !scope.env.has('data')) {
      let node = this.tree;
      for (const [i, segment] of term.path.entries()) {
        if (segment.kind !== 'Scalar') break;
        node = node?.children.get(writtenKey(segment.value));
        if (!node) break;
        if (node.rules) {
          type = this.types.get(node.rules) ?? ANY;
          start = i + 1;
        }
      }
    }
    for (const segment of term.path.slice(start)) type = lookup(type, segment.kind === 'Scalar', segment.value);
    return type;
  }

  call(call, scope, top) {
    const args = call.args.map((arg) => this.term(arg, scope));
    this.term(call.fn, scope);
    const { target } = call;
    if (!target) return ANY;
    const name = target.kind === 'builtin' ? target.name : refPathText(target.path);
    if (target.kind === 'builtin' && (name === 'assign' || name === 'eq')) {
      if (args.length === 2) {
        this.refine(call.args[0], args[1], scope);
        if (name === 'eq') this.refine(call.args[1], args[0], scope);
      }
      return BOOLEAN;
    }
    if (target.kind === 'builtin' && membership.has(name)) return BOOLEAN;
    const decl = target.kind === 'builtin' ? catalogueEntry(name)?.decl
      : this.signatures.get(ruleSetAt(this.tree, target.path));
    if (!decl || wrongArity(args.length, decl.args.length, top)) return ANY;
    const output = args.length > decl.args.length;
    const expected = output ? [...decl.args, decl.result] : decl.args;
    if (scope.messages && args.some((arg, i) => !intersection(arg, expected[i]))) {
      scope.messages.push(`${name}: invalid argument(s)`);
    }
    for (let i = 0; i < expected.length; i++) {
      if (scope.usage || (output && i === decl.args.length)) this.refine(call.args[i], expected[i], scope);
    }
    return decl.result;
  }

  term(term, scope, top = false) {
    if (!term) return ANY;
    const infer = (child) => this.term(child, scope);
    switch (term.kind) {
      case 'Scalar': return scalar(term.value);
      case 'Var': return scope.env.get(term.name) ?? ANY;
      case 'Ref': return this.ref(term, scope);
      case 'Call': return this.call(term, scope, top);
      case 'ArrayTerm': return tuple(term.items.map(infer));
      case 'SetTerm': return set(union(term.items.map(infer)));
      case 'ObjectTerm':
        return objectType(term.entries.map(([key, value]) => ({ term: key, key: infer(key), value: infer(value) })));
      case 'ArrayCompr':
      case 'SetCompr':
      case 'ObjectCompr': {
        const head = term.kind === 'ObjectCompr' ? [term.key, term.value] : [term.term];
        const inner = this.childScope(term.body, scope);
        this.settle(term.body, head, inner, scope.usage || Boolean(scope.messages));
        const types = head.map((value) => this.term(value, inner));
        this.body(term.body, inner);
        if (term.kind === 'ObjectCompr') return object(null, { key: types[0], value: types[1] });
        return term.kind === 'ArrayCompr' ? array(types[0]) : set(types[0]);
      }
      case 'Template':
        for (const part of term.parts) if (typeof part !== 'string') infer(part);
        return scalar('');
      default:
        return ANY;
    }
  }

  childScope(body, parent, patterns = []) {
    const env = new Map(parent.env);
    const locals = new Set();
    collectBodyLocals(body, locals);
    for (const pattern of patterns) collectBoundNames(pattern, locals);
    for (const name of locals) env.set(name, ANY);
    return { env, messages: parent.messages, narrow: false };
  }

  body(body, scope) {
    for (const literal of body) {
      switch (literal.kind) {
        case 'Expr':
          this.term(literal.term, scope, true);
          break;
        case 'SomeIn':
        case 'Every': {
          const domain = this.term(literal.domain, scope);
          const bind = (inner) => {
            this.refine(literal.key, keysOf(domain), inner);
            this.refine(literal.value, lookup(domain, false), inner);
          };
          if (literal.kind === 'SomeIn') {
            bind(scope);
          } else {
            const inner = this.childScope(literal.body, scope, [literal.key, literal.value]);
            bind({ ...inner, narrow: true });
            this.settle(literal.body, [], inner, scope.usage || Boolean(scope.messages));
            this.body(literal.body, inner);
          }
          break;
        }
        case 'And':
          this.body(literal.left, scope);
          this.body(literal.right, scope);
          break;
        case 'Or':
          for (const side of [literal.left, literal.right]) {
            const inner = this.childScope(side, scope);
            this.settle(side, [], inner, scope.usage || Boolean(scope.messages));
            this.body(side, inner);
          }
          break;
        default:
          break;
      }
      for (const { value } of literal.with ?? []) this.term(value, scope);
    }
  }

  settle(body, head, scope, usage = true) {
    // Each pass can propagate across another variable or term. Bound the work for
    // recursive structural constraints such as unifying a variable with its own array.
    let budget = 1;
    function count(node) {
      budget++;
      mapChildren(node, count);
    }
    for (const node of [...body, ...head]) if (node) count(node);
    const pass = { env: scope.env, narrow: true, usage: false };
    const propagate = () => {
      for (let i = 0; i < budget; i++) {
        pass.changed = false;
        this.body(body, pass);
        for (const term of head) this.term(term, pass);
        if (!pass.changed) break;
      }
    };
    // Learn bindings before applying expected input types, so a call cannot
    // supply evidence that masks an incompatible assignment or unification.
    propagate();
    if (usage) {
      pass.usage = true;
      propagate();
    }
  }

  rule(rule, messages) {
    const scope = { env: new Map(), messages, narrow: false };
    const head = [...rule.ref.path, rule.key, rule.value];
    this.settle(rule.body, head, scope);
    for (const segment of rule.ref.path) this.term(segment, scope);
    const key = this.term(rule.key, scope);
    const value = rule.value ? this.term(rule.value, scope) : BOOLEAN;
    if (messages) this.body(rule.body, scope);
    const args = (rule.args ?? []).map((arg) => this.term(arg, { ...scope, messages: undefined }));
    return { args, key, value, keyTerm: rule.key };
  }
}

export function checkTypes({ modules, query, tree }) {
  const sets = [...nodesOf(tree)].flatMap(({ rules }) => rules ? [rules] : []);
  let types = new Map();
  let signatures = new Map();
  // Acyclic rule sets settle within one pass per dependency level. Use a
  // snapshot per pass so the inferred types do not depend on module order.
  for (let pass = 0; pass < sets.length; pass++) {
    const inference = new Inference(tree, types, signatures);
    const nextTypes = new Map();
    const nextSignatures = new Map();
    let changed = false;
    for (const rules of sets) {
      if (rules.kind === 'ref') continue;
      const definitions = [...rules.rules.flatMap((rule) => [...ruleBranches(rule)]),
        ...(rules.default ? [rules.default] : [])].map((rule) => inference.rule(rule));
      if (rules.kind === 'function') {
        const decl = {
          args: Array.from({ length: arityOf(rules) }, (_, i) => union(definitions.map((d) => d.args[i] ?? ANY))),
          result: union(definitions.map((d) => d.value)),
        };
        nextSignatures.set(rules, decl);
        const previous = signatures.get(rules);
        changed ||= !previous || declText(previous) !== declText(decl);
      } else {
        let type;
        switch (rules.kind) {
          case 'set': type = set(union(definitions.map((d) => d.key))); break;
          case 'object':
            type = objectType(definitions.map((d) => ({ term: d.keyTerm, key: d.key, value: d.value })));
            break;
          default: type = union(definitions.map((d) => d.value)); break;
        }
        nextTypes.set(rules, type);
        changed ||= typeText(types.get(rules) ?? ANY) !== typeText(type);
      }
    }
    types = nextTypes;
    signatures = nextSignatures;
    if (!changed) break;
  }

  const inference = new Inference(tree, types, signatures);
  const messages = [];
  for (const mod of modules) {
    for (const rule of mod.rules) {
      for (const branch of ruleBranches(rule)) inference.rule(branch, messages);
    }
  }
  const scope = { env: new Map(), messages, narrow: false };
  inference.settle(query, [], scope);
  inference.body(query, scope);
  report(messages);
}

defineStage('types', checkTypes);
