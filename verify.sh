#!/usr/bin/env bash
# Full public-suite verification sweep for the spec-rego campaign.
#
# Runs the campaign runner (snapshot/tools/run.mjs) over every public
# example under snapshot/examples/ (2,172 cases) and scores the records
# against the cases' expects with score.mjs. Fails the job only when the
# runner itself errors or writes nothing; failing cases are reported in
# the log (expected while leaves are unlanded) and do not fail the job.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SNAP="$ROOT/snapshot"
OUT="$ROOT/result.json"
rm -f "$OUT"

START=$(date +%s)
( cd "$SNAP" && node tools/run.mjs --cases examples --out "$OUT" --total-ms 1500000 )
RC=$?
if [ "$RC" -ne 0 ]; then
  echo "runner failed with exit code $RC"
  exit 1
fi
if [ ! -s "$OUT" ]; then
  echo "runner wrote no result file"
  exit 1
fi

node "$ROOT/score.mjs" "$SNAP" "$OUT"
SC=$?
END=$(date +%s)
echo "sweep wall time: $((END - START))s"
exit "$SC"
