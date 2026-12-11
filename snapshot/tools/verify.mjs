// The campaign's verify_cmd, stage two of a check (`node tools/verify.mjs`), run by the desk's trusted stage in the
// image's own /base: it never runs the submission. It reads $MAKEFUN_INPUT_DIR (the desk's /input):
//
//   job.json            the desk's job: `cases` {version, sha256} (the campaign's `cases: store`), `base.passing`
//                       {cases_version, ids} (verify_reads `passing`: the pass set the desk holds for the pinned head),
//                       `submission.files` [{path, sha256, bytes}] (verify_reads `files`), `result_path`
//   expect.json         the composed case set's expect at job.cases.version: {<case id>: {leaf, sha256}}, `leaf` null
//                       on a composition-pool case, `sha256` the digest of the case's expected record text
//                       (tools/canon.mjs, from OPA v1.23.0's own output)
//   export/<result>     what tools/run.mjs wrote in stage one (spec-rego/result/v1): of it this stage takes the record
//                       texts alone, and digests each itself; `cases_seen` and anything else it says is never believed
//   files/<path>        the submission's authentic bytes, each checked against job.submission's digest
//   head/<path>         the pinned staged head's tree (verify_reads `head`); with no staged head, the image's /base
//
// and this image's own design/dag.json (BASE, the directory above tools/), and MAKEFUN_MIN_WEIGHT (default '2'), the
// value threshold. THE VERDICT (DESIGN.md "What a pull request must meet"), each line tried in this order:
//
//   P     = { case : sha256(records[case]) == expect[case].sha256 }
//   B     = job.base.passing.ids                                   FAULT verify_fault: absent, or another cases_version
//   Delta = { leaf : cases(leaf) non-empty, all in P, not all in B }   (pool cases never in a leaf's cases)
//   some id of B not in P                                          REJECTED wrong_output (a regression)
//   Delta empty, a leaf partly newly passing                       REJECTED test_failed
//   Delta empty                                                    REJECTED not_reproduced
//   Delta neither one ungrouped leaf nor exactly one group         REJECTED not_isolated
//   weight(Delta) < MAKEFUN_MIN_WEIGHT                             REJECTED not_reproduced (below the value threshold)
//   a parent of Delta not fully in B                               REJECTED out_of_scope
//   a submitted path outside owns(Delta) and core_globs            REJECTED out_of_scope (`src/core/**`)
//   the static gate fails (gate/gate.mjs)                          REJECTED policy_violation
//   else ACCEPTED, dedup_key `leaf:<id>` | `group:<id>`, measured_class `w<weight>`
//
// A job, expect or design it cannot read is FAULT (verify_fault for the job and the design, expect_invalid for the
// expect); a submitted file whose bytes are not the job's is FAULT verify_fault. It prints exactly two machine lines,
// MANIFEST then VERDICT, and exits 0 ACCEPTED, 1 REJECTED, 3 FAULT; everything else (the gate's tools included) goes
// to stderr. The MANIFEST: {schema, passing (sorted P), cases_version, delta, weight, gate, audit}: the desk reads
// `passing` and `cases_version` off an ACCEPTED one as the pass set of the head that verdict settles.
//
// There is no perf lane in v1 (spec-jq's design/bench.json and docs/perf claims): a `docs/perf/` path is no leaf's own
// and is refused out_of_scope by the paths line like any other.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isGlob, pathMatches } from './gate/globs.mjs';

export const MANIFEST_SCHEMA = 'spec-rego/verify/v1';
export const RESULT_SCHEMA = 'spec-rego/result/v1';
export const DAG_SCHEMA = 'spec-rego/dag/v1';
export const DEFAULT_MIN_WEIGHT = '2';
/** The image's own /base: this repository, the directory above tools/. */
export const BASE = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const EXIT = { ACCEPTED: 0, REJECTED: 1, FAULT: 3 };
const SHA_RE = /^[0-9a-f]{64}$/;
const LEAF_RE = /^L[0-9]{3}-[a-z0-9-]+$/;
const GROUP_RE = /^G[0-9]{2}-[a-z0-9-]+$/;
const CASE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/;
const PATH_SEGMENT_RE = /^[A-Za-z0-9._@+=,-]+$/;
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStrings = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const posInt = (v) => Number.isSafeInteger(v) && v > 0;

