// L095-annotations: METADATA comment blocks: their YAML, scopes and
// placement, the annotation errors. The `annotations` compile stage:
// each `# METADATA` block of a module is read as YAML (the subset OPA
// v1.23.0's annotation reader accepts), validated against the declaration
// it precedes, and attached:
//
//   rule.annotations      the rule-scope and document-scope annotations
//                         of one rule, in source order;
//   module.annotations    the package-scope and subpackages-scope
//                         annotations of the module's package, in source
//                         order.
//
// An annotation is a plain object {scope, title?, description?,
// authors?, organizations?, related_resources?, schemas?, entrypoint?,
// custom?}: only the fields the block sets are present, scope always.
// authors are {name?, email?}, related_resources {ref, description?},
// schemas {path: [segment, ...], definition: <Rego value>}, and custom
// holds the entries of the block's `custom` object with Rego values
// (any other unknown key is dropped, as OPA drops it). Every error OPA raises
// for a block is a rego_compile_error with OPA's message; the one
// compiler-level check (an annotation scope declared twice for one
// path) keeps OPA's rego_type_error code and message.

import { CODES, compileErrors } from '../core/errors.js';
import { num } from '../core/number.js';
import { defineStage } from '../core/registry.js';
import { objectOf } from '../core/value.js';
import { tokenize } from '../lexer/lexer.js';
import { boolTargetValue, goFloatText, keyString, parseYaml, resolvePlain, YamlError } from './annotations/yaml.js';

const SCOPES = ['rule', 'document', 'package', 'subpackages'];

// ---------------------------------------------------------------------------
// go-yaml decode errors ("terrors"), gathered in document order.

function tagDesc(node) {
  // go-yaml's unmarshal wording: !!tag, plus `value` for scalars whose
  // text is at most 10 bytes (longer texts are cut to 7 bytes + "...").
  const tag = `!!${node.tag}`;
  if (node.tag === 'seq' || node.tag === 'map') return tag;
  const text = node.tag === 'str' ? node.value : node.tag === 'bool' ? String(node.value) : node.tag === 'int' ? node.value : node.tag === 'float' ? goFloatText(node.value) : node.raw;
  const shown = text.length > 10 ? `${text.slice(0, 7)}...` : text;
  return `${tag} \`${shown}\``;
}

function unmarshalError(node, target) {
  return { line: node.line, message: `cannot unmarshal ${tagDesc(node)} into ${target}` };
}

// Every mapping in the document is checked for a repeated key, as
// go-yaml's decoder does; typed positions add their own errors. The walk
// is in document order, so the gathered errors are too.
function decodeWalk(node, terrors, typed) {
  if (node.tag === 'map') {
    const seen = new Map();
    for (const entry of node.value) {
      if (seen.has(entry.key)) {
        terrors.push({
          line: entry.value.line === entry.keyLine ? entry.keyLine : entry.keyLine,
          message: `mapping key "${entry.key}" already defined at line ${seen.get(entry.key)}`,
          keyLine: entry.keyLine,
        });
      } else {
        seen.set(entry.key, entry.keyLine);
      }
      decodeWalk(entry.value, terrors, typed?.entry?.(entry) ?? null);
    }
    return;
  }
  if (node.tag === 'seq') {
    node.value.forEach((item, idx) => decodeWalk(item, terrors, typed?.item?.(idx) ?? null));
  }
}

