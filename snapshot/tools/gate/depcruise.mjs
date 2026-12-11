// The gate's module-graph check: dependency-cruiser (18.9.0, from the image's /base/tools/gate/node_modules) over the
// merged tree's src/, which it parses and never runs, under rules this file generates from design/dag.json:
//
//   layer-<name>          a module of layer i imports no module of a later layer: dag.json's `layers` order is the
//                         allowed import direction, so a later layer may import an earlier one and never the reverse.
//                         A module's layer is its leaf's (`owns`); a module of `core_globs` is the first layer's; a
//                         module of neither is in no layer and bound by no layer rule. In spec-rego's design every
//                         module of src/ has a layer: src/index.js and src/modules.js (the seed's wiring, importing
//                         every leaf) are L001-api's, of the last layer, api, which no other layer may import
//   no-circular           no import cycle
//   no-orphans            no module that imports nothing and nothing imports
//   not-reachable         every module of src/ is reachable from src/index.js (the public API's module)
//   inside-src            src/ imports only modules inside src/: no node builtin, no package, nothing above src/
//   not-resolvable        every import names a file that is there
//
// Every rule is an error; any violation fails the gate. Option names checked against dependency-cruiser 18.9.0's
// types (types/options.d.mts, types/restrictions.d.mts, types/rule-set.d.mts).

import { cruise } from 'dependency-cruiser';
import { globSource } from './globs.mjs';

export const ENTRY = 'src/index.js';

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/** The rule set of `dag` (dag.json, read and checked by the caller): the header's rules. */
export function ruleSetOf(dag) {
  const layerGlobs = dag.layers.map(() => []);
  layerGlobs[0].push(...dag.core_globs);
  for (const leaf of dag.leaves) layerGlobs[dag.layers.indexOf(leaf.layer)].push(...leaf.owns);
  const sources = layerGlobs.map((globs) => globs.map(globSource));
  const forbidden = [];
  dag.layers.forEach((name, i) => {
    const later = sources.slice(i + 1).flat();
    if (sources[i].length === 0 || later.length === 0) return;
    forbidden.push({
      name: `layer-${name}`,
      severity: 'error',
      comment: `layer ${name} imports no later layer (${dag.layers.slice(i + 1).join(', ')})`,
      from: { path: sources[i] },
      to: { path: later },
    });
  });
  const entry = `^${escapeRe(ENTRY)}$`;
  forbidden.push(
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
    { name: 'no-orphans', severity: 'error', from: { orphan: true }, to: {} },
    { name: 'not-reachable', severity: 'error', from: { path: entry }, to: { path: '^src/', pathNot: entry, reachable: false } },
    { name: 'inside-src', severity: 'error', from: { path: '^src/' }, to: { pathNot: '^src/' } },
    { name: 'not-resolvable', severity: 'error', from: {}, to: { couldNotResolve: true } },
  );
  return { forbidden };
}

/**
 * dependency-cruiser over `treeDir`/src under `dag`'s rules: {modules, violations: [{rule, from, to}]}. Throws when the
 * cruise itself fails (a tool fault, not the submission's).
 */
export async function cruiseTree(treeDir, dag) {
  const result = await cruise(['src'], {
    baseDir: treeDir,
    validate: true,
    ruleSet: ruleSetOf(dag),
    moduleSystems: ['es6'],
    doNotFollow: { path: 'node_modules' },
    tsPreCompilationDeps: false,
    preserveSymlinks: false,
    cache: false,
    outputType: 'json',
  });
  const out = typeof result.output === 'string' ? JSON.parse(result.output) : result.output;
  const violations = (out.summary?.violations ?? []).map((v) => ({ rule: v.rule.name, from: v.from, to: v.to }));
  violations.sort((a, b) => (a.rule + a.from + a.to < b.rule + b.from + b.to ? -1 : a.rule + a.from + a.to > b.rule + b.from + b.to ? 1 : 0));
  return { modules: out.modules?.length ?? 0, violations };
}
