// The ONE canonical encoder of spec-rego's case records. tools/run.mjs encodes what the working tree's rego() answers
// with it, and the expected side is encoded with it too, from what the pinned OPA v1.23.0 answers
// (`opa eval --format json`, its stdout read by opaRecordText), so the two sides of a case compare as text and as a
// digest (DESIGN.md "What a case compares"). A case's record, as canonical text, is exactly one of
//
//   {"r": "<result set text>"}                  a result: the canonical text of the result set (resultSetText), held
//                                               as a JSON string, so the tree's text is compared letter for letter
//   {"e": {"code": "<code>", "message": "<m>"}} an error OPA reports: its first error's code and message, locations
//                                               stripped (the tree's thrown RegoError's `code` and `message`)
//   {"e": {"code": "rego_parse_error"}}         a parse error: its code alone, as DESIGN.md "Errors" compares one
//
// and on the tree side only (tools/run.mjs) also {"i": "spec-rego: internal: <text>"}, {"t": true} and {"x": true},
// none of which an expected record ever is.
//
// THE CANONICAL TEXT of a JSON value (canonicalText): no spaces; object keys sorted by CODE POINT at every level (as
// DESIGN.md says, not by UTF-16 code units: U+FFFF sorts before U+1F600 here); arrays in order; strings as
// JSON.stringify writes them (a lone surrogate as its \uXXXX escape); a number read by parseExact as its exact text,
// as written (OPA writes numbers exactly: `1.0`, a 30-digit integer); a JavaScript number, finite only, as
// JSON.stringify writes it. THE RESULT SET's text (resultSetText) is OPA's `result` array, `[]` when OPA prints `{}`,
// each row `{"bindings": ..., "expressions": [{"text": ..., "value": ...}]}` with every expression's `location` left
// out (and `bindings` only where OPA writes it), each row in canonical text, the rows sorted by those texts in code
// point order and joined into one array.
//
// A record's digest is the sha256 (hex) of the UTF-8 bytes of its canonical text (digestOf, recordDigest). No
// dependencies but node's own crypto; nothing here recurses but parseExact, bounded by MAX_DEPTH.

import { createHash } from 'node:crypto';

/** The parse error's code: its message is never compared (DESIGN.md "Errors"). */
export const PARSE_ERROR = 'rego_parse_error';
/** The deepest nesting parseExact reads; DESIGN.md keeps every case within a few hundred levels. */
export const MAX_DEPTH = 10_000;

/** A JSON number kept as its exact text, as OPA reads and writes numbers. */
export class ExactNumber {
  constructor(text) {
    if (typeof text !== 'string' || !NUMBER_RE.test(text)) throw new TypeError(`canon: not a JSON number text: ${String(text).slice(0, 40)}`);
    this.text = text;
    Object.freeze(this);
  }
}

const NUMBER_RE = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;

/** -1, 0 or 1: `a` against `b` by code point (a lone surrogate counts as its own code unit). */
export function compareCodePoints(a, b) {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i);
    const y = b.codePointAt(j);
    if (x !== y) return x < y ? -1 : 1;
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  if (i < a.length) return 1;
  return j < b.length ? -1 : 0;
}

function plainObject(value) {
  const proto = Object.getPrototypeOf(value);
  return proto === null || Object.getPrototypeOf(proto) === null;
}

function kindOf(value) {
  if (value === undefined) return 'undefined';
  if (typeof value === 'object') return `an object of ${Object.prototype.toString.call(value)}`;
  return `a ${typeof value}`;
}

function scalarText(value) {
  if (value === null) return 'null';
  if (value instanceof ExactNumber) return value.text;
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'string':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError(`canon: not a JSON value: the number ${value}`);
      return JSON.stringify(value);
    default:
      return null;
  }
}