export function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}

/** A JSON file's value and its bytes' sha256. Throws when it cannot be read or parsed. */
export function readJson(path) {
  const bytes = readFileSync(path);
  return { value: JSON.parse(bytes.toString('utf8')), sha256: sha256(bytes) };
}

/** Why leaf `l` is not a leaf of `dag` (its layers), or null; `seen` the ids before it. */
function leafIssue(l, dag, seen) {
  if (!isObject(l) || typeof l.id !== 'string' || !LEAF_RE.test(l.id) || seen.has(l.id)) return 'a leaf of the design has no id of its own';
  if (!posInt(l.weight) || !dag.layers.includes(l.layer)) return `leaf ${l.id} has no weight or no layer of the design`;
  if (!Array.isArray(l.owns) || l.owns.length === 0 || !l.owns.every(isGlob)) return `leaf ${l.id} owns no paths of the glob grammar`;
  if (!isStrings(l.parents) || !(l.group === null || (typeof l.group === 'string' && GROUP_RE.test(l.group)))) return `leaf ${l.id} has no parents list or a group off its shape`;
  return null;
}

/** Why `dag` is not a design/dag.json this verifier reads (DESIGN.md "Leaves"), or null when it is one. */
export function dagIssue(dag) {
  if (!isObject(dag) || dag.schema !== DAG_SCHEMA) return `the design is not ${DAG_SCHEMA}`;
  if (!isStrings(dag.layers) || dag.layers.length === 0 || new Set(dag.layers).size !== dag.layers.length) return 'the design names no layers, or one twice';
  if (!Array.isArray(dag.core_globs) || !dag.core_globs.every(isGlob)) return "the design's core_globs are off the glob grammar";
  if (!isObject(dag.classes) || !Object.values(dag.classes).every(posInt)) return "the design's classes are not weights";
  if (!Array.isArray(dag.leaves) || dag.leaves.length === 0 || !Array.isArray(dag.groups)) return 'the design holds no leaves or no groups';
  const leaves = new Map();
  for (const l of dag.leaves) {
    const issue = leafIssue(l, dag, leaves);
    if (issue !== null) return issue;
    leaves.set(l.id, l);
  }
  for (const l of leaves.values()) {
    if (l.parents.some((p) => !leaves.has(p) || p === l.id)) return `leaf ${l.id} names a parent the design does not hold`;
    if (l.group === null && dag.classes[`w${l.weight}`] !== l.weight) return `leaf ${l.id}'s class w${l.weight} is not among the design's classes`;
  }
  const groups = new Set();
  for (const g of dag.groups) {
    if (!isObject(g) || typeof g.id !== 'string' || !GROUP_RE.test(g.id) || groups.has(g.id)) return 'a group of the design has no id of its own';
    groups.add(g.id);
    const members = [...leaves.values()].filter((l) => l.group === g.id).map((l) => l.id).sort();
    if (!isStrings(g.leaves) || g.leaves.length === 0 || JSON.stringify([...g.leaves].sort()) !== JSON.stringify(members)) return `group ${g.id}'s leaves are not the leaves naming it`;
    const sum = members.reduce((s, id) => s + leaves.get(id).weight, 0);
    if (dag.classes[`w${sum}`] !== sum) return `group ${g.id}'s class w${sum} is not among the design's classes`;
  }
  for (const l of leaves.values()) if (l.group !== null && !groups.has(l.group)) return `leaf ${l.id} names a group the design does not hold`;
  return null;
}

