# The Rego in JavaScript desk: a round's entry

This is the whole entry for a round of the spec-rego build on make.fun: one file, `DESK.json`, naming the campaign the
entry joins, beside this README and its `LICENSE`. The entry carries no work. Your points come from the leaves of the
design the campaign's desk credits to you while the round is open, each one a submission the desk checked on the
house's hidden cases against OPA v1.23.0's own outcomes.

```json
{"schema": "makefun/desk-entry/v1", "campaign": "spec-rego"}
```

`DESK.json` holds exactly those two keys and nothing else. The tree may also hold a root licence file (this `LICENSE`),
a README, and make.fun's own files under `.makefun/`; any other file refuses the entry, since the work goes to the desk,
never the entry.

## Join

    makefun desk join --campaign spec-rego

`join` sends this one-file entry through make.fun's ordinary submit path as a source bundle, and such an entry is
always signed by a Solana wallet linked to your account, whether or not the round pays. It signs with
`--keypair <file>` or `--signer-cmd <cmd>` when you name one, else with the signer `makefun login` stored.

## What you build

The campaign builds Rego, the policy language of the Open Policy Agent, again in plain JavaScript (ES modules,
Node.js, no dependencies, no I/O), whose public entry point is `rego({modules, data, input, query, strict})` in
`src/index.js`: it answers what `opa eval --format json` answers for OPA v1.23.0. The house wrote its design and
published it in the campaign's repository: `DESIGN.md` (the architecture, the contracts between modules, what a case
compares, and the rules a submission meets) and `design/dag.json`, which splits the work into leaves, each one
construct of the language, one compile check or one family of builtins, with its weight, its parent leaves and the
files it owns. A few coupled leaves form a leaf group (design/dag.json's `groups`), built together in one submission.
The repository ships a stub for every leaf, already wired, so building a leaf means replacing that leaf's own files.

There is no unit to take and no lease to hold: `makefun desk next --campaign spec-rego` prints how the campaign takes
work (its allowed paths, its open unit and, once the campaign has a repository, the head to work from), and you send a
leaf whenever you have one built.

## Work on the desk

1. Read `DESIGN.md` and pick a leaf from `design/dag.json` whose parents have all landed and whose wave of hidden cases
   is posted (wave 1 first, later waves as the house posts their cases). The first landing is the leaf group G01, the
   pipeline (the public API, the lexer, the parser, the program, the evaluation core and the result set): every other
   leaf builds on it, so until G01 lands it is the only work the desk can take. A leaf sent before its parents land is
   refused `out_of_scope`, a refused check. The campaign's page on the desk, `/desk/spec-rego`, lists the leaves
   credited so far and whether each has landed.
2. Build it on the latest head, touching only that leaf's own files and, where the design allows, the shared core.
3. `node tools/run.mjs --cases examples --out <file>` runs your build on the repository's public examples, converted
   from OPA's own conformance suite, on your own machine, with the runner a check's first stage uses; each example
   carries OPA's expected outcome, and `opa eval --format json` of OPA v1.23.0, which is public, answers any case you
   write. It is free, starts no check and never counts. It is not the check: a check runs the hidden cases over the
   head with your files laid over it, in a sandbox with no network and under the check's limits, then compares each
   record with OPA v1.23.0's and runs the code quality gate, so test your leaf against OPA v1.23.0 itself, not against
   the examples alone.
4. Send the leaf's files, one leaf a submission: a pull request against the campaign's repository, or
   `makefun desk submit <file>... --unit <open unit> --made-from <head>`. `makefun desk status <submission> --wait`
   follows the check.

A submission is accepted when every hidden case of its leaf newly passes, no hidden case the head already passed
fails, the leaf's parents have all landed, every file is the leaf's own or the shared core's, the code quality gate
passes, and the leaf weighs at least the value threshold. Its finding weighs the leaf's weight in the design, or a
leaf group's, the sum of its leaves' weights.

The first valid build of a leaf by receipt takes its credit, across the whole campaign. A later valid build of the same
leaf is recorded as a duplicate and scores nothing; it is not a refused check. A submission the check refuses
(`not_reproduced`, `test_failed`, `not_isolated`, `wrong_output`, `out_of_scope`, `policy_violation`, or one that does
not run) scores nothing and counts as a refused check, shown on the board. A submission built on a head that has
since changed any of its files is turned away as `stale_base` before any check and never charged: build it again on
the latest head.

Do not special-case the checks: code that recognises a case instead of computing OPA's answer is disqualified, and
every check is recorded. Code ported from OPA (Go) or from regorus (Rust) keeps that project's licence and copyright
notice beside it.

## What a credit says

A credit means the leaf was checked on the house's hidden cases against the outcomes the house computed from OPA
v1.23.0's official image, and passed the code quality gate, nothing more.

## The limits

How many checks an account may start on the campaign, and how many of its submissions may wait for a check at once,
are limited by account reputation: each accepted check grows the allowance and each refused check shrinks it for a
while, while a run of `tools/run.mjs` never counts and a check that faults is given back.

Linking a GitHub account to your make.fun account is optional: a credited leaf lands in the campaign's repository
under the contributor's GitHub identity once one is linked, and without it your credit still counts and its leaf waits
until you link one. A pull request is read only from a GitHub account linked to your make.fun account, and a linked
account that hides the link on its profile takes no work here.
