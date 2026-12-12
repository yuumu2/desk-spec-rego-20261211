// L033-recursion: Recursion: rules and functions that depend on themselves (DESIGN.md
// "Compile stages"): the `recursion` stage, OPA v1.23.0's recursion check read against the
// real binary. Every rule set that lies on a cycle of the rule graph is reported, one
// rego_recursion_error per set, in rule-set order (modules in file-name order, then source
// order): `rule <path> is recursive: <path> -> ... -> <path>`, the cycle rotated to start
// at the reported set. A cycle that runs through a reference whose segment is not known at
// compile time (a rule reference used as a segment, a variable) is only a may-be cycle:
// `rule <path> may be recursive: ... (<ref> [in <owner>] refers to <target> if <binding>)`,
// where a binding names what the unknown segment would have to be, with OPA's reason:
// a rule segment is `(rule values aren't known at compile time)`, a variable that comes
// from a rule is `(<name> comes from rule <path>, whose value isn't known at compile time)`,
// a variable that comes from an input reference is `(<name> comes from <input ref>)`, and
// a function argument is `(<name> is an argument of <function path>)`. A variable the body
// binds to a ground value (by `:=`, by `=`, or by ranging over a ground array) makes the
// segment ground, so such a cycle is a plain `is recursive`.
//
// The seed's modules stage already has a first recursion family (modules/checks.js), but it
// reports only the first cyclic set and only cycles of up to two sets; longer cycles reach
// this stage unreported (and function cycles of three or more are not caught at evaluation
// either). The review below defers the seed family's error to this stage, which re-reports
// every cycle in OPA's words. The families the modules stage runs after its recursion
// family (call kinds, refs) produce only errors OPA itself reports after recursion
// (argument-kind and match errors), so nothing is re-run here: when the seed family does
// not fire, those families run as usual inside the modules stage, before this stage.

import { onStageError } from '../core/compile.js';
import { CODES, RegoError } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { refPathText, textOf } from '../core/text.js';
import { compareStrings } from '../core/value.js';
import { dotted, groundPrefix, nodeAt, patternVars, ruleSetsInOrder, segKey } from './modules/safety.js';

onStageError((stage, error) => {
  if (stage !== 'modules' || !(error instanceof RegoError)) return false;
  return error.errors.every(({ code }) => code === CODES.recursion);
});

// ---- walking rules (the modules/checks.js walk, over this stage's program) ----

function walkTerm(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  switch (node.kind) {
    case 'Ref':
      walkTerm(node.head, visit);
      for (const s of node.path) walkTerm(s, visit);
      break;
    case 'Call':
      walkTerm(node.fn, visit);
      for (const a of node.args) walkTerm(a, visit);
      break;
    case 'ArrayTerm':
    case 'SetTerm':
      for (const item of node.items) walkTerm(item, visit);
      break;
    case 'ObjectTerm':
      for (const [k, v] of node.entries) {
        walkTerm(k, visit);
        walkTerm(v, visit);
      }
      break;
    case 'ArrayCompr':
    case 'SetCompr':
      walkTerm(node.term, visit);
      walkBody(node.body, visit);
      break;
    case 'ObjectCompr':
      walkTerm(node.key, visit);
      walkTerm(node.value, visit);
      walkBody(node.body, visit);
      break;
    case 'Template':
      for (const part of node.parts) if (typeof part !== 'string') walkTerm(part, visit);
      break;
    default:
      break;
  }
}

function walkLiteral(lit, visit) {
  switch (lit.kind) {
    case 'Expr':
      walkTerm(lit.term, visit);
      break;
    case 'SomeIn':
      if (lit.key) walkTerm(lit.key, visit);
      walkTerm(lit.value, visit);
      walkTerm(lit.domain, visit);
      break;
    case 'Every':
      if (lit.key) walkTerm(lit.key, visit);
      walkTerm(lit.value, visit);
      walkTerm(lit.domain, visit);
      walkBody(lit.body, visit);
      break;
    case 'And':
    case 'Or':
      walkBody(lit.left, visit);
      walkBody(lit.right, visit);
      break;
    default:
      break;
  }
  for (const m of lit.with ?? []) walkTerm(m.value, visit);
}

function walkBody(body, visit) {
  for (const lit of body) walkLiteral(lit, visit);
}

// ---- what a variable in one rule branch is known to come from ----

// The source a term assigns from: a ground scalar, a data reference (a rule, whose value is
// not known at compile time), an input reference, or another variable's own source.
function sourceOf(term, prov) {
  if (term.kind === 'Scalar') return { type: 'ground', value: term.value };
  if (term.kind === 'Ref' && term.head.kind === 'Var' && term.head.name === 'data'
    && term.path.every((s) => s.kind === 'Scalar')) {
    return { type: 'rule', path: term.path.map((s) => s.value) };
  }
  if (term.kind === 'Ref' && term.head.kind === 'Var' && term.head.name === 'input') {
    return { type: 'input', text: term.text };
  }
  if (term.kind === 'Var') return prov.get(term.name) ?? null;
  if (term.kind === 'Ref' && term.head.kind === 'Var' && term.path.length === 0) {
    return prov.get(term.head.name) ?? null;
  }
  return null;
}

