// Scores a tools/run.mjs result file against the public examples' expects.
//
//   node score.mjs <snapshot-dir> <result.json>
//
// Pass rule (the same the local lanes used): a result case passes when the
// multiset of its rows' bindings equals the case's expect.result (deep-sorted
// first when expect.sort_bindings is set); an error case passes when the
// record's error code equals expect.error.code and, when expect.error.contains
// is present, the record's message contains it. Any other record kind
// (internal / timeout / oversized / missing) fails.
// Prints totals and the failing case ids. Exits 0 when scoring completed —
// failing cases are expected while leaves are unlanded — and 1 only when the
// inputs themselves cannot be read.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [snap, resultPath] = process.argv.slice(2);
if (!snap || !resultPath) {
  console.error('usage: node score.mjs <snapshot-dir> <result.json>');
  process.exit(1);
}

function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function sortDeep(v) {
  if (Array.isArray(v)) return v.map(sortDeep).sort((a, b) => (canon(a) < canon(b) ? -1 : 1));
  if (v !== null && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) o[k] = sortDeep(v[k]);
    return o;
  }
  return v;
}

const cases = new Map();
for (const f of readdirSync(join(snap, 'examples')).filter((x) => x.endsWith('.json')).sort()) {
  for (const c of JSON.parse(readFileSync(join(snap, 'examples', f), 'utf8'))) {
    cases.set(c.id, c);
  }
}

const result = JSON.parse(readFileSync(resultPath, 'utf8'));
const records = result.records ?? {};

let pass = 0;
const failing = [];
for (const [id, c] of cases) {
  const text = records[id];
  let ok = false;
  if (typeof text === 'string') {
    let rec = null;
    try { rec = JSON.parse(text); } catch { rec = null; }
    if (rec && typeof rec === 'object') {
      if ('e' in rec && c.expect?.error) {
        ok = rec.e.code === c.expect.error.code
          && (!c.expect.error.contains || String(rec.e.message ?? '').includes(c.expect.error.contains));
      } else if ('r' in rec && c.expect?.result) {
        try {
          const rows = JSON.parse(rec.r);
          const got = rows.map((r) => (c.expect.sort_bindings ? sortDeep(r.bindings ?? {}) : (r.bindings ?? {})));
          const want = c.expect.result.map((b) => (c.expect.sort_bindings ? sortDeep(b) : b));
          ok = canon(got.map(canon).sort()) === canon(want.map(canon).sort());
        } catch { ok = false; }
      }
    }
  }
  if (ok) pass += 1; else failing.push(id);
}

console.log(`cases_seen (runner): ${result.cases_seen}`);
console.log(`cases scored: ${cases.size}`);
console.log(`PASS: ${pass}`);
console.log(`FAIL: ${failing.length}`);
console.log('failing case ids:');
for (const id of failing) console.log(id);
