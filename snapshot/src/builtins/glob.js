// L079-glob: glob.match with delimiters (gobwas/glob semantics), glob.quote_meta. Its row is in DESIGN.md
// "Leaves".
//
// glob.match is OPA v1.23.0's builtin (v1/topdown/glob.go) over gobwas/glob v1.1.0's Compile: the pattern
// operand is a string, the delimiters operand is null (no delimiters) or an array of single-rune strings
// (an empty array means the single default delimiter '.'), and the value operand is the string to test.
// The pattern language: '*' matches any run of non-delimiter characters, '**' any run at all, '?' exactly
// one non-delimiter character, '[...]' one character of a set or of a lo-hi range (a leading '!' negates;
// '^', '-' away from a range, and ']' escaped are literals; the class never consults the delimiters), and
// '{a,b,...}' one of its alternatives (alternatives nest, may be empty, and ',' and '}' are literals
// outside a group). A backslash quotes the next character literally anywhere, and a trailing backslash is
// a syntax error. Malformed patterns are OPA's builtin errors in gobwas's words, measured against the real
// OPA v1.23.0 binary: 'glob: syntax error at <byte offset>: <reason>' with reasons 'unexpected end of
// input', 'could not parse range', 'expected close range character', 'range hi character is less than lo',
// 'unclosed `{`' and 'trailing backslash'. glob.quote_meta backslash-escapes exactly the meta characters
// '*', '?', '\', '[', ']', '{' and '}'.

import { CODES, regoError } from '../core/errors.js';
import { builtinError, operandElementError, operandOf, operandTypeError } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { isArray } from '../core/value.js';

const MATCH = 'glob.match';
const QUOTE = 'glob.quote_meta';

// ---------------------------------------------------------------------------
// The pattern as runes. The lexer below is gobwas/glob v1.1.0's syntax lexer
// and parser (syntax/lexer.go, parse.go) transliterated: positions in syntax
// errors are byte offsets into the pattern's UTF-8 encoding, so each rune
// carries its byte width. A lone surrogate has no UTF-8 encoding; Go's
// decoder meets its three-byte CESU-8 form and reports it, so it is carried
// as an invalid rune of width 3 that the lexer refuses.

function patternRunes(source) {
  const runes = [];
  for (let i = 0; i < source.length; i += 1) {
    const unit = source.charCodeAt(i);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = i + 1 < source.length ? source.charCodeAt(i + 1) : 0;
      if (next >= 0xdc00 && next <= 0xdfff) {
        runes.push({ cp: source.codePointAt(i), text: source.slice(i, i + 2), bytes: 4, invalid: false });
        i += 1;
      } else {
        runes.push({ cp: unit, text: source[i], bytes: 3, invalid: true });
      }
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      runes.push({ cp: unit, text: source[i], bytes: 3, invalid: true });
    } else {
      runes.push({ cp: unit, text: source[i], bytes: unit < 0x80 ? 1 : unit < 0x800 ? 2 : 3, invalid: false });
    }
  }
  return runes;
}

const CP = {
  any: 0x2a, comma: 0x2c, single: 0x3f, escape: 0x5c, rangeOpen: 0x5b, rangeClose: 0x5d,
  termsOpen: 0x7b, termsClose: 0x7d, rangeNot: 0x21, rangeBetween: 0x2d,
};
const TEXT_BREAKERS = new Set([CP.single, CP.any, CP.rangeOpen, CP.termsOpen]);
const TERMS_BREAKERS = new Set([...TEXT_BREAKERS, CP.termsClose, CP.comma]);
const RANGE_TEXT_BREAKERS = new Set([CP.rangeClose]);

class Lexer {
  constructor(source) {
    this.runes = patternRunes(source);
    this.byteOffsets = [0];
    for (const r of this.runes) this.byteOffsets.push(this.byteOffsets.at(-1) + r.bytes);
    this.pos = 0;
    this.err = null;
    this.tokens = [];
    this.termsLevel = 0;
    this.lastRune = null;
    this.lastSize = 0;
    this.hasRune = false;
  }

  /** The byte offset the lexer stopped at: right after the most recently returned token. */
  offset() {
    return this.byteOffsets[this.pos];
  }

