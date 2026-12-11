// The wiring (leaf L001-api): every module of the program, imported once as the program loads, so each leaf's module
// fills its registry entries (src/core/registry.js) before rego() runs a query. The shared core first, then each
// leaf's main module, layer by layer as design/dag.json orders them. No leaf adds a line here: a new file of a leaf
// is imported from that leaf's own main module.

import './core/errors.js';
import './core/number.js';
import './core/value.js';
import './core/text.js';
import './core/json.js';
import './core/types.js';
import './core/catalogue.js';
import './core/operands.js';
import './core/syntax.js';
import './core/registry.js';
import './core/env.js';
import './core/eval.js';
import './core/compile.js';

import './lexer/lexer.js';

import './parser/parser.js';

import './compiler/modules.js';
import './compiler/imports.js';
import './compiler/safety.js';
import './compiler/declarations.js';
import './compiler/recursion.js';
import './compiler/rule-conflicts.js';
import './compiler/type-check.js';
import './compiler/annotations.js';

import './eval/eval.js';
import './eval/virtual-docs.js';
import './eval/base-virtual.js';

import './lang/complete.js';
import './lang/default.js';
import './lang/partial-set.js';
import './lang/partial-object.js';
import './lang/functions.js';
import './lang/assign.js';
import './lang/unify.js';
import './lang/collections.js';
import './lang/else.js';
import './lang/ref-heads.js';
import './lang/not.js';
import './lang/some.js';
import './lang/in.js';
import './lang/some-in.js';
import './lang/every.js';
import './lang/array-compr.js';
import './lang/set-compr.js';
import './lang/object-compr.js';
import './lang/with-docs.js';
import './lang/with-functions.js';
import './lang/interpolation.js';
import './lang/logic-ops.js';

import './builtins/compare.js';
import './builtins/arith.js';
import './builtins/rounding.js';
import './builtins/numbers-range.js';
import './builtins/to-number.js';
import './builtins/bits.js';
import './builtins/count.js';
import './builtins/sum-product.js';
import './builtins/min-max.js';
import './builtins/sort.js';
import './builtins/array-concat-slice.js';
import './builtins/array-reverse-flatten.js';
import './builtins/sets.js';
import './builtins/object-get-keys.js';
import './builtins/object-remove-filter.js';
import './builtins/object-union.js';
import './builtins/object-subset.js';
import './builtins/types.js';
import './builtins/concat-split.js';
import './builtins/affixes.js';
import './builtins/trim.js';
import './builtins/case-reverse.js';
import './builtins/search.js';
import './builtins/replace-substring.js';
import './builtins/sprintf.js';
import './builtins/json-filter.js';
import './builtins/json-remove.js';
import './builtins/json-patch.js';
import './builtins/json-marshal.js';
import './builtins/json-marshal-options.js';
import './builtins/json-unmarshal.js';
import './builtins/walk.js';
import './builtins/graph.js';
import './builtins/base64-hex.js';
import './builtins/urlquery.js';
import './builtins/uri.js';
import './builtins/re2.js';
import './builtins/regex-find.js';
import './builtins/regex-split.js';
import './builtins/regex-replace.js';
import './builtins/regex-template.js';
import './builtins/regex-globs.js';
import './builtins/glob.js';
import './builtins/units.js';
import './builtins/semver.js';
import './builtins/cidr.js';
import './builtins/cidr-matches.js';
import './builtins/cidr-expand.js';
import './builtins/cidr-merge.js';
import './builtins/hashes.js';
import './builtins/hmac.js';
import './builtins/jwt-decode.js';
import './builtins/jwt-hs.js';
import './builtins/time-rfc3339.js';
import './builtins/time-layout.js';
import './builtins/time-parts.js';
import './builtins/time-arith.js';
import './builtins/duration.js';
import './builtins/metadata.js';

import './result.js';
