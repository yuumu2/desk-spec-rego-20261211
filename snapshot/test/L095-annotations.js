// L095-annotations: METADATA comment blocks (DESIGN.md "Compile stages").
// The stage's errors through rego(), and the attachment it leaves on the
// compiled program (module.annotations, rule.annotations).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rego } from '../src/index.js';
import { parseModule } from '../src/parser/parser.js';
import { compileProgram } from '../src/core/compile.js';

const run = (modules, query = 'data.test.p = x') => rego({ modules: Array.isArray(modules) ? modules : [modules], query });
const compiled = (source) => {
  const mod = parseModule(source, 0);
  compileProgram([mod], []);
  return mod;
};
const fails = (modules, code, message) => {
  assert.throws(
    () => run(Array.isArray(modules) ? modules : [modules]),
    (err) => err.code === code && err.message === message,
  );
};
const COMPILE = 'rego_compile_error';

test('a package block and a rule block attach with their default scopes', () => {
  const mod = compiled(`# METADATA
# description: The Rego test suite
package test

# METADATA
# title: Testing annotations
# authors:
# - The OPA contributors
p := 1
`);
  assert.deepEqual(mod.annotations, [{ description: 'The Rego test suite', scope: 'package' }]);
  assert.deepEqual(mod.rules[0].annotations, [
    { title: 'Testing annotations', authors: [{ name: 'The OPA contributors' }], scope: 'rule' },
  ]);
});

test('every field kind: authors, organizations, resources, schemas, entrypoint, custom keys', () => {
  const mod = compiled(`package test

# METADATA
# title: T
# description: D
# authors:
# - name: Jane
#   email: jane@example.com
# organizations: [Org A, Org B]
# related_resources:
# - https://example.com/doc
# - ref: https://example.com/spec
#   description: The spec
# schemas:
# - input: {type: object}
# - data.foo.bar: {type: string}
# custom:
#   custom_number: 42
#   custom_block: |
#     literal text
p := 1
`);
  const [ann] = mod.rules[0].annotations;
  assert.equal(ann.title, 'T');
  assert.equal(ann.description, 'D');
  assert.deepEqual(ann.authors, [{ name: 'Jane', email: 'jane@example.com' }]);
  assert.deepEqual(ann.organizations, ['Org A', 'Org B']);
  assert.deepEqual(ann.related_resources, [
    { ref: 'https://example.com/doc' },
    { ref: 'https://example.com/spec', description: 'The spec' },
  ]);
  assert.equal(ann.schemas.length, 2);
  assert.deepEqual(ann.schemas[0].path, ['input']);
  assert.deepEqual(ann.schemas[1].path, ['data', 'foo', 'bar']);
  assert.equal(ann.schemas[0].definition.get('type'), 'object');
  assert.equal(ann.custom.custom_number.text, '42');
  assert.equal(ann.custom.custom_block, 'literal text\n');
  assert.equal(ann.scope, 'rule');
});

test('document scope, subpackages scope, and the entrypoint default', () => {
  const mod = compiled(`# METADATA
# scope: subpackages
# title: Sub
package test

# METADATA
# entrypoint: true
# title: Entry
p := 1
`);
  assert.deepEqual(mod.annotations, [{ title: 'Sub', scope: 'subpackages' }]);
  assert.deepEqual(mod.rules[0].annotations, [{ title: 'Entry', entrypoint: true, scope: 'document' }]);
});

test('a document annotation is carried by every definition of the document', () => {
  const mod = compiled(`package test

# METADATA
# scope: document
# title: Doc
p := 1

# METADATA
# title: Rule
p := 2
`);
  assert.deepEqual(mod.rules[0].annotations, [{ title: 'Doc', scope: 'document' }]);
  assert.deepEqual(mod.rules[1].annotations, [
    { title: 'Doc', scope: 'document' },
    { title: 'Rule', scope: 'rule' },
  ]);
});

test('placement: a blank line does not detach a block; two blocks stack on one rule in order', () => {
  const mod = compiled(`package test

# METADATA
# title: A

# METADATA
# title: B
p := 1
`);
  assert.deepEqual(mod.rules[0].annotations, [
    { title: 'A', scope: 'rule' },
    { title: 'B', scope: 'rule' },
  ]);
});

test('not blocks: lowercase metadata, indented blocks, blocks in a body', () => {
  assert.equal(run('package test\n\n# metadata\n# title: T\np := 1\n'), '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]');
  assert.equal(run('package test\n\n  # METADATA\n  # title: T\np := 1\n'), '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]');
  assert.equal(run('package test\n\np := 1 if {\n\t# METADATA\n\t# title: T\n\ttrue\n}\n'), '[{"bindings":{"x":1},"expressions":[{"text":"data.test.p = x","value":true}]}]');
});

test('an orphan block and a block before an import', () => {
  fails('package test\n\np := 1\n\n# METADATA\n# title: T\n', COMPILE,
    "invalid annotation scope ''. Use one of 'rule', 'document', 'package', or 'subpackages'");
  fails('package test\n\n# METADATA\n# title: T\nimport input.x\n\np := 1\n', COMPILE,
    "invalid annotation scope 'import'. Use one of 'rule', 'document', 'package', or 'subpackages'");
  fails('package test\n\np := 1\n\n# METADATA\n# scope: rule\n# title: T\n', COMPILE,
    "annotation scope 'rule' must be applied to rule");
});