/** Why `expect` is not a composed case set's expect over `dag`'s leaves, or null when it is one. */
export function expectIssue(expect, dag) {
  if (!isObject(expect)) return 'the expect is not an object';
  const ids = Object.keys(expect);
  if (ids.length === 0) return 'the expect holds no case';
  const leaves = new Set(dag.leaves.map((l) => l.id));
  for (const id of ids) {
    const e = expect[id];
    if (!CASE_RE.test(id) || !isObject(e) || typeof e.sha256 !== 'string' || !SHA_RE.test(e.sha256)) return `case ${JSON.stringify(id.slice(0, 80))} of the expect is off its shape`;
    if (!(e.leaf === null || (typeof e.leaf === 'string' && leaves.has(e.leaf)))) return `case ${id} names a leaf the design does not hold`;
  }
  return null;
}

/** The export's records ({case id: record text}) read as data, or null when it is no spec-rego/result/v1. */
export function recordsOf(value) {
  if (!isObject(value) || value.schema !== RESULT_SCHEMA || !isObject(value.records)) return null;
  return value.records;
}

/** P: the case ids of `expect` whose exported record text digests (sha256 of its UTF-8) to the expected one. */
export function passSet(records, expect) {
  const out = new Set();
  if (records === null) return out;
  for (const [id, e] of Object.entries(expect)) {
    const text = Object.hasOwn(records, id) ? records[id] : undefined;
    if (typeof text === 'string' && sha256(Buffer.from(text, 'utf8')) === e.sha256) out.add(id);
  }
  return out;
}

/** Each leaf's case ids in `expect` (pool cases, leaf null, are no leaf's). */
export function casesByLeaf(expect) {
  const out = new Map();
  for (const [id, e] of Object.entries(expect)) {
    if (e.leaf === null) continue;
    if (!out.has(e.leaf)) out.set(e.leaf, []);
    out.get(e.leaf).push(id);
  }
  return out;
}

/** The job's base pass set as a Set, or {issue} (FAULT verify_fault) when absent, off its shape or of another version. */
export function basePassingOf(job, casesVersion, expect) {
  const p = job?.base?.passing;
  if (p === undefined || p === null) return { issue: 'the desk holds no pass set for the pinned head (job.base.passing)' };
  if (!isObject(p) || !Number.isSafeInteger(p.cases_version) || !isStrings(p.ids)) return { issue: "the head's pass set is off its shape" };
  if (p.cases_version !== casesVersion) return { issue: `the head's pass set is of case-store version ${p.cases_version}, the check's of ${casesVersion}` };
  const stray = p.ids.find((id) => !Object.hasOwn(expect, id));
  if (stray !== undefined) return { issue: `the head's pass set names ${JSON.stringify(stray.slice(0, 80))}, no case of the expect` };
  return { ids: new Set(p.ids) };
}

/** The job's case-store version, or null when the job names none. */
export function casesVersionOf(job) {
  return posInt(job?.cases?.version) ? job.cases.version : null;
}

/** Whether `path` is a relative path of plain segments, as the desk takes a submitted path. */
export function isRelPath(path) {
  return typeof path === 'string' && path.length > 0 && path.length <= 255 && path.split('/').every((s) => PATH_SEGMENT_RE.test(s) && s !== '.' && s !== '..');
}

/**
 * The submission's paths from job.submission.files, each file under `filesDir` checked against its digest and size:
 * {paths} or {issue} (FAULT verify_fault).
 */
export function submittedOf(job, filesDir) {
  const files = job?.submission?.files;
  if (!Array.isArray(files) || files.length === 0) return { issue: "the job hands no submission's files (verify_reads: files)" };
  const paths = [];
  for (const f of files) {
    if (!isObject(f) || !isRelPath(f.path) || typeof f.sha256 !== 'string' || !SHA_RE.test(f.sha256) || !Number.isSafeInteger(f.bytes)) return { issue: 'a submitted file of the job is off its shape' };
    let bytes;
    try {
      bytes = lstatSync(join(filesDir, f.path)).isFile() ? readFileSync(join(filesDir, f.path)) : null;
    } catch {
      bytes = null;
    }
    if (bytes === null || bytes.length !== f.bytes || sha256(bytes) !== f.sha256) return { issue: `submitted file ${f.path} is not the bytes the job names` };
    paths.push(f.path);
  }
  if (new Set(paths).size !== paths.length) return { issue: 'the job names a submitted path twice' };
  return { paths: paths.sort() };
}

