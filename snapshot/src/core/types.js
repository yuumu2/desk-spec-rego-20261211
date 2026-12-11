// The type vocabulary of builtin declarations (DESIGN.md "The catalogue"): OPA's types package, written as text in
// core/catalogue.js and read here into type objects, which the type checker and call resolution use.
//
//   any  null  boolean  number  string        the scalar types; `any` is every value
//   any<T, U>                                 one of T, U
//   array[T]                                  an array of Ts
//   [T, U]                                    an array of exactly a T then a U
//   set[T]                                    a set of Ts
//   object[K: V]                              an object of K keys to V values
//   object{"k": T}  object{"k": T}[K: V]      an object with key "k" of type T (and other keys K to V)
//   (T, U) => R                               a declaration: the argument types, the result type
//
// A type object is {kind} with: kind 'any' and `of` (the union's members; [] for every value); 'null', 'boolean',
// 'number', 'string'; 'array' and `static` (an array of types, or null) and `dynamic` (a type, or null); 'set' and
// `of`; 'object' and `static` ([{key, value}] or null) and `dynamic` ({key, value} or null).

import { InternalError } from './errors.js';

const SCALARS = new Set(['null', 'boolean', 'number', 'string']);
const TOKEN = /\s*("(?:[^"\\]|\\.)*"|[A-Za-z_]+|=>|[<>[\](){},:])/y;

class TypeReader {
  constructor(text) {
    this.text = text;
    this.tokens = [];
    TOKEN.lastIndex = 0;
    while (TOKEN.lastIndex < text.trimEnd().length) {
      const m = TOKEN.exec(text);
      if (m === null) throw new InternalError(`bad type text: ${text}`);
      this.tokens.push(m[1]);
    }
    this.i = 0;
  }

  peek() {
    return this.tokens[this.i];
  }

  next() {
    return this.tokens[this.i++];
  }

  expect(tok) {
    if (this.next() !== tok) throw new InternalError(`bad type text, ${tok} expected: ${this.text}`);
  }

  list(close, item) {
    const out = [];
    if (this.peek() === close) {
      this.next();
      return out;
    }
    do out.push(item());
    while (this.peek() === ',' && this.next());
    this.expect(close);
    return out;
  }

  field() {
    const key = JSON.parse(this.next());
    this.expect(':');
    return { key, value: this.type() };
  }

  dynamicObject() {
    const key = this.type();
    this.expect(':');
    const value = this.type();
    this.expect(']');
    return { key, value };
  }

  object() {
    let fields = null;
    let dynamic = null;
    if (this.peek() === '{') {
      this.next();
      fields = this.list('}', () => this.field());
    }
    if (this.peek() === '[') {
      this.next();
      dynamic = this.dynamicObject();
    }
    return { kind: 'object', static: fields, dynamic };
  }

  type() {
    const tok = this.next();
    if (SCALARS.has(tok)) return { kind: tok };
    if (tok === '[') return { kind: 'array', static: this.list(']', () => this.type()), dynamic: null };
    if (tok === 'any') {
      if (this.peek() !== '<') return { kind: 'any', of: [] };
      this.next();
      return { kind: 'any', of: this.list('>', () => this.type()) };
    }
    if (tok === 'array' || tok === 'set') {
      this.expect('[');
      const of = this.type();
      this.expect(']');
      return tok === 'set' ? { kind: 'set', of } : { kind: 'array', static: null, dynamic: of };
    }
    if (tok === 'object') return this.object();
    throw new InternalError(`bad type text at ${tok}: ${this.text}`);
  }

  end() {
    if (this.i !== this.tokens.length) throw new InternalError(`bad type text, trailing ${this.peek()}: ${this.text}`);
  }
}

/** The type object of the type text `text`. */
export function parseType(text) {
  const r = new TypeReader(text);
  const t = r.type();
  r.end();
  return t;
}

/** The declaration {args, result} of the declaration text `text`, `(T, U) => R`. */
export function parseDecl(text) {
  const r = new TypeReader(text);
  r.expect('(');
  const args = r.list(')', () => r.type());
  r.expect('=>');
  const result = r.type();
  r.end();
  return { args, result };
}

/** The type text of the type object `t`: parseType(typeText(t)) is `t` again. */
export function typeText(t) {
  switch (t.kind) {
    case 'any':
      return t.of.length === 0 ? 'any' : `any<${t.of.map(typeText).join(', ')}>`;
    case 'array':
      return t.static !== null ? `[${t.static.map(typeText).join(', ')}]` : `array[${typeText(t.dynamic)}]`;
    case 'set':
      return `set[${typeText(t.of)}]`;
    case 'object': {
      const field = (f) => `${JSON.stringify(f.key)}: ${typeText(f.value)}`;
      const fields = t.static === null ? '' : `{${t.static.map(field).join(', ')}}`;
      const dynamic = t.dynamic === null ? '' : `[${typeText(t.dynamic.key)}: ${typeText(t.dynamic.value)}]`;
      return `object${fields}${dynamic}`;
    }
    default:
      return t.kind;
  }
}

/** The declaration text of {args, result}. */
export function declText(decl) {
  return `(${decl.args.map(typeText).join(', ')}) => ${typeText(decl.result)}`;
}
