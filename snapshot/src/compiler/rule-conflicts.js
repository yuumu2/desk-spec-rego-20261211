// L034-rule-conflicts: Rule conflicts at compile time (DESIGN.md "Compile stages"): the `conflicts`
// stage, OPA v1.23.0's checkRuleConflicts (v1/ast/compile.go) read closely. Per rule-tree node, in
// OPA's switch order: extent conflicts (a ground rule above other rules, or a non-ground rule above
// a function), mixed kinds / differing arities / a complete rule beside a partial one / a partial
// set beside a partial object, then several default rules. After the tree pass, a ground rule whose
// full path is another module's package path conflicts with that package. Every error is a
// rego_type_error; the stage throws them all in OPA's order (sorted by location, then message).
//
// The seed's modules stage already throws a first `conflicting rules ... found` for some mixed-kind
// nodes (modules/checks.js checkConflicts), but it misses arities, defaults and extents, and its
// name is wrong when an object rule comes first. The review below swallows a modules failure only
// when every error it holds is exactly that shape, so this stage can re-report the node's conflicts
// in OPA's words; any other modules error stands.

import { onStageError } from '../core/compile.js';
import { CODES, RegoError } from '../core/errors.js';
import { defineStage } from '../core/registry.js';
import { refPathText, textOf } from '../core/text.js';
import { compare, compareStrings, isNumber, keyOf } from '../core/value.js';
import { treeNodeAt } from './modules.js';
import { checkCalls, checkDeclarations } from './modules/calls.js';
import { checkRefs } from './modules/refs.js';
import { checkUnsafe } from './modules/safety.js';

// When the review below swallows the modules stage's seed conflict error, the check families
// the modules stage runs after it (modules/checks.js runChecks) have not run: the seed check
// stops the compile there, and it has false positives (two single-value kinds at one node, such
// as an object rule beside a ref rule, are no conflict in OPA). The review therefore runs those
// families itself, while variable names are still the source ones, and stashes the first
// failure here; the conflicts stage throws it when it finds no conflict of its own. The stash
// is keyed by the program object, so a later compile never sees it.
let deferred = null;

function rerunSkippedFamilies(program) {
  const ordered = program.modules
    .map((mod, idx) => ({ mod, idx }))
    .sort((a, b) => compareStrings(`module-${a.idx}.rego`, `module-${b.idx}.rego`))
    .map(({ mod }) => mod);
  const families = [
    (errors) => checkDeclarations(ordered, program.query, errors),
    (errors) => checkCalls(ordered, program.tree, program.query, errors, 'targets'),
    (errors) => checkUnsafe(ordered, program.tree, program.query, errors),
    (errors) => checkCalls(ordered, program.tree, program.query, errors, 'kinds'),
    (errors) => checkRefs(ordered, program.tree, program.query, errors),
  ];
  for (const run of families) {
    const errors = [];
    run(errors);
    if (errors.length > 0) return new RegoError(errors);
  }
  return null;
}

onStageError((stage, error, program) => {
  if (stage !== 'modules' || !(error instanceof RegoError)) return false;
  const seedConflict = ({ code, message }) =>
    code === CODES.type && /^conflicting rules .+ found$/.test(message);
  if (error.errors.every(seedConflict)) {
    try {
      deferred = { program, error: rerunSkippedFamilies(program) };
    } catch {
      return false;
    }
    return true;
  }
  // The modules stage also bundles checks OPA runs only after checkRuleConflicts (undefined
  // functions and builtin arity/type checks in checkCalls, safety, recursion). When this leaf's
  // own check finds a conflict, those errors must not stand in its way: OPA reports the conflict
  // first. Errors OPA reports before conflicts (shadow and declaration errors, undefined refs)
  // are never swallowed, and nothing is swallowed when there is no conflict to report.
  const afterConflicts = ({ code, message }) =>
    seedConflict({ code, message })
    || code === CODES.unsafeVar
    || code === CODES.recursion
    || (code === CODES.type
      && (/^undefined function /.test(message)
        || /: arity mismatch$/.test(message)
        || /: invalid argument\(s\)$/.test(message)
        || /^function .+ has arity \d+, got \d+ arguments?$/.test(message)));
  if (!error.errors.every(afterConflicts)) return false;
  try {
    return collectConflicts(program).length > 0;
  } catch {
    return false;
  }
});

const fileOf = (rule) => `module-${rule.module}.rego`;

// ---- terms as OPA values and refs ----