const listed = (ids, max = 6) => (ids.length <= max ? ids.join(', ') : `${ids.slice(0, max).join(', ')} and ${ids.length - max} more`);
const fullyIn = (ids, set) => ids.length > 0 && ids.every((id) => set.has(id));

/** The regression line's detail (B not a subset of P), or null when every case the head passes still passes. */
export function regressionDetail(expect, P, B) {
  const regressed = [...B].filter((id) => !P.has(id)).sort();
  if (regressed.length === 0) return null;
  const where = [...new Set(regressed.map((id) => expect[id].leaf ?? 'pool'))].sort();
  return `${regressed.length} case(s) the head passes fail on this submission (${listed(where)}): a regression`;
}

/** Delta: the leaves whose cases are non-empty, all in P and not all in B, sorted. */
export function deltaOf(cases, P, B) {
  return [...cases.entries()].filter(([, ids]) => fullyIn(ids, P) && !fullyIn(ids, B)).map(([leaf]) => leaf).sort();
}

/** The finding Delta makes: {dedup_key, weight} for one ungrouped leaf or exactly one whole group, else null. */
export function unitOf(dag, delta) {
  const leaves = new Map(dag.leaves.map((l) => [l.id, l]));
  if (delta.length === 1 && leaves.get(delta[0]).group === null) return { dedup_key: `leaf:${delta[0]}`, weight: leaves.get(delta[0]).weight };
  const group = dag.groups.find((g) => g.leaves.length === delta.length && g.leaves.every((id) => delta.includes(id)));
  if (group === undefined) return null;
  return { dedup_key: `group:${group.id}`, weight: delta.reduce((s, id) => s + leaves.get(id).weight, 0) };
}

/** The parents of Delta's leaves outside Delta whose cases the head does not pass whole, sorted. */
function parentsMissing(dag, delta, cases, B) {
  const leaves = new Map(dag.leaves.map((l) => [l.id, l]));
  const missing = new Set();
  for (const id of delta) {
    for (const p of leaves.get(id).parents) {
      if (!delta.includes(p) && !fullyIn(cases.get(p) ?? [], B)) missing.add(p);
    }
  }
  return [...missing].sort();
}

/**
 * The verdict's lines before the gate (the header's table down to the paths): a REJECTED {outcome, reason_class,
 * detail}, or {outcome: null, delta, weight, dedup_key, measured_class, owns} for a submission the gate decides.
 */
export function judge({ dag, expect, P, B, submitted, minWeight }) {
  const leaves = new Map(dag.leaves.map((l) => [l.id, l]));
  const cases = casesByLeaf(expect);
  const reject = (reason_class, detail, extra = {}) => ({ outcome: 'REJECTED', reason_class, detail, delta: null, weight: null, ...extra });
  const regression = regressionDetail(expect, P, B);
  if (regression !== null) return reject('wrong_output', regression);
  const delta = deltaOf(cases, P, B);
  if (delta.length === 0) {
    const partial = [...cases.entries()].filter(([, ids]) => ids.some((id) => P.has(id) && !B.has(id))).map(([leaf, ids]) => `${leaf} ${ids.filter((id) => P.has(id)).length}/${ids.length}`);
    if (partial.length > 0) return reject('test_failed', `no leaf newly passes whole; partly passing: ${listed(partial.sort())}`);
    return reject('not_reproduced', 'no leaf of the design newly passes: the submission adds nothing the head lacks');
  }
  const unit = unitOf(dag, delta);
  if (unit === null) return reject('not_isolated', `the newly passing leaves (${listed(delta)}) are neither one ungrouped leaf nor exactly one claim group`, { delta });
  const scoped = { delta, weight: unit.weight };
  if (unit.weight < minWeight) return reject('not_reproduced', `${unit.dedup_key} weighs ${unit.weight}, below the value threshold (${minWeight})`, scoped);
  const missing = parentsMissing(dag, delta, cases, B);
  if (missing.length > 0) return reject('out_of_scope', `${unit.dedup_key} needs parent leaves the head has not landed: ${listed(missing)}`, scoped);
  const owns = [...dag.core_globs, ...delta.flatMap((id) => leaves.get(id).owns)];
  const outside = submitted.filter((p) => !pathMatches(p, owns));
  if (outside.length > 0) return reject('out_of_scope', `submitted path(s) outside ${unit.dedup_key}'s owns and core_globs: ${listed(outside)}`, scoped);
  return { outcome: null, delta, weight: unit.weight, dedup_key: unit.dedup_key, measured_class: `w${unit.weight}`, owns };
}

