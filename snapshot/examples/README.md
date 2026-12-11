# Examples: OPA v1.23.0's own conformance suite, by leaf

Public examples, **not scored**. Each file `<leaf id>.json` is a JSON array of cases converted from OPA's conformance
suite, the YAML files under `v1/test/cases/testdata/v1/` at tag `v1.23.0` (github.com/open-policy-agent/opa). OPA's
licence and notice for them are in [../NOTICE.md](../NOTICE.md).

Each case is in the shape `rego()` takes, plus OPA's expected outcome and where it came from:

```json
{
  "id": "L015-compare.ex40",
  "leaf": "L015-compare",
  "needs": [
    "L001-api",
    "L002-lexer",
    "L003-parser",
    "L004-modules",
    "L005-eval",
    "L006-result",
    "L007-complete",
    "L013-unify",
    "L015-compare"
  ],
  "note": "helloworld/test_case",
  "modules": [
    "package test\n\np := 7 if {\n\tdata.foo == q\n}\n\nq := input.baz\n"
  ],
  "query": "data.test.p = x",
  "data": "{\"foo\":\"bar\"}",
  "input": "{\"baz\":\"bar\"}",
  "strict": false,
  "expect": {
    "result": [
      {
        "x": 7
      }
    ]
  },
  "source": "v1/test/cases/testdata/v1/helloworld/test-helloworld-1.yaml:3"
}
```

- **`modules`, `data`, `input`, `query` and `strict`** are `rego()`'s fields ([DESIGN.md](../DESIGN.md) "The public
  API"), so `rego(example)` runs one. `data` and `input` are JSON texts, absent where OPA's case gives none; `strict`
  is OPA's `strict_error`, the `--strict-builtin-errors` switch.
- **`needs`** lists every leaf of `design/dag.json` the case uses, in the dag's order: G01's six, then each
  construct and builtin its modules and query use. A case passes only once all of them have landed.
  - **`leaf`** is the last of them: the file it sits in.
  - The 379 cases whose `needs` are all wave-1 leaves are what the first landings can run.
  - `needs` is read from the case's text, construct by construct, against DESIGN.md's leaf tables. It is a close
    reading, not a proof: a case may lean on a compile stage (safety reordering, say) its text does not show.