// The typed positions of ast.rawAnnotation, by field name.
function annotationTerrors(root) {
  const terrors = [];
  if (root.tag === 'null') return terrors;
  if (root.tag !== 'map') {
    terrors.push(unmarshalError(root, 'ast.rawAnnotation'));
    return terrors;
  }
  const typed = {
    entry(entry) {
      switch (entry.key) {
        case 'title':
        case 'description':
        case 'scope':
          if (entry.value.tag === 'seq' || entry.value.tag === 'map') terrors.push(unmarshalError(entry.value, 'string'));
          return null;
        case 'entrypoint': {
          const v = entry.value;
          if (v.tag !== 'null' && boolTargetValue(v) === undefined) terrors.push(unmarshalError(v, 'bool'));
          return null;
        }
        case 'organizations': {
          const v = entry.value;
          if (v.tag === 'seq') {
            return {
              item() {
                return null;
              },
            };
          }
          if (v.tag !== 'null') terrors.push(unmarshalError(v, '[]string'));
          return null;
        }
        case 'authors':
        case 'related_resources': {
          const v = entry.value;
          if (v.tag !== 'seq' && v.tag !== 'null') terrors.push(unmarshalError(v, '[]interface {}'));
          return null;
        }
        case 'custom': {
          const v = entry.value;
          if (v.tag !== 'map' && v.tag !== 'null') terrors.push(unmarshalError(v, 'map[string]interface {}'));
          return null;
        }
        case 'schemas': {
          const v = entry.value;
          if (v.tag !== 'seq') {
            if (v.tag !== 'null') terrors.push(unmarshalError(v, '[]map[string]interface {}'));
            return null;
          }
          return {
            item() {
              return null;
            },
          };
        }
        default:
          return null;
      }
    },
  };
  // Organizations' elements and schemas' elements carry their own targets;
  // handle them on a second pass keyed by node identity.
  decodeWalk(root, terrors, typed);
  for (const entry of root.value) {
    if (entry.key === 'organizations' && entry.value.tag === 'seq') {
      for (const item of entry.value.value) {
        if (item.tag === 'seq' || item.tag === 'map') terrors.push(unmarshalError(item, 'string'));
      }
    }
    if (entry.key === 'schemas' && entry.value.tag === 'seq') {
      for (const item of entry.value.value) {
        if (item.tag !== 'map' && item.tag !== 'null') terrors.push(unmarshalError(item, 'map[string]interface {}'));
      }
    }
  }
  terrors.sort((a, b) => a.line - b.line || 0);
  return terrors;
}

// ---------------------------------------------------------------------------
// Go's fmt %s of a decoded YAML value, for OPA's conversion messages
// (which carry Go's own formatting artefacts, e.g. %!s(int=123)).

function fmtS(node) {
  switch (node.tag) {
    case 'str': return node.value;
    case 'int': return `%!s(int=${node.value})`;
    case 'float': return `%!s(float64=${goFloatText(node.value)})`;
    case 'bool': return `%!s(bool=${node.value})`;
    case 'null': return '%!s(<nil>)';
    case 'seq': return `[${node.value.map(fmtS).join(' ')}]`;
    case 'map': {
      const parts = [...node.value]
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((e) => `${e.key}:${fmtS(e.value)}`);
      return `map[${parts.join(' ')}]`;
    }
    default: return node.raw;
  }
}

// ---------------------------------------------------------------------------
// YAML values as Rego values (schemas' definitions, custom keys).

function toRego(node) {
  switch (node.tag) {
    case 'null': return null;
    case 'bool': return node.value;
    case 'str': return node.value;
    case 'int': return num(node.value);
    case 'float': return Number.isFinite(node.value) ? num(goFloatText(node.value)) : null;
    case 'seq': return node.value.map(toRego);
    case 'map': return objectOf(node.value.map((e) => [e.key, toRego(e.value)]));
    default: return null;
  }
}

function stringField(entry) {
  // A scalar read into a Go string: its literal text (null reads as unset).
  if (entry === undefined || entry.value.tag === 'null') return undefined;
  const v = entry.value;
  if (v.tag === 'str') return v.value;
  return v.raw;
}

function fieldOf(root, name) {
  if (root.tag !== 'map') return undefined;
  return root.value.find((e) => e.key === name);
}

// ---------------------------------------------------------------------------
// One block's conversion: authors, related resources, schemas.

function convertAuthors(entry) {
  if (entry === undefined || entry.value.tag === 'null') return undefined;
  const authors = [];
  for (const item of entry.value.value) {
    if (item.tag === 'str') {
      authors.push({ name: item.value });
      continue;
    }
    if (item.tag === 'map') {
      const author = {};
      const name = item.value.find((e) => e.key === 'name');
      const email = item.value.find((e) => e.key === 'email');
      if (name !== undefined && name.value.tag === 'str' && name.value.value !== '') author.name = name.value.value;
      if (email !== undefined && email.value.tag === 'str' && email.value.value !== '') author.email = email.value.value;
      if (author.name === undefined && author.email === undefined) {
        throw new Error(`invalid author definition ${fmtS(item)}: 'name' and/or 'email' values required in object`);
      }
      authors.push(author);
      continue;
    }
    throw new Error(`invalid author definition ${fmtS(item)}: invalid value type, must be string or map`);
  }
  return authors.length > 0 ? authors : undefined;
}