  errorf(message) {
    this.err = message;
  }

  peek() {
    if (this.pos >= this.runes.length) return [null, 0];
    const r = this.runes[this.pos];
    if (r.invalid) {
      this.errorf('invalid UTF-8 sequence');
      return [null, 0];
    }
    return [r, 1];
  }

  read() {
    if (this.hasRune) {
      this.hasRune = false;
      this.pos += this.lastSize;
      return this.lastRune;
    }
    const [r, size] = this.peek();
    this.pos += size;
    this.lastRune = r;
    this.lastSize = size;
    return r;
  }

  unread() {
    if (this.hasRune) {
      this.errorf('could not unread rune');
      return;
    }
    this.pos -= this.lastSize;
    this.hasRune = true;
  }

  next() {
    if (this.err !== null) return { type: 'error', data: this.err };
    if (this.tokens.length > 0) return this.tokens.shift();
    this.fetchItem();
    return this.next();
  }

  fetchItem() {
    const r = this.read();
    if (r === null) {
      this.tokens.push({ type: 'eof', data: '' });
      return;
    }
    if (r.cp === CP.termsOpen) {
      this.termsLevel += 1;
      this.tokens.push({ type: 'termsOpen', data: '{' });
      return;
    }
    if (r.cp === CP.comma && this.termsLevel > 0) {
      this.tokens.push({ type: 'termSeparator', data: ',' });
      return;
    }
    if (r.cp === CP.termsClose && this.termsLevel > 0) {
      this.tokens.push({ type: 'termsClose', data: '}' });
      this.termsLevel -= 1;
      return;
    }
    if (r.cp === CP.rangeOpen) {
      this.tokens.push({ type: 'rangeOpen', data: '[' });
      this.fetchRange();
      return;
    }
    if (r.cp === CP.single) {
      this.tokens.push({ type: 'single', data: '?' });
      return;
    }
    if (r.cp === CP.any) {
      const nextRune = this.read();
      if (nextRune !== null && nextRune.cp === CP.any) {
        this.tokens.push({ type: 'super', data: '**' });
      } else {
        this.unread();
        this.tokens.push({ type: 'any', data: '*' });
      }
      return;
    }
    this.unread();
    this.fetchText(this.termsLevel > 0 ? TERMS_BREAKERS : TEXT_BREAKERS);
  }

  fetchRange() {
    let wantHi = false;
    let wantClose = false;
    let seenNot = false;
    for (;;) {
      const r = this.read();
      if (r === null) {
        this.errorf('unexpected end of input');
        return;
      }
      if (wantClose) {
        if (r.cp !== CP.rangeClose) this.errorf('expected close range character');
        else this.tokens.push({ type: 'rangeClose', data: ']' });
        return;
      }
      if (wantHi) {
        this.tokens.push({ type: 'rangeHi', data: r.text });
        wantClose = true;
        continue;
      }
      if (!seenNot && r.cp === CP.rangeNot) {
        this.tokens.push({ type: 'not', data: '!' });
        seenNot = true;
        continue;
      }
      const [n, w] = this.peek();
      if (n !== null && n.cp === CP.rangeBetween) {
        this.pos += w;
        this.tokens.push({ type: 'rangeLo', data: r.text });
        this.tokens.push({ type: 'rangeBetween', data: '-' });
        wantHi = true;
        continue;
      }
      this.unread();
      this.fetchText(RANGE_TEXT_BREAKERS);
      wantClose = true;
    }
  }

  fetchText(breakers) {
    const data = [];
    let escaped = false;
    for (;;) {
      const r = this.read();
      if (r === null) {
        if (escaped) this.errorf('trailing backslash');
        break;
      }
      if (!escaped) {
        if (r.cp === CP.escape) {
          escaped = true;
          continue;
        }
        if (breakers.has(r.cp)) {
          this.unread();
          break;
        }
      }
      escaped = false;
      data.push(r);
    }
    if (data.length > 0) this.tokens.push({ type: 'text', data: data.map((r) => r.text).join('') });
  }
}

