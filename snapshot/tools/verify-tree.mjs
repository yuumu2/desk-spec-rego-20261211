// The whole-tree check's verify_cmd (`node tools/verify-tree.mjs`), stage two over a head of the campaign's branch, run
// by the desk's trusted stage in the image's own /base. Stage one ran tools/run.mjs on the head with the case inputs;
// this stage reads $MAKEFUN_INPUT_DIR (the desk's /input):
//
//   job.json          {mode: 'tree', units: [{id, key, expect}], cases: {version, sha256}, base?: {passing?}, result_path}:
//                     every landed finding's unit, and `base.passing` the previous settled head's pass set (absent on
//                     the genesis head: the desk holds none yet)
//   expect.json       the composed case set's expect at job.cases.version (`cases: store`)
//   export/<result>   what tools/run.mjs wrote (spec-rego/result/v1): its record texts alone, each digested here
//
// and this image's own design/dag.json. It computes P for the head as tools/verify.mjs does, and decides:
//
//   job.base.passing absent (the genesis head)                     ACCEPTED, reporting P
//   every id of job.base.passing in P                              ACCEPTED
//   some are not (a regression)                                    REJECTED wrong_output, the MANIFEST's
//                                                                  `rejected_units` naming each unit of the job whose
//                                                                  finding is a regressed case's leaf (`leaf:<id>`) or
//                                                                  that leaf's claim group (`group:<id>`); none named
//                                                                  when only pool cases regressed (the desk then names
//                                                                  every unit landed since the last good head)
//   a job, design or pass set it cannot read                       FAULT verify_fault
//   an expect it cannot read                                       FAULT expect_invalid
//
// A finding unit's key is `F-` and the first 32 hex of the sha256 of its dedup_key's UTF-8 (findingKeyOf below), the
// rule the desk keys a finding by. The pass set of the previous head may be of an earlier case-store version than this
// check's: the store only adds, so its ids are still cases of this expect (one that is not is a FAULT), and this run is
// how the desk re-reads a head's pass set after a new version is posted. The MANIFEST names `passing` (sorted P) and
// `cases_version` on every outcome that reached them: the desk reads them off a good run as the pass set of the head
// that run settled.

import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { asVerifier, BASE, casesVersionOf, passSet, readDag, readExpect, readJson, readRecords, sha256 } from './verify.mjs';

export const TREE_MANIFEST_SCHEMA = 'spec-rego/verify-tree/v1';
export const FINDING_KEY_PREFIX = 'F-';

/** A finding unit's key for a dedup key: `F-` and the first 32 hex of the sha256 of its UTF-8, as the desk keys one. */
export function findingKeyOf(dedupKey) {
  return `${FINDING_KEY_PREFIX}${sha256(Buffer.from(dedupKey, 'utf8')).slice(0, 32)}`;
}

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The finding keys a regression of `leafIds` names: each leaf's own, and its claim group's. */
export function regressedKeys(leafIds, dag) {
  const keys = new Set();
  for (const id of leafIds) {
    keys.add(findingKeyOf(`leaf:${id}`));
    const group = dag.leaves.find((l) => l.id === id)?.group ?? null;
    if (group !== null) keys.add(findingKeyOf(`group:${group}`));
  }
  return keys;
}

/** The tree verdict as data: {manifest, verdict}. */
export async function runVerifyTree({ input, base = BASE }) {
  const manifest = { schema: TREE_MANIFEST_SCHEMA, passing: null, cases_version: null, units: null, base_passing: null, regressed: null, audit: {} };
  const done = (outcome, reason_class, detail) => ({ manifest, verdict: { outcome, reason_class, detail } });
  let job;
  try {
    job = readJson(join(input, 'job.json')).value;
  } catch (e) {
    return done('FAULT', 'verify_fault', `the job cannot be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isObject(job) || job.mode !== 'tree' || !Array.isArray(job.units)) return done('FAULT', 'verify_fault', "the job is not a whole-tree check's");
  if (!job.units.every((u) => isObject(u) && typeof u.id === 'string' && typeof u.key === 'string')) return done('FAULT', 'verify_fault', 'a unit of the job is not {id, key, expect}');
  manifest.units = job.units.length;
  const d = readDag(base);
  if (d.issue) return done('FAULT', 'verify_fault', d.issue);
  const x = readExpect(input, d.dag, manifest.audit);
  if (x.issue) return done('FAULT', 'expect_invalid', x.issue);
  const expect = x.expect;
  const version = casesVersionOf(job);
  if (version === null) return done('FAULT', 'verify_fault', 'the job names no case-store version (job.cases.version: the campaign reads `cases: store`)');

  const P = passSet(readRecords(input, job, manifest.audit, 'verify-tree'), expect);
  manifest.passing = [...P].sort();
  manifest.cases_version = version;

  const p = job.base?.passing;
  if (p === undefined || p === null) return done('ACCEPTED', null, `the genesis head: ${P.size} of ${Object.keys(expect).length} case(s) pass, its pass set reported`);
  if (!isObject(p) || !Number.isSafeInteger(p.cases_version) || !Array.isArray(p.ids) || !p.ids.every((id) => typeof id === 'string')) return done('FAULT', 'verify_fault', "the previous head's pass set is off its shape");
  if (p.cases_version > version) return done('FAULT', 'verify_fault', `the previous head's pass set is of case-store version ${p.cases_version}, past this check's ${version}`);
  const stray = p.ids.find((id) => !Object.hasOwn(expect, id));
  if (stray !== undefined) return done('FAULT', 'verify_fault', `the previous head's pass set names ${JSON.stringify(stray.slice(0, 80))}, no case of the expect`);
  manifest.base_passing = p.ids.length;
  const regressed = p.ids.filter((id) => !P.has(id)).sort();
  manifest.regressed = regressed.length;
  if (regressed.length === 0) return done('ACCEPTED', null, `every one of the ${p.ids.length} case(s) the previous head passed still passes (${P.size} in all)`);
  const leaves = [...new Set(regressed.map((id) => expect[id].leaf).filter((l) => l !== null))].sort();
  const keys = regressedKeys(leaves, d.dag);
  const named = job.units.filter((u) => keys.has(u.key)).map((u) => u.id);
  if (named.length > 0) manifest.rejected_units = [...new Set(named)];
  manifest.regressed_leaves = leaves;
  const pool = regressed.filter((id) => expect[id].leaf === null).length;
  return done('REJECTED', 'wrong_output', `${regressed.length} case(s) the previous head passed fail on this head (leaves: ${leaves.length === 0 ? 'none' : leaves.join(', ')}; pool cases: ${pool})`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await asVerifier('verify-tree', () => runVerifyTree({ input: process.env.MAKEFUN_INPUT_DIR ?? '/input' }));
}