/** Whether a head term is ground in OPA's sense: every part of it a constant. */
function isGroundTerm(term) {
  switch (term.kind) {
    case 'Scalar':
      return true;
    case 'ArrayTerm':
    case 'SetTerm':
      return term.items.every(isGroundTerm);
    case 'ObjectTerm':
      return term.entries.every(([k, v]) => isGroundTerm(k) && isGroundTerm(v));
    case 'Ref':
      return isGroundTerm(term.head) && term.path.every(isGroundTerm);
    case 'Template':
      return term.parts.every((part) => typeof part === 'string');
    default:
      return false;
  }
}

/** A canonical key for a ground term, so two ground terms are equal iff their keys are. */
function groundKey(term) {
  switch (term.kind) {
    case 'Scalar':
      return keyOf(term.value);
    case 'ArrayTerm':
      return `[${term.items.map(groundKey).join(',')}]`;
    case 'SetTerm':
      return `{${term.items.map(groundKey).sort().join(',')}}`;
    case 'ObjectTerm':
      return `{${term.entries.map(([k, v]) => `${groundKey(k)}:${groundKey(v)}`).sort().join(',')}}`;
    case 'Ref':
      return `ref(${groundKey(term.head)},${term.path.map(groundKey).join(',')})`;
    default:
      return `text:${term.text}`;
  }
}

/** The sort rank of a term's value in OPA's TermValueCompare (v1/ast/compare.go valueSortOrder). */
function termRank(term) {
  switch (term.kind) {
    case 'Scalar':
      if (term.value === null) return 0;
      if (typeof term.value === 'boolean') return 1;
      if (isNumber(term.value)) return 2;
      return 3;
    case 'Template':
      return 4;
    case 'Var':
      return 5;
    case 'Ref':
      return 6;
    case 'ArrayTerm':
      return 7;
    case 'ObjectTerm':
      return 8;
    case 'SetTerm':
      return 9;
    case 'ArrayCompr':
      return 10;
    case 'ObjectCompr':
      return 11;
    case 'SetCompr':
      return 12;
    case 'Call':
      return 13;
    default:
      return 100;
  }
}

function compareTermLists(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const c = compareTerms(a[i], b[i]);
    if (c !== 0) return c;
  }
  return a.length - b.length;
}

/** OPA's RefCompare over two terms: type rank first, then the value within the type. */
function compareTerms(a, b) {
  const rank = termRank(a) - termRank(b);
  if (rank !== 0) return rank;
  switch (a.kind) {
    case 'Scalar':
      return compare(a.value, b.value);
    case 'Var':
      return compareStrings(a.name, b.name);
    case 'Ref': {
      const head = compareTerms(a.head, b.head);
      return head !== 0 ? head : compareTermLists(a.path, b.path);
    }
    case 'ArrayTerm':
      return compareTermLists(a.items, b.items);
    case 'SetTerm': {
      const sorted = (items) => [...items].sort(compareTerms);
      return compareTermLists(sorted(a.items), sorted(b.items));
    }
    case 'ObjectTerm': {
      const pairs = (entries) => [...entries].sort((x, y) => compareTerms(x[0], y[0]));
      const ea = pairs(a.entries);
      const eb = pairs(b.entries);
      const n = Math.min(ea.length, eb.length);
      for (let i = 0; i < n; i += 1) {
        const key = compareTerms(ea[i][0], eb[i][0]);
        if (key !== 0) return key;
        const value = compareTerms(ea[i][1], eb[i][1]);
        if (value !== 0) return value;
      }
      return ea.length - eb.length;
    }
    case 'Call': {
      const fn = compareTerms(a.fn, b.fn);
      return fn !== 0 ? fn : compareTermLists(a.args, b.args);
    }
    default:
      return compareStrings(a.text ?? '', b.text ?? '');
  }
}

/** The text of one term as OPA's Term String() writes it, for a ref segment in brackets. */
function termText(term) {
  switch (term.kind) {
    case 'Scalar':
      return textOf(term.value);
    case 'Var':
      return term.name;
    case 'Ref':
      return refText([term.head, ...term.path]);
    case 'Call':
      return `${termText(term.fn)}(${term.args.map(termText).join(', ')})`;
    case 'ArrayTerm':
      return `[${term.items.map(termText).join(', ')}]`;
    case 'SetTerm': {
      if (term.items.length === 0) return 'set()';
      const items = [...term.items].sort(compareTerms);
      return `{${items.map(termText).join(', ')}}`;
    }
    case 'ObjectTerm': {
      const entries = [...term.entries].sort((x, y) => compareTerms(x[0], y[0]));
      return `{${entries.map(([k, v]) => `${termText(k)}: ${termText(v)}`).join(', ')}}`;
    }
    default:
      return term.text;
  }
}