/** Runs the static gate over the submission: {g} or {issue} when it could not run (FAULT verify_fault). */
async function gateOf({ input, base, output, gate, submitted, dag, audit }) {
  const headDir = existsSync(join(input, 'head')) ? join(input, 'head') : base;
  audit.head = headDir === base ? 'image' : 'staged';
  const runGate = gate ?? (await import('./gate/gate.mjs')).runGate;
  try {
    return { g: await runGate({ headDir, filesDir: join(input, 'files'), submitted, dag, scratch: scratchDir(output, 'gate') }) };
  } catch (e) {
    process.stderr.write(`verify: the gate: ${e instanceof Error ? e.stack : String(e)}\n`);
    return { issue: `the static gate could not run: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** The scratch under $MAKEFUN_OUTPUT_DIR (the desk's /output), or a temp dir on a local run. */
export function scratchDir(output, name) {
  if (output === undefined) return mkdtempSync(join(tmpdir(), `spec-rego-${name}-`));
  const dir = join(output, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Reads the design: {dag} or {issue}. */
export function readDag(base) {
  try {
    const dag = readJson(join(base, 'design', 'dag.json')).value;
    const issue = dagIssue(dag);
    return issue === null ? { dag } : { issue };
  } catch (e) {
    return { issue: `the design (design/dag.json) cannot be read: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Reads the expect: {expect} or {issue} (FAULT expect_invalid); its digest goes to `audit`. */
export function readExpect(input, dag, audit) {
  let expect;
  try {
    const read = readJson(join(input, 'expect.json'));
    expect = read.value;
    audit.expect_sha256 = read.sha256;
  } catch (e) {
    return { issue: `the expect cannot be read: ${e instanceof Error ? e.message : String(e)}` };
  }
  const issue = expectIssue(expect, dag);
  return issue === null ? { expect } : { issue };
}

/** The export's records, or null when it cannot be read or is no result (it then passes nothing); notes go to `audit`. */
export function readRecords(input, job, audit, name) {
  let records = null;
  try {
    const read = readJson(join(input, 'export', String(job?.result_path ?? 'result.json')));
    audit.result_sha256 = read.sha256;
    records = recordsOf(read.value);
    if (records !== null) {
      audit.result_records = Object.keys(records).length;
      audit.cases_seen_claimed = Number.isSafeInteger(read.value.cases_seen) ? read.value.cases_seen : null;
    }
  } catch (e) {
    process.stderr.write(`${name}: the export: ${e instanceof Error ? e.message : String(e)}\n`);
  }
  if (records === null) audit.result_unreadable = true;
  return records;
}

/**
 * The verdict of one check (the header), as data: {manifest, verdict}. `input`, `base`, `output` the three directories,
 * `env` the house constants, `gate` the static gate (gate/gate.mjs runGate, loaded when first needed).
 */
export async function runVerify({ input, base = BASE, output, env = process.env, gate }) {
  const manifest = { schema: MANIFEST_SCHEMA, passing: null, cases_version: null, delta: null, weight: null, gate: null, audit: {} };
  const audit = manifest.audit;
  const done = (outcome, reason_class, detail, extra = {}) => ({ manifest, verdict: { outcome, reason_class, detail, ...extra } });
  let job;
  try {
    job = readJson(join(input, 'job.json')).value;
  } catch (e) {
    return done('FAULT', 'verify_fault', `the job cannot be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  const d = readDag(base);
  if (d.issue) return done('FAULT', 'verify_fault', d.issue);
  const dag = d.dag;
  const x = readExpect(input, dag, audit);
  if (x.issue) return done('FAULT', 'expect_invalid', x.issue);
  const expect = x.expect;
  audit.cases = Object.keys(expect).length;
  const minText = env.MAKEFUN_MIN_WEIGHT ?? DEFAULT_MIN_WEIGHT;
  if (!/^[1-9][0-9]{0,5}$/.test(minText)) return done('FAULT', 'verify_fault', `MAKEFUN_MIN_WEIGHT is no positive integer (${JSON.stringify(String(minText).slice(0, 20))})`);
  const minWeight = Number(minText);
  audit.min_weight = minWeight;

  // The export is the submission's product: only its record texts are read, and what cannot be read passes nothing.
  const P = passSet(readRecords(input, job, audit, 'verify'), expect);
  manifest.passing = [...P].sort();
  audit.passing = P.size;

  const version = casesVersionOf(job);
  if (version === null) return done('FAULT', 'verify_fault', 'the job names no case-store version (job.cases.version: the campaign reads `cases: store`)');
  manifest.cases_version = version;
  const b = basePassingOf(job, version, expect);
  if (b.issue) return done('FAULT', 'verify_fault', b.issue);
  audit.base_passing = b.ids.size;
  const s = submittedOf(job, join(input, 'files'));
  if (s.issue) return done('FAULT', 'verify_fault', s.issue);
  audit.submitted_files = s.paths.length;

  const j = judge({ dag, expect, P, B: b.ids, submitted: s.paths, minWeight });
  manifest.delta = j.delta;
  manifest.weight = j.weight;
  if (j.outcome !== null) return done(j.outcome, j.reason_class, j.detail);

  const gr = await gateOf({ input, base, output, gate, submitted: s.paths, dag, audit });
  if (gr.issue) return done('FAULT', 'verify_fault', gr.issue);
  const g = gr.g;
  manifest.gate = g;
  if (!g.ok) return done('REJECTED', 'policy_violation', `the static gate refuses ${j.dedup_key}: ${listed(g.failures, 5)}`);
  return done('ACCEPTED', null, `${j.dedup_key} newly passes whole (${j.measured_class}), its parents landed, the gate clean`, { dedup_key: j.dedup_key, measured_class: j.measured_class });
}

/**
 * Runs `body` with the process's stdout sent to stderr (a tool's stray line would break the strict machine lines),
 * then prints MANIFEST and VERDICT on the real stdout and sets the exit code.
 */
export async function asVerifier(name, body) {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk, ...rest) => process.stderr.write(chunk, ...rest);
  let out;
  try {
    out = await body();
  } catch (e) {
    // A verifier that exits without its lines is the desk's FAULT checker_fault: free, and visible to the house.
    process.stderr.write(`${name}: ${e instanceof Error ? e.stack : String(e)}\n`);
    process.exitCode = 3;
    return;
  }
  write(`MANIFEST ${JSON.stringify(out.manifest)}\nVERDICT ${JSON.stringify(out.verdict)}\n`);
  process.exitCode = EXIT[out.verdict.outcome];
}

/** The check's scratch: $MAKEFUN_OUTPUT_DIR, else /output when there is one, else none (a temp dir per use). */
export function outputDir() {
  return process.env.MAKEFUN_OUTPUT_DIR ?? (existsSync('/output') ? '/output' : undefined);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await asVerifier('verify', () => runVerify({ input: process.env.MAKEFUN_INPUT_DIR ?? '/input', output: outputDir() }));
}