// ---------------------------------------------------------------------------
// The parser: a stack of matchers with the two brace operators, as in
// gobwas's parse.go. A matcher is one of:
//   {kind: 'void'}                       matches the empty string
//   {kind: 'text', runes}                a literal run of code points
//   {kind: 'single', sep}                one character outside sep
//   {kind: 'star', sep}                  any run of characters outside sep;
//                                        sep null is '**', crossing all
//   {kind: 'range', lo, hi, not}         one character in (or out of) lo..hi
//   {kind: 'set', chars, not}            one character in (or out of) chars
//   {kind: 'multi', items}               a sequence
//   {kind: 'alt', items}                 one of the alternatives

class SyntaxProblem extends Error {
  constructor(offset, reason) {
    super(reason);
    this.offset = offset;
    this.reason = reason;
  }
}

const codePointsOf = (s) => [...s].map((c) => c.codePointAt(0));

function tokenText(token) {
  return `${token.type}<${JSON.stringify(token.data)}>`;
}

function parseRange(lex) {
  let not = false;
  let lo = -1;
  let hi = -1;
  let chars = null;
  for (;;) {
    const token = lex.next();
    if (token.type === 'eof') throw new SyntaxProblem(lex.offset(), 'unclosed `[`');
    if (token.type === 'error') throw new SyntaxProblem(lex.offset(), token.data);
    if (token.type === 'not') {
      not = true;
    } else if (token.type === 'rangeLo') {
      const rs = codePointsOf(token.data);
      if (rs.length !== 1) throw new SyntaxProblem(lex.offset(), 'unexpected length of range lo character');
      lo = rs[0];
    } else if (token.type === 'rangeBetween') {
      // The '-' between lo and hi: nothing to do.
    } else if (token.type === 'rangeHi') {
      const rs = codePointsOf(token.data);
      if (rs.length !== 1) throw new SyntaxProblem(lex.offset(), 'unexpected length of range hi character');
      hi = rs[0];
      if (hi < lo) throw new SyntaxProblem(lex.offset(), 'range hi character is less than lo');
    } else if (token.type === 'text') {
      chars = new Set(codePointsOf(token.data));
    } else if (token.type === 'rangeClose') {
      const isRange = lo >= 0 && hi >= 0;
      const isChars = chars !== null;
      if (isChars === isRange) throw new SyntaxProblem(lex.offset(), 'could not parse range');
      return isRange ? { kind: 'range', lo, hi, not } : { kind: 'set', chars, not };
    } else {
      throw new SyntaxProblem(lex.offset(), `unexpected token ${tokenText(token)}`);
    }
  }
}

function compilePattern(source, separators) {
  const lex = new Lexer(source);
  const stack = [];
  const operators = [];
  for (;;) {
    const token = lex.next();
    if (token.type === 'eof') break;
    if (token.type === 'error') throw new SyntaxProblem(lex.offset(), token.data);
    if (token.type === 'single') {
      stack.push({ kind: 'single', sep: separators });
    } else if (token.type === 'text') {
      stack.push({ kind: 'text', runes: codePointsOf(token.data) });
    } else if (token.type === 'rangeOpen') {
      stack.push(parseRange(lex));
    } else if (token.type === 'any') {
      stack.push({ kind: 'star', sep: separators });
    } else if (token.type === 'super') {
      stack.push({ kind: 'star', sep: null });
    } else if (token.type === 'termsOpen') {
      operators.push({ kind: 'terms', index: stack.length }, { kind: 'list', index: stack.length });
    } else if (token.type === 'termSeparator') {
      const k = operators.length - 1;
      if (k < 0) throw new SyntaxProblem(lex.offset(), 'unexpected `,`');
      const x = operators[k];
      if (x.kind === 'list') operators.length = k;
      const i = x.index;
      if (i === stack.length) stack.push({ kind: 'void' });
      else {
        stack[i] = { kind: 'multi', items: stack.slice(i) };
        stack.length = i + 1;
      }
      operators.push({ kind: 'list', index: stack.length });
    } else if (token.type === 'termsClose') {
      for (;;) {
        const k = operators.length - 1;
        if (k < 0) throw new SyntaxProblem(lex.offset(), 'unexpected `}`');
        const x = operators[k];
        operators.length = k;
        const i = x.index;
        const m = x.kind === 'terms'
          ? { kind: 'alt', items: stack.slice(i) }
          : { kind: 'multi', items: stack.slice(i) };
        if (i === stack.length) stack.push(m);
        else {
          stack.length = i + 1;
          stack[i] = m;
        }
        if (x.kind === 'terms') break;
      }
    } else {
      throw new SyntaxProblem(lex.offset(), `unexpected token ${tokenText(token)}`);
    }
  }
  if (operators.length !== 0) throw new SyntaxProblem(lex.offset(), 'unclosed `{`');
  return { kind: 'multi', items: stack };
}