function provenance(branch, ownerPath) {
  const prov = new Map();
  for (const arg of branch.args ?? []) {
    const vars = [];
    patternVars(arg, vars);
    for (const name of vars) prov.set(name, { type: 'arg', owner: ownerPath });
  }
  const scan = (body) => {
    for (const lit of body) {
      if (lit.kind === 'And' || lit.kind === 'Or') {
        scan(lit.left);
        scan(lit.right);
      } else if (lit.kind === 'Every') scan(lit.body);
      else if (lit.kind === 'SomeIn' && lit.value?.kind === 'Var'
        && (lit.domain.kind === 'ArrayTerm' || lit.domain.kind === 'SetTerm')
        && lit.domain.items.every((i) => i.kind === 'Scalar')) {
        prov.set(lit.value.name, { type: 'groundSet', values: lit.domain.items.map((i) => i.value) });
      } else if (lit.kind === 'Expr' && lit.term.kind === 'Call' && !lit.negated) {
        const { target, args } = lit.term;
        if (target?.kind !== 'builtin' || (target.name !== 'assign' && target.name !== 'eq')) continue;
        const [a, b] = args;
        if (a?.kind === 'Var' && b) { const s = sourceOf(b, prov); if (s) prov.set(a.name, s); }
        if (b?.kind === 'Var' && a) { const s = sourceOf(a, prov); if (s) prov.set(b.name, s); }
      }
    }
  };
  scan(branch.body);
  return prov;
}

// ---- the segments of a data reference, against one target path ----

// What one segment is known to be: a ground value, or an unknown that may be the target's
// segment there — with the binding text OPA gives it, and how the segment prints inside the
// explained reference.
function classify(seg, prov) {
  if (seg.kind === 'Scalar') return { ground: seg.value };
  if (seg.kind === 'Var') {
    const src = prov.get(seg.name);
    if (src?.type === 'ground') return { ground: src.value };
    if (src?.type === 'groundSet' && src.values.length === 1) return { ground: src.values[0] };
    if (src?.type === 'rule') {
      return { may: { name: seg.name, shown: seg.name, reason: `(${seg.name} comes from rule ${dotted(src.path)}, whose value isn't known at compile time)` } };
    }
    if (src?.type === 'input') return { may: { name: seg.name, shown: seg.name, reason: `(${seg.name} comes from ${src.text})` } };
    if (src?.type === 'arg') return { may: { name: seg.name, shown: seg.name, reason: `(${seg.name} is an argument of ${dotted(src.owner)})` } };
    return { may: { name: seg.name, shown: seg.name, reason: '' } };
  }
  if (seg.kind === 'Ref' && seg.head.kind === 'Var' && seg.head.name === 'data'
    && seg.path.every((s) => s.kind === 'Scalar')) {
    const text = refPathText(seg.path.map((s) => s.value));
    return { may: { name: text, shown: text, reason: `(rule values aren't known at compile time)` } };
  }
  if (seg.kind === 'Ref' && seg.head.kind === 'Var' && seg.head.name === 'input') {
    return { may: { name: seg.text, shown: seg.text, reason: '' } };
  }
  return { may: null };
}

function segShown(cls, seg) {
  if (cls.ground !== undefined) {
    return typeof cls.ground === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(cls.ground)
      ? `.${cls.ground}` : `[${textOf(cls.ground)}]`;
  }
  return `[${cls.may?.shown ?? seg.text ?? '_'}]`;
}

// The edges one data reference in a rule may take: every rule set at or under the reference's
// path, and the set the reference extends past. An unknown segment matches any one segment.
function refEdges(ref, sets, out, prov, owner) {
  const classes = ref.path.map((seg) => classify(seg, prov));
  for (const s of sets) {
    const target = s.path;
    const n = Math.min(ref.path.length, target.length);
    let may = false;
    const bindings = [];
    let matches = true;
    let lastMay = -1;
    for (let i = 0; i < n; i++) {
      const cls = classes[i];
      if (cls.ground !== undefined) {
        if (segKey(cls.ground) !== segKey(target[i])) { matches = false; break; }
      } else {
        may = true;
        lastMay = i;
        if (cls.may) bindings.push(`${cls.may.name} is ${textOf(target[i])}${cls.may.reason ? ` ${cls.may.reason}` : ''}`);
      }
    }
    if (!matches) continue;
    const shown = `data${classes.slice(0, lastMay + 1).map((cls, i) => segShown(cls, ref.path[i])).join('')}`;
    const edge = { to: s.node, may, owner, refText: may ? shown : '', targetText: dotted(target), bindings };
    const existing = out.find((e) => e.to === s.node);
    if (existing === undefined) out.push(edge);
    else if (existing.may && !may) Object.assign(existing, edge);
  }
}