/** The canonical JSON text of a JSON value (the header); a TypeError for anything that is not one. */
export function canonicalText(value) {
  const parts = [];
  // Frames, popped last first: {v} a value to write, {text} text to emit as it is, {leave} a container whose members
  // are all out (it leaves the open set, which only ever holds the containers being written: a cycle meets one).
  const stack = [{ v: value }];
  const open = new Set();
  while (stack.length > 0) {
    const frame = stack.pop();
    if (frame.text !== undefined) {
      parts.push(frame.text);
      continue;
    }
    if (frame.leave !== undefined) {
      open.delete(frame.leave);
      continue;
    }
    const v = frame.v;
    const scalar = scalarText(v);
    if (scalar !== null) {
      parts.push(scalar);
      continue;
    }
    if (typeof v !== 'object') throw new TypeError(`canon: not a JSON value: ${kindOf(v)}`);
    if (open.has(v)) throw new TypeError('canon: not a JSON value: a cycle');
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i += 1) {
        if (!Object.hasOwn(v, i)) throw new TypeError(`canon: not a JSON value: an array with a hole at ${i}`);
      }
      open.add(v);
      parts.push('[');
      stack.push({ leave: v }, { text: ']' });
      for (let i = v.length - 1; i >= 0; i -= 1) {
        stack.push({ v: v[i] });
        if (i > 0) stack.push({ text: ',' });
      }
      continue;
    }
    if (!plainObject(v)) throw new TypeError(`canon: not a JSON value: ${kindOf(v)}`);
    const keys = Object.keys(v).sort(compareCodePoints);
    open.add(v);
    parts.push('{');
    stack.push({ leave: v }, { text: '}' });
    for (let i = keys.length - 1; i >= 0; i -= 1) {
      stack.push({ v: v[keys[i]] }, { text: `${JSON.stringify(keys[i])}:` });
      if (i > 0) stack.push({ text: ',' });
    }
  }
  return parts.join('');
}

// ---------------------------------------------------------------------------------------------------------------------
// An exact JSON reader: RFC 8259 text, numbers kept as ExactNumber, objects with a null prototype, a key twice refused.

const WS = new Set([' ', '\t', '\n', '\r']);
const ESCAPES = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
const NUMBER_AT = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;

class Reader {
  constructor(text) {
    this.text = text;
    this.i = 0;
  }

  fail(why) {
    throw new SyntaxError(`canon: not JSON text at offset ${this.i}: ${why}`);
  }

  skip() {
    while (this.i < this.text.length && WS.has(this.text[this.i])) this.i += 1;
  }

  literal(word, value) {
    if (this.text.startsWith(word, this.i)) {
      this.i += word.length;
      return value;
    }
    return this.fail('an unknown literal');
  }

  number() {
    NUMBER_AT.lastIndex = this.i;
    const m = NUMBER_AT.exec(this.text);
    if (m === null) this.fail('a bad number');
    this.i += m[0].length;
    return new ExactNumber(m[0]);
  }

  string() {
    this.i += 1;
    let out = '';
    for (;;) {
      if (this.i >= this.text.length) this.fail('an unterminated string');
      const ch = this.text[this.i];
      if (ch === '"') break;
      if (ch < ' ') this.fail('a control character in a string');
      if (ch !== '\\') {
        out += ch;
        this.i += 1;
        continue;
      }
      const e = this.text[this.i + 1];
      if (e === 'u') {
        const hex = this.text.slice(this.i + 2, this.i + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) this.fail('a bad \\u escape');
        out += String.fromCharCode(parseInt(hex, 16));
        this.i += 6;
      } else if (Object.hasOwn(ESCAPES, e)) {
        out += ESCAPES[e];
        this.i += 2;
      } else {
        this.fail('a bad escape');
      }
    }
    this.i += 1;
    return out;
  }

  value(depth) {
    if (depth > MAX_DEPTH) this.fail(`nesting past ${MAX_DEPTH} levels`);
    this.skip();
    const ch = this.text[this.i];
    if (ch === '{') return this.object(depth);
    if (ch === '[') return this.array(depth);
    if (ch === '"') return this.string();
    if (ch === 't') return this.literal('true', true);
    if (ch === 'f') return this.literal('false', false);
    if (ch === 'n') return this.literal('null', null);
    if (ch === '-' || (ch >= '0' && ch <= '9')) return this.number();
    return this.fail(ch === undefined ? 'the text ends early' : 'an unexpected character');
  }

  array(depth) {
    this.i += 1;
    const out = [];
    this.skip();
    if (this.text[this.i] === ']') {
      this.i += 1;
      return out;
    }
    for (;;) {
      out.push(this.value(depth + 1));
      this.skip();
      const ch = this.text[this.i++];
      if (ch === ']') return out;
      if (ch !== ',') this.fail('an array without its comma or bracket');
    }
  }