function convertRelatedResources(entry) {
  if (entry === undefined || entry.value.tag === 'null') return undefined;
  const resources = [];
  for (const item of entry.value.value) {
    if (item.tag === 'str') {
      resources.push({ ref: item.value });
      continue;
    }
    if (item.tag === 'map') {
      const ref = item.value.find((e) => e.key === 'ref');
      if (ref === undefined || ref.value.tag !== 'str' || ref.value.value === '') {
        throw new Error(`invalid related-resource definition ${fmtS(item)}: 'ref' value required in object`);
      }
      const resource = { ref: ref.value.value };
      const description = item.value.find((e) => e.key === 'description');
      if (description !== undefined && description.value.tag === 'str') resource.description = description.value.value;
      resources.push(resource);
      continue;
    }
    throw new Error(`invalid related-resource definition ${fmtS(item)}: invalid value type, must be string or map`);
  }
  return resources.length > 0 ? resources : undefined;
}

// A schema entry's key as a document reference: input / data followed by
// .name or ["string"] segments. Returns its segments, or null.
function parseDocumentRef(text) {
  const m = /^(input|data)/.exec(text);
  if (m === null) return null;
  const segments = [m[1]];
  let rest = text.slice(m[1].length);
  while (rest !== '') {
    if (rest.startsWith('.')) {
      const seg = /^\.([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
      if (seg === null) return null;
      segments.push(seg[1]);
      rest = rest.slice(seg[0].length);
      continue;
    }
    if (rest.startsWith('["')) {
      let j = 2;
      let out = '';
      let closed = false;
      while (j < rest.length) {
        const c = rest[j];
        if (c === '\\' && j + 1 < rest.length) { out += rest[j + 1]; j += 2; continue; }
        if (c === '"') { closed = rest[j + 1] === ']'; j++; break; }
        out += c;
        j++;
      }
      if (!closed) return null;
      segments.push(out);
      rest = rest.slice(j + 1);
      continue;
    }
    return null;
  }
  return segments;
}

function convertSchemas(entry) {
  if (entry === undefined || entry.value.tag === 'null') return undefined;
  const schemas = [];
  for (const item of entry.value.value) {
    if (item.tag !== 'map' || item.value.length === 0) throw new Error('invalid document reference');
    const first = item.value[0];
    const refText = first.key;
    const path = parseDocumentRef(refText);
    if (path === null) throw new Error('invalid document reference');
    const value = first.value;
    if (value.tag === 'str') throw new Error('invalid schema reference');
    if (value.tag !== 'map') throw new Error(`invalid schema declaration for path "${refText}"`);
    schemas.push({ path, definition: toRego(value) });
  }
  return schemas.length > 0 ? schemas : undefined;
}

// ---------------------------------------------------------------------------
// One block: YAML -> a validated annotation for its target declaration.
// Throws an Error with OPA's message on the first problem of the block.

function buildAnnotation(block, target) {
  const text = block.lines.map((l) => l.text).join('\n');
  if (text.trim() === '') throw new Error('expected METADATA block, found whitespace');
  let root;
  try {
    root = parseYaml(`${text}\n`);
  } catch (error) {
    if (error instanceof YamlError) throw new Error(error.message);
    throw error;
  }
  const terrors = annotationTerrors(root);
  if (terrors.length > 0) {
    const lines = terrors.map((t) => `  line ${t.line}: ${t.message}`);
    throw new Error(`yaml: unmarshal errors:\n${lines.join('\n')}`);
  }
  const annotation = {};
  if (root.tag === 'map') {
    const title = stringField(fieldOf(root, 'title'));
    if (title !== undefined && title !== '') annotation.title = title;
    const description = stringField(fieldOf(root, 'description'));
    if (description !== undefined && description !== '') annotation.description = description;
    const authors = convertAuthors(fieldOf(root, 'authors'));
    if (authors !== undefined) annotation.authors = authors;
    const orgEntry = fieldOf(root, 'organizations');
    if (orgEntry !== undefined && orgEntry.value.tag === 'seq') {
      const organizations = orgEntry.value.value.map((item) => (item.tag === 'str' ? item.value : item.raw));
      if (organizations.length > 0) annotation.organizations = organizations;
    }
    const resources = convertRelatedResources(fieldOf(root, 'related_resources'));
    if (resources !== undefined) annotation.related_resources = resources;
    const schemas = convertSchemas(fieldOf(root, 'schemas'));
    if (schemas !== undefined) annotation.schemas = schemas;
    // OPA's rawAnnotation knows no other keys: an unknown key is
    // dropped, and the custom keys are the entries of the `custom`
    // object itself.
    const customEntry = fieldOf(root, 'custom');
    if (customEntry !== undefined && customEntry.value.tag === 'map' && customEntry.value.value.length > 0) {
      const custom = {};
      for (const entry of customEntry.value.value) custom[entry.key] = toRego(entry.value);
      annotation.custom = custom;
    }
  }
  // Scope: an explicit scope, else the target's own kind — save that an
  // entrypoint on a rule defaults to the rule's document.
  const epEntry = root.tag === 'map' ? fieldOf(root, 'entrypoint') : undefined;
  const entrypoint = epEntry !== undefined && epEntry.value.tag !== 'null' ? boolTargetValue(epEntry.value) === true : false;
  if (entrypoint) annotation.entrypoint = true;
  const scopeField = root.tag === 'map' ? stringField(fieldOf(root, 'scope')) : undefined;
  let scope = scopeField;
  if (scope === undefined || scope === '') {
    if (target === 'package') scope = 'package';
    else if (target === 'rule') scope = entrypoint ? 'document' : 'rule';
    else if (target === 'import') scope = 'import';
    else scope = '';
  }
  if (!SCOPES.includes(scope)) {
    throw new Error(`invalid annotation scope '${scope}'. Use one of 'rule', 'document', 'package', or 'subpackages'`);
  }
  const want = scope === 'rule' || scope === 'document' ? 'rule' : 'package';
  if (target !== want) {
    const have = target === null ? '' : ` (have ${target})`;
    throw new Error(`annotation scope '${scope}' must be applied to ${want}${have}`);
  }
  if (entrypoint && scope !== 'document' && scope !== 'package') {
    throw new Error(`annotation entrypoint applied to non-document or package scope '${scope}'`);
  }
  annotation.scope = scope;
  return annotation;
}

// ---------------------------------------------------------------------------
// Placement: which declaration a block belongs to.

const isMetadataLine = (comment) => {
  const after = comment.text.slice(1).replace(/^[ \t]+/, '');
  return after.startsWith('METADATA');
};

const contentText = (comment) => {
  const after = comment.text.slice(1);
  return after.startsWith(' ') ? after.slice(1) : after;
};

// The module's declarations with their source lines: the package, the
// imports, the rules (which carry their line). The package and import
// lines come from tokenising the module's own text; its comments align
// the token lines with the module's comment lines.
function declarationsOf(mod) {
  const rules = mod.rules.map((rule) => ({ type: 'rule', line: rule.line, rule }));
  const firstRuleLine = rules.length > 0 ? rules[0].line : Infinity;
  let packageLine = null;
  const importLines = [];
  let tokens = [];
  try {
    tokens = tokenize(mod.text).tokens;
  } catch {
    tokens = [];
  }
  const inner = tokenizeSafeComments(mod);
  let offset = null;
  if (inner.length > 0) {
    outer: for (let k = 0; k + inner.length <= mod.comments.length; k++) {
      for (let j = 0; j < inner.length; j++) {
        if (mod.comments[k + j].text !== inner[j].text) continue outer;
      }
      offset = mod.comments[k].line - inner[0].line;
      break;
    }
  }
  if (offset !== null && tokens.length > 0) {
    packageLine = tokens[0].line + offset;
    for (let t = 1; t < tokens.length; t++) {
      const tok = tokens[t];
      if (tok.type === 'keyword' && tok.value === 'import' && tok.nl && tokens[t - 1].value !== '.') {
        const line = tok.line + offset;
        if (line < firstRuleLine) importLines.push(line);
      }
    }
  }
  const decls = [];
  if (packageLine !== null) decls.push({ type: 'package', line: packageLine });
  for (const line of importLines) decls.push({ type: 'import', line });
  decls.push(...rules);
  decls.sort((a, b) => a.line - b.line);
  return { decls, firstRuleLine, offset };
}

function tokenizeSafeComments(mod) {
  try {
    return tokenize(mod.text).comments;
  } catch {
    return [];
  }
}

// The METADATA blocks of one module: [{startLine, lines: [{text, line}]}]
// over the module's column-1 comments (OPA collects no others).
function blocksOf(mod) {
  const comments = mod.comments.filter((c) => c.col === 1);
  const blocks = [];
  let current = null;
  for (const comment of comments) {
    if (isMetadataLine(comment)) {
      if (current !== null) blocks.push(current);
      current = { startLine: comment.line, lines: [] };
      continue;
    }
    if (current !== null) {
      const lastLine = current.lines.length > 0 ? current.lines[current.lines.length - 1].line : current.startLine;
      if (comment.line === lastLine + 1) {
        current.lines.push({ text: contentText(comment), line: comment.line });
        continue;
      }
      blocks.push(current);
      current = null;
    }
  }
  if (current !== null) blocks.push(current);
  return blocks;
}

function blockEndLine(block) {
  return block.lines.length > 0 ? block.lines[block.lines.length - 1].line : block.startLine;
}

// ---------------------------------------------------------------------------
// The stage.

export function parseAnnotations(program) {
  const errors = [];
  const attached = []; // {annotation, target, moduleIndex, startLine, rule, mod}
  program.modules.forEach((mod, moduleIndex) => {
    const { decls, firstRuleLine, offset } = declarationsOf(mod);
    const blocks = blocksOf(mod);
    blocks.forEach((block, blockIndex) => {
      const end = blockEndLine(block);
      let target = null;
      let targetDecl = null;
      if (offset === null) {
        // No comment falls inside the module text's span, so every block
        // lies before the package statement or after the last token: a
        // block ending above the first rule (or a rule-less module's
        // first block) is the package's; the rest belong to nothing.
        if (end < firstRuleLine) target = 'package';
        else if (firstRuleLine === Infinity && blockIndex === 0) target = 'package';
      } else {
        for (const decl of decls) {
          if (decl.line > end) { target = decl.type; targetDecl = decl; break; }
        }
      }
      let annotation;
      try {
        annotation = buildAnnotation(block, target);
      } catch (error) {
        errors.push({ code: CODES.compile, message: error.message });
        return;
      }
      attached.push({ annotation, target, moduleIndex, startLine: block.startLine, decl: targetDecl, mod });
    });
  });
  if (errors.length > 0) throw compileErrors(errors);

  // A document-scope annotation belongs to the document, not to the one
  // definition it precedes: as in OPA's parser, every rule of the module
  // that defines the document carries it (each rule's list stays in
  // block source order).
  const docPathOf = (mod, rule) => {
    const pkg = mod.package.path.map((s) => s.value);
    const head = [rule.ref.head.name, ...rule.ref.path.filter((s) => s.kind === 'Scalar').map((s) => s.value)];
    return [...pkg, ...head].map(String).join('\u0000');
  };
  for (const item of attached) {
    if (item.target === 'rule' && item.decl?.rule) {
      const rule = item.decl.rule;
      if (rule.annotations === undefined) rule.annotations = [];
      rule.annotations.push(item.annotation);
      if (item.annotation.scope === 'document') {
        const path = docPathOf(item.mod, rule);
        for (const other of item.mod.rules) {
          if (other === rule || docPathOf(item.mod, other) !== path) continue;
          if (other.annotations === undefined) other.annotations = [];
          other.annotations.push(item.annotation);
        }
      }
    } else if (item.target === 'package') {
      if (item.mod.annotations === undefined) item.mod.annotations = [];
      item.mod.annotations.push(item.annotation);
    }
  }
  // Each rule's list in block source order (a copied document annotation
  // keeps its own block's place).
  const orderOf = new Map();
  attached.forEach((item, idx) => orderOf.set(item.annotation, idx));
  for (const mod of program.modules) {
    for (const rule of mod.rules) {
      if (rule.annotations !== undefined) rule.annotations.sort((a, b) => orderOf.get(a) - orderOf.get(b));
    }
  }

  // The compiler-level check: package, subpackages and document scopes
  // are declared at most once for their path.
  const seen = new Map();
  const redeclared = [];
  for (const item of attached) {
    const { annotation } = item;
    if (annotation.scope === 'rule') continue;
    let path;
    if (annotation.scope === 'document') {
      const rule = item.decl?.rule;
      if (!rule) continue;
      const pkg = item.mod.package.path.map((s) => s.value);
      const head = [rule.ref.head.name, ...rule.ref.path.filter((s) => s.kind === 'Scalar').map((s) => s.value)];
      path = [...pkg, ...head];
    } else {
      path = item.mod.package.path.map((s) => s.value);
    }
    const key = `${annotation.scope}|${path.map((s) => String(s)).join('\u0000')}`;
    if (seen.has(key)) {
      const first = seen.get(key);
      redeclared.push({
        code: CODES.type,
        message: `${annotation.scope} annotation redeclared: module-${first.moduleIndex}.rego:${first.startLine}`,
      });
    } else {
      seen.set(key, item);
    }
  }
  if (redeclared.length > 0) throw compileErrors(redeclared);
  return program;
}

defineStage('annotations', parseAnnotations);