function collectEdges(rule, sets, out, owner) {
  for (let branch = rule; branch; branch = branch.else) {
    const prov = provenance(branch, owner);
    const visit = (node) => {
      if (node.kind === 'Ref' && node.head.kind === 'Var' && node.head.name === 'data') {
        refEdges(node, sets, out, prov, owner);
      }
    };
    for (const s of branch.ref.path) walkTerm(s, visit);
    if (branch.key) walkTerm(branch.key, visit);
    if (branch.value) walkTerm(branch.value, visit);
    walkBody(branch.body, visit);
  }
}

// ---- cycles ----

function findCycle(start, edgesOf) {
  const path = [start];
  const via = [];
  const onPath = new Set([start]);
  const safe = new Set();
  const frames = [{ node: start, idx: 0 }];
  while (frames.length > 0) {
    const frame = frames[frames.length - 1];
    const edges = edgesOf.get(frame.node) ?? [];
    if (frame.idx >= edges.length) {
      frames.pop();
      safe.add(frame.node);
      if (frame.node !== start) {
        path.pop();
        via.pop();
        onPath.delete(frame.node);
      }
      continue;
    }
    const edge = edges[frame.idx];
    frame.idx += 1;
    if (edge.to === start) return { cycle: [...path, start], edges: [...via, edge] };
    if (onPath.has(edge.to) || safe.has(edge.to)) continue;
    path.push(edge.to);
    via.push(edge);
    onPath.add(edge.to);
    frames.push({ node: edge.to, idx: 0 });
  }
  return null;
}

function explain(found, startPath, byNode) {
  const mayEdge = found.edges.find((e) => e.may);
  if (mayEdge === undefined || mayEdge.bindings.length === 0) return '';
  const inOwner = dotted(mayEdge.owner) === dotted(startPath) ? '' : ` in ${dotted(mayEdge.owner)}`;
  return ` (${mayEdge.refText}${inOwner} refers to ${mayEdge.targetText} if ${mayEdge.bindings.join(' and ')})`;
}

/** checkRecursion(program): the `recursion` stage: every cycle of the rule graph reported. */
export function checkRecursion(program) {
  const ordered = program.modules
    .map((mod, idx) => ({ mod, idx }))
    .sort((a, b) => compareStrings(`module-${a.idx}.rego`, `module-${b.idx}.rego`))
    .map(({ mod }) => mod);
  const sets = ruleSetsInOrder(ordered, program.tree);
  const byNode = new Map(sets.map((s) => [s.node, s]));
  const edgesOf = new Map();
  for (const s of sets) {
    s.edges = [];
    edgesOf.set(s.node, s.edges);
  }
  for (const mod of ordered) {
    for (const rule of mod.rules) {
      const headPath = [rule.ref.head.name, ...groundPrefix(rule.ref)];
      const node = nodeAt(program.tree, [...mod.package.path.map((s) => s.value), ...headPath]);
      const set = node !== undefined ? byNode.get(node) : undefined;
      if (set === undefined) continue;
      collectEdges(rule, sets, set.edges, set.path);
    }
  }
  // A set's name in a message is its path, with an object rule's variable segment written
  // as OPA writes it: the set of `p[k] := v` is named `data.test.p[k]` (the first such
  // rule's spelling, as in L034's conflict names).
  const display = new Map(sets.map((s) => [s.node, dotted(s.path)]));
  for (const mod of ordered) {
    for (const rule of mod.rules) {
      const headPath = [rule.ref.head.name, ...groundPrefix(rule.ref)];
      const node = nodeAt(program.tree, [...mod.package.path.map((s) => s.value), ...headPath]);
      if (node === undefined || !display.has(node)) continue;
      const seg = rule.ref.path[groundPrefix(rule.ref).length];
      if (seg?.kind === 'Var' && !display.get(node).includes('[')) {
        display.set(node, `${display.get(node)}[${seg.name}]`);
      }
    }
  }
  const errors = [];
  for (const s of sets) {
    const found = findCycle(s.node, edgesOf);
    if (found === null) continue;
    const kind = found.edges.some((e) => e.may) ? 'may be recursive' : 'is recursive';
    const cycle = found.cycle.map((n) => display.get(n)).join(' -> ');
    errors.push({
      code: CODES.recursion,
      message: `rule ${display.get(s.node)} ${kind}: ${cycle}${explain(found, s.path, byNode)}`,
    });
  }
  if (errors.length > 0) throw new RegoError(errors);
}

defineStage('recursion', checkRecursion);