/** The text of a ref given as its term list (head first), as OPA's Ref String() writes it. */
function refText(terms) {
  let out = termText(terms[0]);
  for (const seg of terms.slice(1)) {
    if (seg.kind === 'Scalar') out += refPathText([seg.value]).slice(4);
    else out += `[${termText(seg)}]`;
  }
  return out;
}

/** The full ref of a rule as a term list: `data`, the package, the head name, the head's path. */
function fullRefTerms(pkgPath, rule) {
  return [
    { kind: 'Var', name: 'data' },
    ...pkgPath.map((value) => ({ kind: 'Scalar', value })),
    { kind: 'Scalar', value: rule.ref.head.name },
    ...rule.ref.path,
  ];
}

/** OPA's RuleKind of a house rule: single-value when the head has a value, multi-value for `contains`. */
function opaKind(rule) {
  if (rule.kind === 'set') return 'multi';
  if (rule.kind === 'ref' && rule.key !== null && rule.key !== undefined) return 'multi';
  return 'single';
}

const isFunctionRule = (rule) => rule.args !== null && rule.args !== undefined && rule.args.length > 0;

/** OPA's refsOverlap: no position where both refs hold different ground terms. */
function refsOverlap(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    if (isGroundTerm(a[i]) && isGroundTerm(b[i]) && groundKey(a[i]) !== groundKey(b[i])) return false;
  }
  return true;
}

/**
 * OPA's ruleRefSet AddPrefix over a descendant rule list, in visit order: a ref already prefixed
 * by a listed ref is dropped, and a new ref drops every listed ref it prefixes. The survivors are
 * returned sorted by RefCompare.
 */
function flatten(descendants) {
  const kept = [];
  for (const entry of descendants) {
    if (kept.some((k) => isPrefix(k.terms, entry.terms))) continue;
    for (let i = kept.length - 1; i >= 0; i -= 1) {
      if (isPrefix(entry.terms, kept[i].terms)) kept.splice(i, 1);
    }
    kept.push(entry);
  }
  return kept.sort((a, b) => compareTermLists(a.terms, b.terms));
}

function isPrefix(prefix, terms) {
  if (prefix.length > terms.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (isGroundTerm(prefix[i]) && isGroundTerm(terms[i])) {
      if (groundKey(prefix[i]) !== groundKey(terms[i])) return false;
    } else if (compareTerms(prefix[i], terms[i]) !== 0) return false;
  }
  return true;
}

// ---- the stage ----