// ---------------------------------------------------------------------------
// Matching: the set of end positions a matcher can reach from a position.
// gobwas simplifies and specializes its tree before matching; both rewrites
// preserve exactly this reachability, so the raw tree is matched directly.

function matchEnds(node, runes, pos, out) {
  if (node.kind === 'void') {
    out.add(pos);
  } else if (node.kind === 'text') {
    const t = node.runes;
    if (pos + t.length <= runes.length && t.every((cp, j) => runes[pos + j] === cp)) out.add(pos + t.length);
  } else if (node.kind === 'single') {
    if (pos < runes.length && !node.sep.has(runes[pos])) out.add(pos + 1);
  } else if (node.kind === 'range') {
    if (pos < runes.length) {
      const inside = node.lo <= runes[pos] && runes[pos] <= node.hi;
      if (inside !== node.not) out.add(pos + 1);
    }
  } else if (node.kind === 'set') {
    if (pos < runes.length && node.chars.has(runes[pos]) !== node.not) out.add(pos + 1);
  } else if (node.kind === 'star') {
    out.add(pos);
    let p = pos;
    while (p < runes.length && (node.sep === null || !node.sep.has(runes[p]))) {
      p += 1;
      out.add(p);
    }
  } else if (node.kind === 'multi') {
    let current = new Set([pos]);
    for (const child of node.items) {
      const next = new Set();
      for (const p of current) matchEnds(child, runes, p, next);
      current = next;
      if (current.size === 0) break;
    }
    for (const p of current) out.add(p);
  } else if (node.kind === 'alt') {
    for (const child of node.items) matchEnds(child, runes, pos, out);
  }
}

// ---------------------------------------------------------------------------
// The builtins, in OPA's check order: pattern, delimiters, value, compile.

function globMatch(pattern, delimiters, value) {
  operandOf(MATCH, 1, pattern, 'string');
  let separators;
  if (delimiters === null) {
    separators = new Set();
  } else if (isArray(delimiters)) {
    separators = new Set();
    for (const element of delimiters) {
      if (typeof element !== 'string') throw operandElementError(MATCH, 2, delimiters, element, 'string');
      const rs = codePointsOf(element);
      if (rs.length !== 1) {
        throw regoError(CODES.evalType, `${MATCH}: operand 2 must be array of runes but got array containing string`);
      }
      separators.add(rs[0]);
    }
    if (delimiters.length === 0) separators.add(0x2e); // OPA's dotDelimiters for an empty array
  } else {
    throw operandTypeError(MATCH, 2, delimiters, 'array', 'null');
  }
  operandOf(MATCH, 3, value, 'string');
  let root;
  try {
    root = compilePattern(pattern, separators);
  } catch (error) {
    if (error instanceof SyntaxProblem) {
      throw builtinError(MATCH, `glob: syntax error at ${error.offset}: ${error.reason}`);
    }
    throw error;
  }
  const runes = codePointsOf(value);
  const ends = new Set();
  matchEnds(root, runes, 0, ends);
  return ends.has(runes.length);
}

const META = new Set([CP.any, CP.single, CP.escape, CP.rangeOpen, CP.rangeClose, CP.termsOpen, CP.termsClose]);

function quoteMeta(s) {
  operandOf(QUOTE, 1, s, 'string');
  let out = '';
  for (const ch of s) {
    if (META.has(ch.codePointAt(0))) out += '\\';
    out += ch;
  }
  return out;
}

defineBuiltin('glob.match', { fn: ([pattern, delimiters, value]) => globMatch(pattern, delimiters, value) });
defineBuiltin('glob.quote_meta', { fn: ([s]) => quoteMeta(s) });
