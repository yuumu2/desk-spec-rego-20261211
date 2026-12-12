// L036-interpolation: Template strings `$"…{expr}…"` and `` $`…` ``: values as text, escapes, undefined parts.
// Its row is in DESIGN.md "Leaves".
//
// A template string is one token: the `$` lexeme below reads the whole literal and splits it into
// string parts (already decoded) and expression parts (kept as source text). The `template` term
// syntax then parses each expression source with the ordinary query parser, so a part is a term —
// or, when the part carries `with` modifiers (OPA keeps them on the part's expression), the Expr
// literal that holds them. The Template node evaluates the parts left to right, threading the
// environment like a collection term: a string value stands as itself, any other value stands as
// its Rego text (core/text.js textOf, OPA's ast.Value String()), and a part that is undefined
// stands as the literal text `<undefined>` — the template itself is still defined, as OPA's
// internal.template_string renders an undefined part that way (v1 topdown query / ast compile of
// templatestring parts). The builtin of that name is registered with the same rendering for a
// direct call, whose parts arrive already evaluated in one array.
//
// Escapes: the quoted form follows the string scanner's escapes (scan.js) and adds `\{`, a literal
// `{` that opens no expression; any other escape is the scanner's invalid-escape error. The raw
// (multiline) form has no escapes at all — a backslash is itself — save `\{`, which OPA honours
// there too (the public escaped-template-expression cases use it in both forms). An empty
// expression part is OPA's `empty template-string expression` parse error.

import { CODES, RegoError } from '../core/errors.js';
import { evaluate } from '../core/eval.js';
import { operandTypeError } from '../core/operands.js';
import { defineBuiltin, defineLexeme, defineNode, defineSyntax } from '../core/registry.js';
import { textOf } from '../core/text.js';
import { equal, isArray, isObject, objectOf } from '../core/value.js';
import { parseQuery } from '../parser/parser.js';

const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const HEX4 = /^[0-9a-fA-F]{4}$/;

// ---------------------------------------------------------------------------
// The lexeme: scans one template literal from the scanner `s`, whose current
// character is `$` and whose next is `"` (quoted) or `` ` `` (raw/multiline).

function readEscape(s) {
  if (s.eof()) s.fail('unterminated string');
  const ch = s.advance();
  if (ch === '{') return '{';
  if (ESCAPES[ch] !== undefined) return ESCAPES[ch];
  if (ch !== 'u') s.fail(`invalid escape \\${ch}`);
  const hex = s.source.slice(s.pos, s.pos + 4);
  if (!HEX4.test(hex)) s.fail('invalid \\u escape');
  for (let i = 0; i < 4; i++) s.advance();
  return String.fromCharCode(parseInt(hex, 16));
}

// Skips a quoted string inside an expression part, from its opening quote.
function skipQuoted(s) {
  s.advance(); // opening "
  while (!s.eof()) {
    const ch = s.peek();
    if (ch === '\\') {
      s.advance();
      if (!s.eof()) s.advance();
    } else if (ch === '"') {
      s.advance();
      return;
    } else {
      s.advance();
    }
  }
  s.fail('non-terminated string');
}

// Skips a raw string inside an expression part, from its opening backtick.
function skipRaw(s) {
  s.advance(); // opening `
  while (!s.eof()) {
    if (s.advance() === '`') return;
  }
  s.fail('non-terminated string');
}

// Skips a nested template literal inside an expression part; `s` sits on its `$`.
function skipTemplate(s) {
  s.advance(); // $
  const quote = s.peek();
  s.advance(); // opening quote
  while (!s.eof()) {
    const ch = s.peek();
    if (quote === '"' && ch === '\\') {
      s.advance();
      if (!s.eof()) s.advance();
    } else if (quote === '`' && ch === '\\' && s.peek(1) === '{') {
      s.advance();
      s.advance();
    } else if (ch === quote) {
      s.advance();
      return;
    } else if (ch === '{') {
      skipExpression(s);
    } else {
      s.advance();
    }
  }
  s.fail('non-terminated string');
}

// Skips one `{ … }` expression part; `s` sits on the opening brace. Shared by
// the top-level scan (through scanExpression, which keeps the source) and by
// skipTemplate (which discards it).
function skipExpression(s) {
  let depth = 0;
  while (!s.eof()) {
    const ch = s.peek();
    if (ch === '"') skipQuoted(s);
    else if (ch === '`') skipRaw(s);
    else if (ch === '$' && (s.peek(1) === '"' || s.peek(1) === '`')) skipTemplate(s);
    else if (ch === '{') {
      depth += 1;
      s.advance();
    } else if (ch === '}') {
      depth -= 1;
      s.advance();
      if (depth === 0) return;
    } else {
      s.advance();
    }
  }
  s.fail('non-terminated string');
}

// Reads one `{ … }` expression part at the top level of a template and returns
// its source text; `s` sits on the opening brace.
function scanExpression(s) {
  const start = s.pos + 1;
  skipExpression(s);
  return s.source.slice(start, s.pos - 1);
}