function collectConflicts(program) {
  const { modules, tree } = program;
  if (!tree) return [];

  // Modules in file-name order, as the modules stage takes them: that order is OPA's rule order
  // at a node, so it decides the reported name, the defaults' locations and each node's first rule.
  const ordered = modules
    .map((mod, idx) => ({ mod, idx }))
    .sort((a, b) => compareStrings(`module-${a.idx}.rego`, `module-${b.idx}.rego`));

  const errors = [];
  const report = (file, row, message) => errors.push({ file, row, message });

  // Every rule, grouped at the tree node of its ground prefix (the house tree's own placement).
  const byNode = new Map();
  const allRules = [];
  for (const { mod } of ordered) {
    const pkgPath = mod.package.path.map((seg) => seg.value);
    for (const rule of mod.rules) {
      const entry = { rule, pkgPath, terms: fullRefTerms(pkgPath, rule) };
      // The first term is the `data` var itself, which OPA treats as ground.
      entry.ground = entry.terms.slice(1).every(isGroundTerm);
      allRules.push(entry);
      const prefix = [...pkgPath, rule.ref.head.name];
      for (const seg of rule.ref.path) {
        if (seg.kind !== 'Scalar') break;
        prefix.push(seg.value);
      }
      const node = treeNodeAt(tree, prefix);
      if (node === undefined) continue;
      entry.node = node;
      if (!byNode.has(node)) byNode.set(node, []);
      byNode.get(node).push(entry);
    }
  }

  const descendantsOf = (node) => {
    const out = [];
    const visit = (current) => {
      const children = [...current.children.values()].sort((a, b) => compare(a.key, b.key));
      for (const child of children) {
        out.push(...(byNode.get(child) ?? []));
        visit(child);
      }
    };
    visit(node);
    return out;
  };

  for (const [node, rules] of byNode) {
    const name = refText(rules[rules.length - 1].terms);
    const first = rules[0].rule;
    let conflicts = null;
    if (node.children.size > 0 && rules.some((entry) => entry.ground)) {
      conflicts = flatten(descendantsOf(node));
    } else if (node.children.size > 0) {
      const nonGround = rules.find((entry) => !entry.ground);
      if (nonGround !== undefined) {
        const fns = flatten(descendantsOf(node).filter((entry) => isFunctionRule(entry.rule)));
        if (fns.length > 0) conflicts = fns;
      }
    }

    if (conflicts !== null && conflicts.length > 0) {
      const lines = conflicts
        .map((entry) => `\n  rule ${refText(entry.terms)} at ${fileOf(entry.rule)}:${entry.rule.line}`)
        .join('');
      report(fileOf(first), first.line, `rule ${name} conflicts with:${lines}`);
      continue;
    }

    const kinds = new Set(rules.map((entry) => opaKind(entry.rule)));
    const arities = new Set(rules.map((entry) => entry.rule.args?.length ?? 0));
    let complete = 0;
    let partial = 0;
    let hasSet = false;
    let hasObject = false;
    for (const entry of rules) {
      if (opaKind(entry.rule) === 'single' && entry.ground) complete += 1;
      else partial += 1;
      if (opaKind(entry.rule) === 'multi') {
        if (entry.ground) hasSet = true;
        else hasObject = true;
      }
    }
    let mixedOverlap = false;
    if (kinds.size > 1) {
      for (let i = 0; i < rules.length && !mixedOverlap; i += 1) {
        for (let j = i + 1; j < rules.length; j += 1) {
          if (
            opaKind(rules[i].rule) !== opaKind(rules[j].rule)
            && refsOverlap(rules[i].terms, rules[j].terms)
          ) {
            mixedOverlap = true;
            break;
          }
        }
      }
    }
    if (mixedOverlap || arities.size > 1 || (complete >= 1 && partial >= 1) || (hasSet && hasObject)) {
      report(fileOf(first), first.line, `conflicting rules ${name} found`);
      continue;
    }

    const defaults = rules.filter((entry) => entry.rule.default);
    if (defaults.length > 1) {
      const locs = defaults.map((entry) => `${fileOf(entry.rule)}:${entry.rule.line}`).join(', ');
      // OPA locates this error at the first default's package; the house AST keeps no package
      // line, and a package statement opens its file, so the row is taken as 1 for sorting.
      report(fileOf(defaults[0].rule), 1, `multiple default rules ${name} found at ${locs}`);
    }
  }

  // The ModuleTree pass: a ground rule whose full path is another module's package path.
  const packages = new Map();
  for (const { mod, idx } of ordered) {
    const pkgPath = mod.package.path.map((seg) => seg.value);
    const key = pkgPath.map((v) => (isNumber(v) ? `n:${v.text}` : keyOf(v))).join('/');
    if (!packages.has(key)) packages.set(key, { pkgPath, mods: [] });
    packages.get(key).mods.push(idx);
  }
  const writtenKeyOf = (value) => (isNumber(value) ? `n:${value.text}` : keyOf(value));
  for (const entry of allRules) {
    const groundValues = [];
    let exempt = false;
    for (const term of entry.terms.slice(1)) {
      if (!isGroundTerm(term)) {
        exempt = true;
        break;
      }
      if (term.kind !== 'Scalar') {
        exempt = true;
        break;
      }
      groundValues.push(term.value);
    }
    if (exempt || groundValues.length !== entry.terms.length - 1) continue;
    const key = groundValues.map(writtenKeyOf).join('/');
    const target = packages.get(key);
    if (target === undefined) continue;
    for (const childIdx of target.mods) {
      if (childIdx === entry.rule.module) continue;
      const pkgText = `package ${refPathText(target.pkgPath).slice(5)}`;
      const headText = refText([
        { kind: 'Var', name: entry.rule.ref.head.name },
        ...entry.rule.ref.path,
      ]);
      report(
        fileOf(entry.rule),
        1,
        `${pkgText} conflicts with rule ${headText} defined at ${fileOf(entry.rule)}:${entry.rule.line}`,
      );
    }
  }

  errors.sort(
    (a, b) => compareStrings(a.file, b.file) || a.row - b.row || compareStrings(a.message, b.message),
  );
  return errors;
}

export function checkRuleConflicts(program) {
  const errors = collectConflicts(program);
  if (errors.length > 0) {
    throw new RegoError(errors.map(({ message }) => ({ code: CODES.type, message })));
  }
  if (deferred !== null && deferred.program === program && deferred.error !== null) {
    throw deferred.error;
  }
}

defineStage('conflicts', checkRuleConflicts);