test('scope validation and the entrypoint rule', () => {
  fails('package test\n\n# METADATA\n# scope: bogus\np := 1\n', COMPILE,
    "invalid annotation scope 'bogus'. Use one of 'rule', 'document', 'package', or 'subpackages'");
  fails('package test\n\n# METADATA\n# scope: package\np := 1\n', COMPILE,
    "annotation scope 'package' must be applied to package (have rule)");
  fails('# METADATA\n# scope: rule\npackage test\n\np := 1\n', COMPILE,
    "annotation scope 'rule' must be applied to rule (have package)");
  fails('# METADATA\n# scope: document\npackage test\n\np := 1\n', COMPILE,
    "annotation scope 'document' must be applied to rule (have package)");
  fails('package test\n\n# METADATA\n# scope: subpackages\np := 1\n', COMPILE,
    "annotation scope 'subpackages' must be applied to package (have rule)");
  fails('package test\n\n# METADATA\n# entrypoint: true\n# scope: rule\np := 1\n', COMPILE,
    "annotation entrypoint applied to non-document or package scope 'rule'");
});

test('an empty block, and YAML errors in go-yaml words', () => {
  fails('package test\n\n# METADATA\np := 1\n', COMPILE, 'expected METADATA block, found whitespace');
  fails('package test\n\n# METADATA\n# title: [a]\np := 1\n', COMPILE,
    'yaml: unmarshal errors:\n  line 1: cannot unmarshal !!seq into string');
  fails('package test\n\n# METADATA\n# title: A\n# title: B\np := 1\n', COMPILE,
    'yaml: unmarshal errors:\n  line 2: mapping key "title" already defined at line 1');
  fails('package test\n\n# METADATA\n# justastring\np := 1\n', COMPILE,
    'yaml: unmarshal errors:\n  line 1: cannot unmarshal !!str `justast...` into ast.rawAnnotation');
  fails('package test\n\n# METADATA\n# title: [unclosed\np := 1\n', COMPILE,
    "yaml: line 1: did not find expected ',' or ']'");
  fails('package test\n\n# METADATA\n# title: T\n# a normal comment\np := 1\n', COMPILE,
    "yaml: line 2: could not find expected ':'");
});

test('conversion errors: authors, related resources, schemas', () => {
  fails('package test\n\n# METADATA\n# authors: [123]\np := 1\n', COMPILE,
    'invalid author definition %!s(int=123): invalid value type, must be string or map');
  fails('package test\n\n# METADATA\n# authors:\n# - email: 456\n#   name: 42\np := 1\n', COMPILE,
    "invalid author definition map[email:%!s(int=456) name:%!s(int=42)]: 'name' and/or 'email' values required in object");
  fails('package test\n\n# METADATA\n# related_resources:\n# - description: D\np := 1\n', COMPILE,
    "invalid related-resource definition map[description:D]: 'ref' value required in object");
  fails('package test\n\n# METADATA\n# schemas:\n# - schema: {type: string}\np := 1\n', COMPILE,
    'invalid document reference');
  fails('package test\n\n# METADATA\n# schemas:\n# - input: 42\np := 1\n', COMPILE,
    'invalid schema declaration for path "input"');
  fails('package test\n\n# METADATA\n# schemas:\n# - input: somestring\np := 1\n', COMPILE,
    'invalid schema reference');
});

test('errors collect across blocks, in order', () => {
  assert.throws(
    () => run('package test\n\n# METADATA\n# scope: bogus\np := 1\n\n# METADATA\n# scope: alsbad\nq := 2\n', 'data.test.q = x'),
    (err) => err.errors.length === 2
      && err.errors[0].message === "invalid annotation scope 'bogus'. Use one of 'rule', 'document', 'package', or 'subpackages'"
      && err.errors[1].message === "invalid annotation scope 'alsbad'. Use one of 'rule', 'document', 'package', or 'subpackages'",
  );
});

test('package and document annotations may be declared only once per path', () => {
  fails('# METADATA\n# title: A\n# METADATA\n# title: B\npackage test\n\np := 1\n', 'rego_type_error',
    'package annotation redeclared: module-0.rego:1');
  fails('package test\n\n# METADATA\n# scope: document\n# title: A\np := 1\n\n# METADATA\n# scope: document\n# title: B\np := 2\n', 'rego_type_error',
    'document annotation redeclared: module-0.rego:3');
  fails(['# METADATA\n# title: A\npackage test\n', '# METADATA\n# title: B\npackage test\n'], 'rego_type_error',
    'package annotation redeclared: module-0.rego:1');
});

test('scalar coercions and YAML forms OPA accepts', () => {
  const mod = compiled(`package test

# METADATA
# title: 123
# description: >
#   folded
#   text
# organizations: [1, 2]
# authors: &a
# - The OPA contributors
# custom_alias: *a
p := 1
`);
  const [ann] = mod.rules[0].annotations;
  assert.equal(ann.title, '123');
  assert.equal(ann.description, 'folded text\n');
  assert.deepEqual(ann.organizations, ['1', '2']);
  assert.deepEqual(ann.authors, [{ name: 'The OPA contributors' }]);
});