function lexTemplate(s, nl) {
  const { pos: start, line, col } = s;
  s.advance(); // $
  const multiline = s.peek() === '`';
  s.advance(); // opening quote
  const parts = [];
  let buf = '';
  const flush = () => {
    if (buf !== '') parts.push({ str: buf.toWellFormed() });
    buf = '';
  };
  for (;;) {
    if (s.eof()) s.fail(multiline ? 'unterminated raw string' : 'unterminated string');
    const ch = s.peek();
    if (multiline) {
      if (ch === '`') {
        s.advance();
        break;
      }
      if (ch === '\\' && s.peek(1) === '{') {
        s.advance();
        s.advance();
        buf += '{';
      } else if (ch === '{') {
        flush();
        parts.push({ src: scanExpression(s) });
      } else {
        buf += s.advance();
      }
    } else {
      if (ch === '"') {
        s.advance();
        break;
      }
      if (ch === '\n') s.fail('invalid newline in string');
      if (ch.charCodeAt(0) < 0x20 && ch !== '\r' && ch !== '\t') s.fail('invalid control character in string');
      if (ch === '\\') {
        s.advance();
        buf += readEscape(s);
      } else if (ch === '{') {
        flush();
        parts.push({ src: scanExpression(s) });
      } else {
        buf += s.advance();
      }
    }
  }
  flush();
  return {
    type: 'template',
    value: { parts, multiline },
    text: s.source.slice(start, s.pos),
    start,
    end: s.pos,
    line,
    col,
    nl,
  };
}

defineLexeme('$', lexTemplate);

// ---------------------------------------------------------------------------
// The term syntax: a template token becomes a Template node whose parts are
// strings and terms. Each expression source is parsed as a one-literal query;
// a plain expression contributes its term, and an expression carrying `with`
// modifiers contributes its whole Expr literal (the evaluator applies the
// modifiers around that part only, as OPA does).

function parseTemplate(p, tok) {
  const parts = [];
  const withs = [];
  for (const part of tok.value.parts) {
    if (part.str !== undefined) {
      parts.push(part.str);
      withs.push(null);
      continue;
    }
    const src = part.src;
    if (src.trim() === '') p.fail('empty template-string expression');
    const body = parseQuery(src);
    if (body.length !== 1 || body[0].kind !== 'Expr') p.fail('expected an expression in template string');
    const literal = body[0];
    parts.push(literal.term);
    withs.push(literal.with.length > 0 ? literal.with : null);
  }
  return { kind: 'Template', text: p.text(tok), parts, withs, multiline: tok.value.multiline };
}

defineSyntax('term', 'template', parseTemplate);

// ---------------------------------------------------------------------------
// Evaluation

/** The text one evaluated part value stands as in the rendered string. */
function render(value) {
  return typeof value === 'string' ? value : textOf(value);
}

// setAtPath as core/eval.js's `with` writes it: `doc` with `value` at `path`.
function setAtPath(doc, path, value) {
  if (path.length === 0) return value;
  const [head, ...rest] = path;
  const pairs = isObject(doc) ? doc.entries().filter(([k]) => !equal(k, head)) : [];
  const child = isObject(doc) ? doc.get(head) : undefined;
  pairs.push([head, setAtPath(child, rest, value)]);
  return objectOf(pairs);
}

// The [value, env] pairs of a part that carries `with` modifiers: each
// modifier's value is evaluated in turn, the part's term is evaluated under
// the derived context, and the resulting bindings are carried back to the
// caller's context — core/eval.js's evalWith, narrowed to one term.
function* evalWithPart(term, mods, env) {
  function* apply(index, ctx, e) {
    if (index === mods.length) {
      for (const [v, e2] of evaluate(term, e.withContext(ctx))) yield [v, e2.withContext(env.ctx)];
      return;
    }
    const { target, value } = mods[index];
    for (const [v, e2] of evaluate(value, e)) {
      const path = target.path.map((seg) => (seg.kind === 'Scalar' ? seg.value : undefined));
      if (path.includes(undefined)) continue;
      let next;
      if (target.head.name === 'input') next = ctx.derive({ input: setAtPath(ctx.input, path, v) });
      else if (target.head.name === 'data') next = ctx.derive({ data: setAtPath(ctx.data, path, v) });
      else continue;
      yield* apply(index + 1, next, e2);
    }
  }
  yield* apply(0, env.ctx, env);
}

// The [value, env] pairs of one expression part.
function evalPart(part, mods, env) {
  if (mods !== null && mods !== undefined && mods.length > 0) return evalWithPart(part, mods, env);
  return evaluate(part, env);
}

function* evalParts(node, env, index, acc) {
  if (index === node.parts.length) {
    yield [acc, env];
    return;
  }
  const part = node.parts[index];
  if (typeof part === 'string') {
    yield* evalParts(node, env, index + 1, acc + part);
    return;
  }
  let any = false;
  try {
    for (const [value, e] of evalPart(part, node.withs?.[index] ?? null, env)) {
      any = true;
      yield* evalParts(node, e, index + 1, acc + render(value));
    }
  } catch (err) {
    // A builtin's failure inside a part is that part's undefinedness, as in
    // OPA: not strict, the error is set aside (the evaluator's own rule for
    // builtin errors) and the part renders as <undefined>; strict, it stops
    // the query as itself. Every other error passes straight through.
    const builtin = err instanceof RegoError
      && (err.code === CODES.evalType || err.code === CODES.evalBuiltin);
    if (!builtin) throw err;
    env.ctx.builtinErrors.push(err);
    if (env.ctx.strict) throw err;
    any = true;
    yield* evalParts(node, env, index + 1, `${acc}<undefined>`);
  }
  if (!any) yield* evalParts(node, env, index + 1, `${acc}<undefined>`);
}

function* evalTemplate(node, env) {
  yield* evalParts(node, env, 0, '');
}

defineNode('Template', evalTemplate);

// ---------------------------------------------------------------------------
// The builtin: a direct call's parts arrive evaluated, in one array; each
// renders exactly as a Template node's part does (an undefined part cannot
// arrive — the call itself would be undefined first).

function templateString(vals) {
  const parts = vals[0];
  if (!isArray(parts)) throw operandTypeError('internal.template_string', 1, parts, 'array');
  return parts.map(render).join('');
}

defineBuiltin('internal.template_string', { fn: templateString });