  object(depth) {
    this.i += 1;
    const out = Object.create(null);
    this.skip();
    if (this.text[this.i] === '}') {
      this.i += 1;
      return out;
    }
    for (;;) {
      this.skip();
      if (this.text[this.i] !== '"') this.fail('an object key that is not a string');
      const key = this.string();
      if (Object.hasOwn(out, key)) this.fail(`the key ${JSON.stringify(key.slice(0, 40))} twice`);
      this.skip();
      if (this.text[this.i++] !== ':') this.fail('an object key without its colon');
      out[key] = this.value(depth + 1);
      this.skip();
      const ch = this.text[this.i++];
      if (ch === '}') return out;
      if (ch !== ',') this.fail('an object without its comma or brace');
    }
  }
}

/** The JSON value of `text`, numbers as ExactNumber; a SyntaxError for text that is not one JSON value. */
export function parseExact(text) {
  if (typeof text !== 'string') throw new TypeError('canon: parseExact reads a string');
  const r = new Reader(text);
  const value = r.value(0);
  r.skip();
  if (r.i !== text.length) r.fail('text after the value');
  return value;
}

// ---------------------------------------------------------------------------------------------------------------------
// Records.

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof ExactNumber);
const ROW_KEYS = new Set(['bindings', 'expressions']);
const EXPRESSION_KEYS = new Set(['location', 'text', 'value']);

/** One row of OPA's result in its canonical text: each expression's `location` left out. Throws on a row off shape. */
export function rowText(row) {
  if (!isObject(row) || !Array.isArray(row.expressions)) throw new TypeError('canon: a result row holds no expressions');
  const stray = Object.keys(row).find((k) => !ROW_KEYS.has(k));
  if (stray !== undefined) throw new TypeError(`canon: a result row holds ${JSON.stringify(stray)}`);
  if (Object.hasOwn(row, 'bindings') && !isObject(row.bindings)) throw new TypeError("canon: a result row's bindings are no object");
  const expressions = row.expressions.map((e) => {
    if (!isObject(e) || !Object.hasOwn(e, 'value') || typeof e.text !== 'string') throw new TypeError('canon: an expression is not {value, text}');
    const extra = Object.keys(e).find((k) => !EXPRESSION_KEYS.has(k));
    if (extra !== undefined) throw new TypeError(`canon: an expression holds ${JSON.stringify(extra)}`);
    return { text: e.text, value: e.value };
  });
  return canonicalText(Object.hasOwn(row, 'bindings') ? { bindings: row.bindings, expressions } : { expressions });
}

/** The canonical text of a result set: `rows` (OPA's `result` array, read by parseExact) each in rowText, sorted. */
export function resultSetText(rows) {
  if (!Array.isArray(rows)) throw new TypeError('canon: a result set is an array of rows');
  return `[${rows.map(rowText).sort(compareCodePoints).join(',')}]`;
}

/** The record text of a result whose result set's text is `text` (a string, compared letter for letter). */
export function resultRecordText(text) {
  return canonicalText({ r: text });
}

/** The record text of an error OPA reports: its code and message, the code alone for a parse error. */
export function errorRecordText(code, message) {
  if (typeof code !== 'string' || code.length === 0) throw new TypeError('canon: an error record needs a code');
  if (code === PARSE_ERROR) return canonicalText({ e: { code } });
  if (typeof message !== 'string') throw new TypeError('canon: an error record needs a message');
  return canonicalText({ e: { code, message } });
}

/**
 * The record text of OPA's `opa eval --format json` stdout: `{"errors": [...]}` the first error's record (its `location`
 * and `details` left out), `{"result": [rows]}` or `{}` a result. Throws on output of any other shape: the house's
 * oracle refuses the case rather than guess.
 */
export function opaRecordText(stdout) {
  const out = parseExact(stdout);
  if (!isObject(out)) throw new TypeError("canon: OPA's output is no object");
  const keys = Object.keys(out);
  if (keys.length === 1 && keys[0] === 'errors') {
    const first = Array.isArray(out.errors) ? out.errors[0] : undefined;
    if (!isObject(first)) throw new TypeError("canon: OPA's errors hold no error");
    return errorRecordText(first.code, first.message);
  }
  if (keys.length === 0) return resultRecordText('[]');
  if (keys.length === 1 && keys[0] === 'result') return resultRecordText(resultSetText(out.result));
  throw new TypeError(`canon: OPA's output holds ${keys.map((k) => JSON.stringify(k)).join(', ')}, not a result or errors`);
}

/** sha256 (hex) of the UTF-8 bytes of a record's canonical text. */
export function digestOf(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** sha256 (hex) of the UTF-8 bytes of a record value's canonical text. */
export function recordDigest(record) {
  return digestOf(canonicalText(record));
}