- **`note`** is OPA's name for the case, **`source`** the file and line it starts at.
- **`expect`** is OPA's own expectation, as its harness checks it (`testRun` in `v1/topdown/exported_test.go`). It
  is not the canonical text a hidden case compares ([DESIGN.md](../DESIGN.md) "What a case compares"):
  - `{"result": [...]}`: the rows, each the bindings of the query's variables. Compare them with the `bindings` of
    each row `rego()` returns (`{}` for a row without), as a set: the rows' order does not matter, and values
    compare as JSON values, numbers by value. `[]` is an undefined query. With `"sort_bindings": true`, each
    binding's array is compared sorted.
  - `{"error": {"code": ..., "contains": ...}}`: `rego()` throws a `RegoError` with that `code`, whose message
    contains `contains` (OPA's harness checks the message by `strings.Contains`). A case gives one or both.
  - OPA's harness drops generated variables (`__localq…`) from a few cases' rows; `rego()` never shows them.
- **Numbers** are written exactly, as OPA reads its case files: an integer with every digit, a float as Go writes
  its float64. `JSON.parse` rounds integers past 2^53; `src/core/json.js`'s `parseJSON` keeps them.
- **The ids** are `<leaf>.ex<n>`. No hidden case's id has that form.

## Counts

<!-- counts:begin -->
- **The suite:** 148 suites, 2,538 cases.
- **Converted:** 2,172 cases, on 78 leaves.
- **Left out:** 366 cases: 22 suites whole (326 cases), and 40 cases of other suites.
- **Wave 1:** 379 cases need only wave-1 leaves.
<!-- counts:end -->

## Cases by leaf

<!-- leaves:begin -->
| Leaf | Wave | Cases |
|---|---|---|
| L013-unify | 1 | 127 |
| L014-collections | 1 | 159 |
| L015-compare | 1 | 93 |
| L016-imports | 2 | 30 |
| L017-else | 2 | 34 |
| L018-ref-heads | 2 | 32 |
| L019-virtual-docs | 2 | 41 |
| L020-base-virtual | 2 | 2 |
| L021-not | 2 | 14 |
| L022-some | 2 | 3 |
| L023-in | 2 | 39 |
| L024-some-in | 2 | 21 |
| L025-every | 2 | 22 |
| L026-array-compr | 2 | 28 |
| L027-set-compr | 2 | 10 |
| L028-object-compr | 2 | 9 |
| L029-with-docs | 2 | 53 |
| L030-with-functions | 2 | 13 |
| L036-interpolation | 2 | 54 |
| L037-logic-ops | 2 | 144 |
| L038-arith | 2 | 43 |
| L039-rounding | 3 | 15 |
| L040-numbers-range | 3 | 21 |
| L041-to-number | 3 | 33 |
| L042-bits | 3 | 19 |
| L043-count | 3 | 34 |
| L044-sum-product | 3 | 7 |
| L045-min-max | 3 | 19 |
| L046-sort | 3 | 9 |
| L047-array-concat-slice | 3 | 12 |
| L048-array-reverse-flatten | 3 | 9 |
| L049-sets | 3 | 12 |
| L050-object-get-keys | 3 | 24 |
| L051-object-remove-filter | 3 | 41 |
| L052-object-union | 3 | 23 |
| L053-object-subset | 3 | 16 |
| L054-types | 3 | 28 |
| L055-concat-split | 3 | 32 |
| L056-affixes | 3 | 79 |
| L057-trim | 3 | 40 |
| L058-case-reverse | 3 | 8 |
| L059-search | 3 | 30 |
| L060-replace-substring | 3 | 50 |
| L061-sprintf | 3 | 27 |
| L062-json-filter | 3 | 12 |
| L063-json-remove | 3 | 24 |
| L064-json-patch | 3 | 16 |
| L065-json-marshal | 3 | 2 |
| L066-json-marshal-options | 3 | 9 |
| L067-json-unmarshal | 3 | 12 |
| L068-walk | 3 | 14 |
| L069-graph | 3 | 12 |
| L070-base64-hex | 4 | 19 |
| L071-urlquery | 4 | 11 |
| L072-uri | 4 | 25 |
| L073-re2 | 4 | 9 |
| L074-regex-find | 4 | 18 |
| L075-regex-split | 4 | 7 |
| L076-regex-replace | 4 | 11 |
| L077-regex-template | 4 | 2 |
| L078-regex-globs | 4 | 6 |
| L079-glob | 4 | 46 |
| L080-units | 4 | 155 |
| L081-semver | 4 | 24 |
| L082-cidr | 4 | 52 |
| L083-cidr-matches | 4 | 11 |
| L084-cidr-expand | 4 | 4 |
| L085-cidr-merge | 4 | 25 |
| L086-hashes | 4 | 3 |
| L087-hmac | 4 | 13 |
| L088-jwt-decode | 4 | 12 |
| L089-jwt-hs | 4 | 9 |
| L090-time-rfc3339 | 4 | 3 |
| L091-time-layout | 4 | 6 |
| L092-time-parts | 4 | 20 |
| L093-time-arith | 4 | 12 |
| L094-duration | 4 | 4 |
| L096-metadata | 4 | 5 |
<!-- leaves:end -->

A leaf with no row has no case here: OPA's suite tests it only together with a later leaf, or not at all.

## What was left out

A case is left out when it calls a builtin DESIGN.md "Out of scope" names, hands `time.*` a time zone other than
UTC (no wave's hidden cases do), or gives its input as a Rego term with a set (`input_term`), which no JSON text
writes. A suite all of whose cases are left out is left out whole.

<!-- left-out-suites:begin -->
| Suite | Cases | Why |
|---|---|---|
| cryptoparsersaprivatekeys | 3 | calls `crypto.parse_private_keys`, scoped out |
| cryptox509parseandverifycertificates | 2 | calls `crypto.x509.parse_and_verify_certificates`, scoped out |
| cryptox509parsecertificaterequest | 5 | calls `crypto.x509.parse_certificate_request`, scoped out |
| cryptox509parsecertificates | 10 | calls `crypto.x509.parse_certificates`, scoped out |
| cryptox509parsekeypair | 2 | calls `crypto.x509.parse_keypair`, scoped out |
| cryptox509parsersaprivatekey | 2 | calls `crypto.x509.parse_rsa_private_key`, scoped out |
| graphql | 144 | calls `graphql.is_valid`, `graphql.parse`, `graphql.parse_and_verify`, `graphql.parse_query`, `graphql.parse_schema`, `graphql.schema_is_valid`, scoped out |
| invalidkeyerror | 2 | calls `http.send`, scoped out |
| jsonschema | 9 | calls `json.match_schema`, `json.verify_schema`, scoped out |
| jwtdecodeverify | 47 | calls `io.jwt.decode_verify`, `io.jwt.encode_sign`, `time.now_ns`, scoped out |
| jwtencodesign | 6 | calls `io.jwt.encode_sign`, scoped out |
| jwtencodesignheadererrors | 5 | calls `io.jwt.encode_sign_raw`, scoped out |
| jwtencodesignpayloaderrors | 3 | calls `io.jwt.encode_sign_raw`, scoped out |
| jwtencodesignraw | 6 | calls `io.jwt.encode_sign_raw`, scoped out |
| jwtverifyeddsa | 1 | calls `io.jwt.verify_eddsa`, scoped out |
| jwtverifyrsa | 39 | calls `io.jwt.verify_es256`, `io.jwt.verify_es384`, `io.jwt.verify_es512`, `io.jwt.verify_ps256`, `io.jwt.verify_ps384`, `io.jwt.verify_ps512`, `io.jwt.verify_rs256`, `io.jwt.verify_rs384`, `io.jwt.verify_rs512`, scoped out |
| netlookupipaddr | 3 | calls `net.lookup_ip_addr`, scoped out |
| providers-aws | 18 | calls `providers.aws.sign_req`, scoped out |
| rand | 1 | calls `rand.intn`, scoped out |
| regoparsemodule | 2 | calls `rego.parse_module`, scoped out |
| rendertemplate | 5 | calls `strings.render_template`, scoped out |
| uuid | 11 | calls `uuid.parse`, `uuid.rfc4122`, scoped out |
<!-- left-out-suites:end -->

<!-- left-out-cases:begin -->
| Case | Where | Why |
|---|---|---|
| inputvalues/input set | inputvalues/test-inputvalues-0983.yaml:3 | its input is a Rego term with a set, which no JSON text writes |
| jsonbuiltins/yaml is_valid | jsonbuiltins/test-is-valid.yaml:36 | calls `yaml.is_valid`, scoped out |
| jsonbuiltins/yaml is_valid not string | jsonbuiltins/test-is-valid.yaml:59 | calls `yaml.is_valid`, scoped out |
| jsonbuiltins/yaml is_valid unreachable content | jsonbuiltins/test-is-valid.yaml:73 | calls `yaml.is_valid`, scoped out |
| jsonbuiltins/yaml round-trip | jsonbuiltins/test-jsonbuiltins-0927.yaml:3 | calls `yaml.marshal`, `yaml.unmarshal`, scoped out |
| jsonbuiltins/yaml unmarshal error | jsonbuiltins/test-jsonbuiltins-0928.yaml:3 | calls `yaml.unmarshal`, scoped out |
| jsonremove/error invalid paths type set with numbers | jsonremove/test-jsonremove-0251.yaml:3 | its input is a Rego term with a set, which no JSON text writes |
| jsonremove/error invalid paths type set with objects | jsonremove/test-jsonremove-0252.yaml:3 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/cycle | reachable/test-reachable-paths-0422.yaml:15 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/components | reachable/test-reachable-paths-0422.yaml:31 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/arrays | reachable/test-reachable-paths-0422.yaml:48 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/multiple_paths | reachable/test-reachable-paths-0422.yaml:104 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/invalid_end | reachable/test-reachable-paths-0422.yaml:144 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/cycle_1022_1 | reachable/test-reachable-paths-1022.yaml:3 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/cycle_1022_2 | reachable/test-reachable-paths-1022.yaml:28 | its input is a Rego term with a set, which no JSON text writes |
| reachable_paths/cycle_1022_3 | reachable/test-reachable-paths-1022.yaml:53 | its input is a Rego term with a set, which no JSON text writes |
| time/time caching | time/test-time-0947.yaml:3 | calls `test.sleep`, which OPA's capabilities do not name |
| time/date with LA tz | time/test-time-0952.yaml:3 | hands time.* the time zone `America/Los_Angeles` |
| time/clock with NY tz | time/test-time-0957.yaml:3 | hands time.* the time zone `America/New_York` |
| time/diff | time/test-time-0970.yaml:3 | calls `time.now_ns`, scoped out |
| time/format | time/test-time-0971.yaml:3 | hands time.* the time zone `Asia/Kolkata` |
| time.now_ns/consistent value for same evaluation | time/test-time-0972.yaml:3 | calls `time.now_ns`, scoped out |
| time/date: the epoch in a time zone | time/test-time-epoch.yaml:21 | hands time.* the time zone `America/New_York` |
| time/clock: the epoch in a time zone | time/test-time-epoch.yaml:48 | hands time.* the time zone `America/New_York` |
| with: ndb_cache-issue | withkeyword/test-with-and-ndbcache-issue.yaml:3 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: direct call, arity 0 | withkeyword/test-with-builtin-mock.yaml:3 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: indirect call, arity 0 | withkeyword/test-with-builtin-mock.yaml:46 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: indirect call, arity 0, rule queried with and without mock | withkeyword/test-with-builtin-mock.yaml:63 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: indirect call, arity 0, query package | withkeyword/test-with-builtin-mock.yaml:81 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: http.send example | withkeyword/test-with-builtin-mock.yaml:100 | calls `http.send`, scoped out |
| withkeyword/builtin: nested, multiple mocks | withkeyword/test-with-builtin-mock.yaml:123 | calls `http.send`, `io.jwt.decode_verify`, scoped out |
| withkeyword/builtin: indirect call through function | withkeyword/test-with-builtin-mock.yaml:161 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: indirect call through function, rule with and without mock | withkeyword/test-with-builtin-mock.yaml:180 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: indirect call through function, query package | withkeyword/test-with-builtin-mock.yaml:200 | calls `time.now_ns`, scoped out |
| withkeyword/builtin-value: arity-0, captured output | withkeyword/test-with-builtin-mock.yaml:367 | calls `time.now_ns`, scoped out |
| withkeyword/builtin-value: arity-0, false | withkeyword/test-with-builtin-mock.yaml:378 | calls `time.now_ns`, scoped out |
| withkeyword/builtin-value: arity-0 | withkeyword/test-with-builtin-mock.yaml:388 | calls `time.now_ns`, scoped out |
| withkeyword/builtin-value: arity-0, var | withkeyword/test-with-builtin-mock.yaml:399 | calls `time.now_ns`, scoped out |
| withkeyword/builtin-builtin: arity 0 | withkeyword/test-with-builtin-mock.yaml:443 | calls `time.now_ns`, scoped out |
| withkeyword/builtin: direct call, arity 0, rule replacement | withkeyword/test-with-function-mocks-issue-5299.yaml:33 | calls `time.now_ns`, scoped out |
<!-- left-out-cases:end -->

The house converts the suite from OPA's source archive for the tag, pinned by its sha256, and writes this directory
whole: change it by converting again, never by hand.
