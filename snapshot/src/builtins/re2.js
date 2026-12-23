// L073-re2: The RE2 engine, Go's regexp syntax and leftmost-first matching, regex.match,
// regex.is_valid. Its row is in DESIGN.md "Leaves".
//
// A from-scratch RE2-style engine in plain JS, measured against the real OPA v1.23.0 binary
// (Go 1.27's regexp/syntax + regexp, i.e. what OPA's regex builtins call):
//
//   - The parser is a transliteration of Go's regexp/syntax parser: the same grammar
//     (Perl classes \d \D \s \S \w \W with Go's ASCII definitions — \s is [\t\n\f\r ],
//     no \v — POSIX classes [[:alpha:]] and negated [[:^alpha:]], \p/\P Unicode classes,
//     \Q...\E quoting, octal escapes with Go's rule that a lone \1..\7 is not an escape,
//     (?P<name>...) and (?<name>...) named groups, (?flags), (?flags:...), (?:...),
//     counted repetition capped at 1000) and the same error strings, in Go's format
//     `error parsing regexp: <code>: `<expr>`` with Go's choice of <expr> for each failure.
//     Go's regexp.Compile does NOT enable the x flag: (?x) is an invalid-Perl-syntax error.
//   - The matcher is a Pike VM (priority thread list with capture registers), which is the
//     simulation Go's regexp itself runs: linear time, leftmost-first submatch semantics —
//     at the leftmost start position, the thread order fixed by greedy/lazy preference
//     decides the match and its captures, exactly like Go's FindStringSubmatch.
//   - compileRegex(pattern) returns the compiled program {exec(text, from)}: exec searches
//     `text` from code-unit index `from` (default 0) and returns null, or
//     {index, end, match, groups, names} where groups[i] is null (the group did not take
//     part) or {start, end, text} in code-unit indices (group 0 is the whole match) and
//     names maps each group name to its group object or null. A bad pattern throws a
//     RegoError (eval_builtin_error) whose message is Go's parse message.
//   - regex.match(pattern, value): both operands must be strings (eval_type_error in
//     OPA's words); a bad pattern is eval_builtin_error `regex.match: error parsing
//     regexp: ...`. regex.is_valid(pattern) never raises: false for a non-string operand
//     and for a bad pattern, true otherwise (all measured, strict mode included).
//
// Text is matched rune by rune (Unicode code points); a lone surrogate in the text or the
// pattern stands as a rune of its own code-unit value. Positions in exec results are
// JS string (code-unit) indices.

import { CODES, regoError } from '../core/errors.js';
import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

const MATCH = 'regex.match';
const IS_VALID = 'regex.is_valid';

// ---------------------------------------------------------------------------
// Runes

/** Decode a JS string into runes: [{cp, start, end}] with code-unit offsets. */
function toRunes(text) {
  const runes = [];
  for (let i = 0; i < text.length;) {
    const cp = text.codePointAt(i);
    const width = cp > 0xffff ? 2 : 1;
    runes.push({ cp, start: i, end: i + width });
    i += width;
  }
  return runes;
}

// ---------------------------------------------------------------------------
// Case folding (Go's unicode.SimpleFold orbits)

const FOLD_EXTRA = new Map();
{
  const cycles = [
    [0x004b, 0x006b, 0x212a], // K k K(kelvin)
    [0x0053, 0x0073, 0x017f], // S s ſ
    [0x03a3, 0x03c3, 0x03c2], // Σ σ ς
    [0x039c, 0x03bc, 0x00b5], // Μ μ µ
    [0x00ff, 0x0178], // ÿ Ÿ
    [0x01c4, 0x01c5, 0x01c6], // Ǆ ǅ ǆ
    [0x01c7, 0x01c8, 0x01cc], // Ǉ ǈ ǌ
    [0x01ca, 0x01cb, 0x01cc + 0], // Ǌ ǋ ǌ-family titlecase set
    [0x01f1, 0x01f2, 0x01f3], // Ǳ ǲ ǳ
    [0x0398, 0x03b8, 0x03d1], // Θ θ ϑ
    [0x03a6, 0x03c6, 0x03d5], // Φ φ ϕ
    [0x03a0, 0x03c0, 0x03d6], // Π π ϖ
    [0x0392, 0x03b2, 0x03d0], // Β β ϐ
    [0x0395, 0x03b5, 0x03f5], // Ε ε ϵ
    [0x039a, 0x03ba, 0x03f0], // Κ κ ϰ
    [0x03a1, 0x03c1, 0x03f1], // Ρ ρ ϱ
    [0x00c5, 0x00e5, 0x212b], // Å å Å
  ];
  for (const cycle of cycles) {
    if (!cycle.length) continue;
    for (const cp of cycle) FOLD_EXTRA.set(cp, new Set(cycle));
  }
}

/** The SimpleFold orbit of a code point, as a Set of code points (usually a singleton). */
const foldOrbitCache = new Map();
function foldOrbit(cp) {
  let orbit = foldOrbitCache.get(cp);
  if (orbit !== undefined) return orbit;
  orbit = new Set([cp]);
  const queue = [cp];
  while (queue.length) {
    const c = queue.pop();
    const ch = String.fromCodePoint(c);
    for (const mapped of [ch.toLowerCase(), ch.toUpperCase()]) {
      if ([...mapped].length === 1) {
        const m = mapped.codePointAt(0);
        if (!orbit.has(m)) { orbit.add(m); queue.push(m); }
      }
    }
    const extra = FOLD_EXTRA.get(c);
    if (extra) for (const m of extra) if (!orbit.has(m)) { orbit.add(m); queue.push(m); }
  }
  foldOrbitCache.set(cp, orbit);
  return orbit;
}
const foldEq = (a, b) => a === b || foldOrbit(a).has(b);

// ---------------------------------------------------------------------------
// Character sets: a predicate over code points, built from ranges + predicates

function rangePred(ranges) {
  const sorted = [...ranges].sort((x, y) => x[0] - y[0]);
  return (cp) => {
    let lo = 0, hi = sorted.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cp < sorted[mid][0]) hi = mid - 1;
      else if (cp > sorted[mid][1]) lo = mid + 1;
      else return true;
    }
    return false;
  };
}

/** A class: base ranges/predicates, optional negation, optional case folding. */
function makeClass(ranges, preds, negate, fold) {
  const base = rangePred(ranges);
  const test = (cp) => {
    let hit = base(cp) || preds.some((p) => p(cp));
    if (!hit && fold) {
      for (const m of foldOrbit(cp)) {
        if (m !== cp && (base(m) || preds.some((p) => p(m)))) { hit = true; break; }
      }
    }
    return negate ? !hit : hit;
  };
  return test;
}

const isWordCp = (cp) => (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5a)
  || (cp >= 0x61 && cp <= 0x7a) || cp === 0x5f;
const PERL_RANGES = {
  d: [[0x30, 0x39]],
  s: [[0x09, 0x0a], [0x0c, 0x0d], [0x20, 0x20]], // Go: [\t\n\f\r ]
  w: [[0x30, 0x39], [0x41, 0x5a], [0x5f, 0x5f], [0x61, 0x7a]],
};
const POSIX = {
  alnum: [[0x30, 0x39], [0x41, 0x5a], [0x61, 0x7a]],
  alpha: [[0x41, 0x5a], [0x61, 0x7a]],
  ascii: [[0x00, 0x7f]],
  blank: [[0x09, 0x09], [0x20, 0x20]],
  cntrl: [[0x00, 0x1f], [0x7f, 0x7f]],
  digit: [[0x30, 0x39]],
  graph: [[0x21, 0x7e]],
  lower: [[0x61, 0x7a]],
  print: [[0x20, 0x7e]],
  punct: [[0x21, 0x2f], [0x3a, 0x40], [0x5b, 0x60], [0x7b, 0x7e]],
  space: [[0x09, 0x0d], [0x20, 0x20]],
  upper: [[0x41, 0x5a]],
  word: PERL_RANGES.w,
  xdigit: [[0x30, 0x39], [0x41, 0x46], [0x61, 0x66]],
};

// ---------------------------------------------------------------------------
// \p Unicode classes, via the host JS engine's Unicode property data

const GO_CATEGORIES = new Set(('C Cc Cf Cn Co Cs L Ll Lm Lo Lt Lu M Mc Me Mn N Nd Nl No '
  + 'P Pc Pd Pe Pf Pi Po Ps S Sc Sk Sm So Z Zl Zp Zs').split(' '));
const GO_SCRIPTS = new Set(('Adlam Ahom Anatolian_Hieroglyphs Arabic Armenian Avestan Balinese Bamum '
  + 'Bassa_Vah Batak Bengali Bhaiksuki Bopomofo Brahmi Braille Buginese Buhid Byzantine_Musical_Notation '
  + 'Canadian_Aboriginal Carian Caucasian_Albanian Chakma Cham Cherokee Chorasmian Common Coptic Cuneiform '
  + 'Cypriot Cyrillic Deseret Devanagari Dingbats Duployan Egyptian_Hieroglyphs Elbasan Elymaic Ethiopic '
  + 'Geometric_Shapes Georgian Glagolitic Gothic Grantha Greek Gujarati Gunjala_Gondi Gurumukhi Han '
  + 'Hangul Hanifi_Rohingya Hanunoo Hatran Hebrew Hiragana Imperial_Aramaic Inherited Inscriptional_Pahlavi '
  + 'Inscriptional_Parthian Javanese Kaithi Kannada Katakana Kayah_Li Kharoshthi Khitan_Small_Script Khmer '
  + 'Khojki Khudawadi Lao Latin Lepcha Limbu Linear_A Linear_B Lisu Lycian Lydian Mahajani Malayalam Mandaic '
  + 'Manichaean Marchen Masaram_Gondi Math Mayan_Numerals Medefaidrin Meetei_Mayek Mende_Kikakui Meroitic_Cursive '
  + 'Meroitic_Hieroglyphs Miao Modi Mongolian Mro Munda Musical Myanmar Nag_Mundari Nandinagari New_Tai_Lue '
  + 'Newa Nko Nushu Ogham Ol_Chiki Old_Hungarian Old_Italic Old_North_Arabian Old_Permic Old_Persian '
  + 'Old_South_Arabian Old_Turkic Old_Uyghur Oriya Osage Osmanya Pahawh_Hmong Palmyrene Pau_Cin_Hau '
  + 'Phags_Pa Phoenician Psalter_Pahlavi Rejang Runic Samaritan Saurashtra Sharada Shavian Siddham '
  + 'SignWriting Sinhala Sogdian Sora_Sompeng Soyombo Sundanese Syloti_Nagri Symbols Syriac Tagalog '
  + 'Tagbanwa Tai_Le Tai_Tham Tai_Viet Takri Tamil Tangsa Tangut Telugu Thaana Thai Tibetan Tifinagh '
  + 'Tirhuta Todhri Toto Unknown Vai Vithkuqi Wancho Warang_Citi Yi Zanabazar_Square Znamenny_Musical_Notation').split(' '));
const GO_PROPERTIES = new Set(('ASCII_Hex_Digit Alphabetic Any Assigned Bidi_Control Bidi_Mirrored '
  + 'Case_Ignorable Cased Changes_When_Casefolded Changes_When_Casemapped Changes_When_Lowercased '
  + 'Changes_When_NFKC_Casefolded Changes_When_Titlecased Changes_When_Uppercased Dash '
  + 'Default_Ignorable_Code_Point Deprecated Diacritic Emoji Emoji_Component Emoji_Modifier '
  + 'Emoji_Modifier_Base Emoji_Presentation Extended_Pictographic Extender Grapheme_Base Grapheme_Extend '
  + 'Hex_Digit ID_Continue ID_Start Ideographic IDS_Binary_Operator IDS_Trinary_Operator Join_Control '
  + 'Logical_Order_Exception Lowercase Math Noncharacter_Code_Point Pattern_Syntax Pattern_White_Space '
  + 'Quotation_Mark Radical Regional_Indicator Sentence_Terminal Soft_Dotted Terminal_Punctuation '
  + 'Unified_Ideograph Uppercase Variation_Selector White_Space XID_Continue XID_Start').split(' '));

const unicodePredCache = new Map();
/** Predicate for a Go \p name, or null when Go does not know the name. */
function unicodeClassPred(name) {
  if (unicodePredCache.has(name)) return unicodePredCache.get(name);
  let re = null;
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    if (GO_CATEGORIES.has(name)) re = new RegExp(`^\\p{${esc(name)}}$`, 'u');
    else if (name.length === 1 && 'LMNPSZC'.includes(name)) re = new RegExp(`^\\p{${esc(name)}}$`, 'u');
    else if (GO_SCRIPTS.has(name)) re = new RegExp(`^\\p{Script=${esc(name)}}$`, 'u');
    else if (name === 'Any') re = /[\s\S]/;
    else if (name === 'Assigned') {
      const un = new RegExp('^\\p{Cn}$', 'u');
      re = { test: (s) => !un.test(s) };
    }
  } catch { re = null; }
  if (re === null) { unicodePredCache.set(name, null); return null; }
  const pred = (cp) => re.test(String.fromCodePoint(cp));
  unicodePredCache.set(name, pred);
  return pred;
}

// ---------------------------------------------------------------------------
// Parser (Go's regexp/syntax, transliterated)

const ERR = {
  invalidCharClass: 'invalid character class',
  invalidCharRange: 'invalid character class range',
  invalidEscape: 'invalid escape sequence',
  invalidNamedCapture: 'invalid named capture',
  invalidPerlOp: 'invalid or unsupported Perl syntax',
  invalidRepeatOp: 'invalid nested repetition operator',
  invalidRepeatSize: 'invalid repeat count',
  missingBracket: 'missing closing ]',
  missingParen: 'missing closing )',
  missingRepeatArgument: 'missing argument to repetition operator',
  trailingBackslash: 'trailing backslash at end of expression',
  unexpectedParen: 'unexpected )',
  large: 'expression too large',
};

function parseError(code, expr) {
  const message = expr === null ? `error parsing regexp: ${code}` : `error parsing regexp: ${code}: \`${expr}\``;
  return regoError(CODES.evalBuiltin, message);
}

const isDigitCp = (cp) => cp >= 0x30 && cp <= 0x39;
const isAlphaCp = (cp) => (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a);
const isAlnumCp = (cp) => isDigitCp(cp) || isAlphaCp(cp);
const isHexCp = (cp) => isDigitCp(cp) || (cp >= 0x41 && cp <= 0x46) || (cp >= 0x61 && cp <= 0x66);
const hexVal = (cp) => (cp <= 0x39 ? cp - 0x30 : cp <= 0x46 ? cp - 0x37 : cp - 0x57);
const isNameCp = (cp) => isAlnumCp(cp) || cp === 0x5f;

class Parser {
  constructor(source) {
    this.source = source;
    this.runes = toRunes(source);
    this.pos = 0; // rune index
    this.numCap = 0;
    this.names = [];
  }

  eof() { return this.pos >= this.runes.length; }
  peek(k = 0) { const r = this.runes[this.pos + k]; return r === undefined ? -1 : r.cp; }
  take() { const r = this.runes[this.pos]; this.pos += 1; return r === undefined ? -1 : r.cp; }
  /** Source text from rune index a to rune index b (exclusive). */
  slice(a, b) {
    const from = a >= this.runes.length ? this.source.length : this.runes[a].start;
    const to = b >= this.runes.length ? this.source.length : this.runes[b].start;
    return this.source.slice(from, to);
  }
  errorAt(code, a, b) { throw parseError(code, this.slice(a, b)); }

  parse() {
    const flags = { i: false, m: false, s: false, U: false };
    const node = this.parseAlt(flags);
    if (!this.eof()) {
      // Stopped at an unmatched ')': Go reports the whole expression.
      throw parseError(ERR.unexpectedParen, this.source);
    }
    return { node, numCap: this.numCap, names: this.names };
  }

  parseAlt(flags) {
    const branches = [this.parseConcat(flags)];
    while (this.peek() === 0x7c) { // |
      this.pos += 1;
      branches.push(this.parseConcat(flags));
    }
    return branches.length === 1 ? branches[0] : { op: 'alt', subs: branches };
  }

  parseConcat(flags) {
    const subs = [];
    while (!this.eof() && this.peek() !== 0x7c && this.peek() !== 0x29) {
      const term = this.parseTerm(flags);
      if (term !== null) subs.push(term);
    }
    if (subs.length === 0) return { op: 'empty' };
    return subs.length === 1 ? subs[0] : { op: 'concat', subs };
  }

  /** One atom plus its postfix repetitions; null for a bare (?flags) directive. */
  parseTerm(flags) {
    const start = this.pos;
    const cp = this.peek();
    let atom;
    if (cp === 0x2a || cp === 0x2b || cp === 0x3f) { // * + ?
      this.errorAt(ERR.missingRepeatArgument, start, start + 1);
    }
    if (cp === 0x7b && this.validRepeatAhead()) { // {
      const end = this.repeatSpecEnd();
      this.errorAt(ERR.missingRepeatArgument, start, end);
    }
    if (cp === 0x28) atom = this.parseGroup(flags); // (
    else if (cp === 0x5b) atom = this.parseClass(flags); // [
    else if (cp === 0x2e) { this.pos += 1; atom = { op: 'dot', all: flags.s }; } // .
    else if (cp === 0x5e) { this.pos += 1; atom = { op: flags.m ? 'bol' : 'bot' }; } // ^
    else if (cp === 0x24) { this.pos += 1; atom = { op: flags.m ? 'eol' : 'eot' }; } // $
    else if (cp === 0x5c) atom = this.parseEscape(flags, false); // backslash
    else { this.pos += 1; atom = litNode(cp, flags.i); }
    if (atom === null) return null; // (?flags) directive: not an atom, takes no repetition
    // Postfix repetition. Go reports a nested repetition with the whole chain text.
    let repeatText = '';
    let repeated = false;
    for (;;) {
      const c = this.peek();
      if (c === 0x2a || c === 0x2b || c === 0x3f) {
        if (repeated) throw parseError(ERR.invalidRepeatOp, repeatText + String.fromCodePoint(c));
        this.pos += 1;
        let min = 0, max = -1;
        if (c === 0x2a) { min = 0; max = -1; } else if (c === 0x2b) { min = 1; max = -1; } else { min = 0; max = 1; }
        let greedy = !flags.U;
        repeatText = String.fromCodePoint(c);
        if (this.peek() === 0x3f) { this.pos += 1; greedy = !greedy; repeatText += '?'; }
        atom = { op: 'rep', sub: atom, min, max, greedy, counted: false, count: 0 };
        repeated = true;
      } else if (c === 0x7b && this.validRepeatAhead()) {
        const specStart = this.pos;
        const { min, max, end } = this.parseRepeatSpec(atom);
        const raw = this.slice(specStart, end);
        if (repeated) throw parseError(ERR.invalidRepeatOp, repeatText + raw);
        this.pos = end;
        let greedy = !flags.U;
        repeatText = raw;
        if (this.peek() === 0x3f) { this.pos += 1; greedy = !greedy; repeatText += '?'; }
        atom = { op: 'rep', sub: atom, min, max, greedy, counted: true, count: max === -1 ? min : max };
        repeated = true;
      } else break;
    }
    return atom;
  }

  /** Index just past the '}' of the repeat spec starting at this.pos ('{'). */
  repeatSpecEnd() {
    let i = this.pos + 1;
    while (i < this.runes.length && this.runes[i].cp !== 0x7d) i += 1;
    return Math.min(i + 1, this.runes.length);
  }

  validRepeatAhead() {
    // Go's isValidRepeat: '{' digits [',' digits] '}' with at least one digit, no leading ','.
    let i = this.pos + 1;
    const digitAt = (k) => k < this.runes.length && isDigitCp(this.runes[k].cp);
    if (!digitAt(i)) return false;
    while (digitAt(i)) i += 1;
    if (i < this.runes.length && this.runes[i].cp === 0x2c) {
      i += 1;
      while (digitAt(i)) i += 1;
    }
    return i < this.runes.length && this.runes[i].cp === 0x7d;
  }

  /** Parse {n} / {n,} / {n,m} at this.pos; validates Go's count rules. */
  parseRepeatSpec(atom) {
    const start = this.pos;
    const end = this.repeatSpecEnd();
    const raw = this.slice(start, end);
    const inner = raw.slice(1, -1);
    const comma = inner.indexOf(',');
    let min, max;
    if (comma === -1) { min = parseCount(inner); max = min; }
    else {
      min = parseCount(inner.slice(0, comma));
      const hi = inner.slice(comma + 1);
      max = hi === '' ? -1 : parseCount(hi);
    }
    // Go: a count over 1000, min > max, or a count that would expand the atom's own
    // counted-repeat factor past 1000 (e.g. (a{100}){100}) are all this one error.
    const count = max === -1 ? min : max;
    if (min > 1000 || max > 1000 || (max !== -1 && min > max)
      || (atom !== undefined && count * repeatFactor(atom) > 1000)) {
      throw parseError(ERR.invalidRepeatSize, raw);
    }
    return { min, max, end };
    function parseCount(s) {
      let v = 0;
      for (const ch of s) { v = v * 10 + (ch.charCodeAt(0) - 0x30); if (v > 100000) return v; }
      return v;
    }
  }

  parseGroup(flags) {
    const start = this.pos; // at '('
    this.pos += 1;
    if (this.peek() !== 0x3f) { // plain capturing group
      const idx = ++this.numCap;
      const sub = this.parseAlt({ ...flags });
      this.expectCloseParen();
      return { op: 'cap', idx, name: null, sub };
    }
    this.pos += 1; // consume '?'
    const c = this.peek();
    if (c === 0x50 || c === 0x3c) { // P or <: named capture
      if (c === 0x50) {
        this.pos += 1;
        if (this.peek() !== 0x3c) this.errorAt(ERR.invalidPerlOp, start, start + 3);
        this.pos += 1;
      } else {
        this.pos += 1;
      }
      // Go reads the name as everything up to the first '>' (or the end), then
      // validates it; a bare "(?P<" / "(?<" at the end is a Perl-syntax error instead.
      if (this.eof()) this.errorAt(ERR.invalidPerlOp, start, start + 3);
      let name = '';
      while (!this.eof() && this.peek() !== 0x3e) { name += String.fromCodePoint(this.peek()); this.pos += 1; }
      const nameOk = name !== '' && [...name].every((ch) => isNameCp(ch.codePointAt(0)));
      if (!nameOk || this.eof()) {
        this.errorAt(ERR.invalidNamedCapture, start, this.eof() ? this.runes.length : this.pos + 1);
      }
      this.pos += 1; // '>'
      const idx = ++this.numCap;
      this.names.push([idx, name]);
      const sub = this.parseAlt({ ...flags });
      this.expectCloseParen();
      return { op: 'cap', idx, name, sub };
    }
    if (c === 0x3a) { // (?:...)
      this.pos += 1;
      const sub = this.parseAlt({ ...flags });
      this.expectCloseParen();
      return sub;
    }
    // Flags: (?imsU-imsU) or (?imsU-imsU:...)
    if (isAlphaCp(c) || c === 0x2d) {
      const inner = { ...flags };
      let negate = false;
      let sawLetter = false;
      for (;;) {
        const f = this.peek();
        if (f === 0x69) { inner.i = !negate; sawLetter = true; } // i
        else if (f === 0x6d) { inner.m = !negate; sawLetter = true; } // m
        else if (f === 0x73) { inner.s = !negate; sawLetter = true; } // s
        else if (f === 0x55) { inner.U = !negate; sawLetter = true; } // U
        else if (f === 0x2d && !negate) { negate = true; this.pos += 1; continue; }
        else if (f === 0x29 || f === 0x3a) { // ) or : — Go wants at least one flag letter
          if (!sawLetter) this.errorAt(ERR.invalidPerlOp, start, this.pos + 1);
          break;
        }
        else if (f === -1) this.errorAt(ERR.invalidPerlOp, start, this.runes.length);
        else this.errorAt(ERR.invalidPerlOp, start, this.pos + 1 > start + 3 ? this.pos + 1 : start + 3);
        this.pos += 1;
      }
      if (this.peek() === 0x29) { // (?flags): set for the rest of the enclosing group
        this.pos += 1;
        Object.assign(flags, inner);
        return null;
      }
      this.pos += 1; // ':'
      const sub = this.parseAlt(inner);
      this.expectCloseParen();
      return sub;
    }
    this.errorAt(ERR.invalidPerlOp, start, start + 3);
    return null; // unreachable
  }

  expectCloseParen() {
    if (this.peek() === 0x29) { this.pos += 1; return; }
    throw parseError(ERR.missingParen, this.source);
  }
}

/** The counted-repeat expansion factor of an AST: the largest product of counted
 *  repeat counts over any root-to-atom path (Go's parser size rule). */
function repeatFactor(node) {
  switch (node.op) {
    case 'rep': return node.counted ? node.count * repeatFactor(node.sub) : repeatFactor(node.sub);
    case 'cap': return repeatFactor(node.sub);
    case 'concat': case 'alt': return node.subs.reduce((a, s) => Math.max(a, repeatFactor(s)), 0);
    case 'empty': return 0;
    default: return 1;
  }
}

function litNode(cp, fold) {
  if (!fold) return { op: 'class', pred: (r) => r === cp };
  return { op: 'class', pred: (r) => foldEq(r, cp) };
}

// ---------------------------------------------------------------------------
// Escapes and character classes (Parser methods)

function complementRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const out = [];
  let next = 0;
  for (const [lo, hi] of sorted) {
    if (lo > next) out.push([next, lo - 1]);
    next = Math.max(next, hi + 1);
  }
  if (next <= 0x10ffff) out.push([next, 0x10ffff]);
  return out;
}

/** Parse a \p / \P name after the 'p'; returns {pred, negated} or throws Go's error. */
Parser.prototype.parseUnicodeName = function parseUnicodeName(start, negated) {
  // this.pos is just past 'p'/'P'.
  let name;
  let end;
  if (this.peek() === 0x7b) { // {
    let i = this.pos + 1;
    name = '';
    while (i < this.runes.length && this.runes[i].cp !== 0x7d) { name += String.fromCodePoint(this.runes[i].cp); i += 1; }
    if (i >= this.runes.length) this.errorAt(ERR.invalidCharRange, start, this.runes.length);
    end = i + 1;
  } else if (!this.eof()) {
    name = String.fromCodePoint(this.peek());
    end = this.pos + 1;
  } else {
    this.errorAt(ERR.invalidCharRange, start, this.runes.length);
    return null;
  }
  const pred = unicodeClassPred(name);
  if (pred === null) this.errorAt(ERR.invalidCharRange, start, end);
  this.pos = end;
  return negated ? (cp) => !pred(cp) : pred;
};

/** Parse the single-character escape after a backslash; this.pos is at the escape char. */
Parser.prototype.parseCharEscape = function parseCharEscape(start) {
  const c = this.peek();
  const simple = { 0x61: 7, 0x66: 12, 0x74: 9, 0x6e: 10, 0x72: 13, 0x76: 11 };
  if (simple[c] !== undefined) { this.pos += 1; return simple[c]; }
  if (c === 0x78) { // x
    if (this.runes[this.pos + 1]?.cp === 0x7b) { // \x{...}
      let i = this.pos + 2;
      let v = 0, digits = 0;
      while (i < this.runes.length && isHexCp(this.runes[i].cp)) { v = v * 16 + hexVal(this.runes[i].cp); i += 1; digits += 1; }
      if (i >= this.runes.length) this.errorAt(ERR.invalidEscape, start, this.runes.length);
      if (this.runes[i].cp === 0x7d) {
        if (digits === 0) this.errorAt(ERR.invalidEscape, start, i + 1);
        if (v > 0x10ffff) this.errorAt(ERR.invalidEscape, start, i);
        this.pos = i + 1;
        return v;
      }
      this.errorAt(ERR.invalidEscape, start, i + 1);
    }
    const h1 = this.runes[this.pos + 1], h2 = this.runes[this.pos + 2];
    if (h1 && h2 && isHexCp(h1.cp) && isHexCp(h2.cp)) {
      this.pos += 3;
      return hexVal(h1.cp) * 16 + hexVal(h2.cp);
    }
    // Go reports \x plus the (up to) two characters it tried to read.
    this.errorAt(ERR.invalidEscape, start, Math.min(start + 4, this.runes.length));
  }
  if (c >= 0x30 && c <= 0x37) { // octal: \0, \01, \012, \123 — a lone \1..\7 is not an escape
    let v = c - 0x30, digits = 1;
    while (digits < 3) {
      const n = this.runes[this.pos + digits];
      if (!n || n.cp < 0x30 || n.cp > 0x37) break;
      v = v * 8 + (n.cp - 0x30); digits += 1;
    }
    if (digits === 1 && c !== 0x30) this.errorAt(ERR.invalidEscape, start, start + 2);
    this.pos += digits;
    return v;
  }
  if (isAlnumCp(c)) this.errorAt(ERR.invalidEscape, start, start + 2);
  this.pos += 1; // punctuation: the literal character
  return c;
};

/** \Q...\E quoted runes, this.pos just past 'Q'; stops past \E or at the end. */
Parser.prototype.parseQuoted = function parseQuoted() {
  const cps = [];
  while (!this.eof()) {
    if (this.peek() === 0x5c && this.runes[this.pos + 1]?.cp === 0x45) { this.pos += 2; break; } // \E
    cps.push(this.take());
  }
  return cps;
};

Parser.prototype.parseEscape = function parseEscape(flags) {
  const start = this.pos; // at '\'
  this.pos += 1;
  if (this.eof()) throw parseError(ERR.trailingBackslash, '');
  const c = this.peek();
  switch (c) {
    case 0x41: this.pos += 1; return { op: 'bot' }; // \A
    case 0x7a: this.pos += 1; return { op: 'eot' }; // \z
    case 0x62: this.pos += 1; return { op: 'wb' }; // \b
    case 0x42: this.pos += 1; return { op: 'nwb' }; // \B
    case 0x64: case 0x44: case 0x73: case 0x53: case 0x77: case 0x57: { // \d \D \s \S \w \W
      this.pos += 1;
      const key = String.fromCodePoint(c).toLowerCase();
      return { op: 'class', pred: makeClass(PERL_RANGES[key], [], c >= 0x41 && c <= 0x5a, false) };
    }
    case 0x70: case 0x50: { // \p \P (Go folds \p classes under (?i), measured)
      this.pos += 1;
      const pred = this.parseUnicodeName(start, c === 0x50);
      return { op: 'class', pred: makeClass([], [pred], false, flags.i) };
    }
    case 0x51: { // \Q...\E
      this.pos += 1;
      const cps = this.parseQuoted();
      if (cps.length === 0) return { op: 'empty' };
      const subs = cps.map((cp) => litNode(cp, flags.i));
      return subs.length === 1 ? subs[0] : { op: 'concat', subs };
    }
    default: {
      const cp = this.parseCharEscape(start);
      return litNode(cp, flags.i);
    }
  }
};

/** One item inside [...]: {kind:'char', cp, start, end} | {kind:'set', ranges, preds} | {kind:'none'}. */
Parser.prototype.parseClassItem = function parseClassItem() {
  if (this.pendingClass && this.pendingClass.length) {
    const cp = this.pendingClass.shift();
    return { kind: 'char', cp, start: this.pos, end: this.pos };
  }
  const start = this.pos;
  const c = this.peek();
  if (c === 0x5b) { // possible [:name:] POSIX class
    const colon = this.runes[this.pos + 1];
    if (colon && colon.cp === 0x3a) {
      let i = this.pos + 2;
      let name = '';
      while (i + 1 < this.runes.length
        && !(this.runes[i].cp === 0x3a && this.runes[i + 1].cp === 0x5d)) { name += String.fromCodePoint(this.runes[i].cp); i += 1; }
      if (i + 1 < this.runes.length) {
        let negated = false;
        if (name.startsWith('^')) { negated = true; name = name.slice(1); }
        if (POSIX[name] === undefined) this.errorAt(ERR.invalidCharRange, start, i + 2);
        this.pos = i + 2;
        return { kind: 'set', ranges: negated ? complementRanges(POSIX[name]) : POSIX[name], preds: [] };
      }
    }
    this.pos += 1;
    return { kind: 'char', cp: 0x5b, start, end: this.pos };
  }
  if (c === 0x5c) { // backslash escape inside a class
    this.pos += 1;
    if (this.eof()) throw parseError(ERR.trailingBackslash, '');
    const e = this.peek();
    if (e === 0x64 || e === 0x44 || e === 0x73 || e === 0x53 || e === 0x77 || e === 0x57) {
      this.pos += 1;
      const key = String.fromCodePoint(e).toLowerCase();
      const negated = e >= 0x41 && e <= 0x5a;
      return { kind: 'set', ranges: negated ? complementRanges(PERL_RANGES[key]) : PERL_RANGES[key], preds: [] };
    }
    if (e === 0x70 || e === 0x50) {
      this.pos += 1;
      const pred = this.parseUnicodeName(start, e === 0x50);
      return { kind: 'set', ranges: [], preds: [pred] };
    }
    if (e === 0x62) this.errorAt(ERR.invalidEscape, start, start + 2); // [\b] is not backspace in Go
    if (e === 0x51) this.errorAt(ERR.invalidEscape, start, start + 2); // [\Q..\E] is not a Go class escape
    const cp = this.parseCharEscape(start);
    return { kind: 'char', cp, start, end: this.pos };
  }
  this.pos += 1;
  return { kind: 'char', cp: c, start, end: this.pos };
};

Parser.prototype.parseClass = function parseClass(flags) {
  const start = this.pos; // at '['
  this.pos += 1;
  let negate = false;
  if (this.peek() === 0x5e) { negate = true; this.pos += 1; }
  const ranges = [];
  const preds = [];
  let first = true;
  for (;;) {
    if (this.eof()) this.errorAt(ERR.missingBracket, start, this.runes.length);
    if (this.peek() === 0x5d && !first) { this.pos += 1; break; }
    first = false;
    const item = this.parseClassItem();
    if (item.kind === 'none') continue;
    if (item.kind === 'set') { ranges.push(...item.ranges); preds.push(...item.preds); continue; }
    // A range needs '-' followed by something other than ']' (or the end).
    if (this.peek() === 0x2d && this.runes[this.pos + 1] !== undefined && this.runes[this.pos + 1].cp !== 0x5d) {
      this.pos += 1; // '-'
      const hiStart = this.pos;
      const hi = this.parseClassItem();
      if (hi.kind !== 'char') this.errorAt(ERR.invalidEscape, hiStart, this.pos);
      if (hi.cp < item.cp) this.errorAt(ERR.invalidCharRange, item.start, hi.end);
      ranges.push([item.cp, hi.cp]);
    } else {
      ranges.push([item.cp, item.cp]);
    }
  }
  return { op: 'class', pred: makeClass(ranges, preds, negate, flags.i) };
};

// ---------------------------------------------------------------------------
// Compiler: AST -> NFA program

function estSize(node, depth = 0) {
  if (depth > 400) return Infinity;
  switch (node.op) {
    case 'concat': case 'alt': return node.subs.reduce((a, s) => a + estSize(s, depth + 1), 1);
    case 'cap': return estSize(node.sub, depth + 1) + 2;
    case 'rep': {
      const inner = estSize(node.sub, depth + 1);
      const copies = node.max === -1 ? node.min + 1 : node.max;
      return inner * Math.max(copies, 1) + 2;
    }
    default: return 1;
  }
}

function compileProg(root, numCap) {
  const insts = [];
  const emit = (inst) => { insts.push(inst); return insts.length - 1; };
  function emitNode(node) {
    switch (node.op) {
      case 'empty': return;
      case 'class': emit({ op: 'rune', pred: node.pred }); return;
      case 'dot': emit({ op: 'rune', pred: node.all ? () => true : (cp) => cp !== 0x0a }); return;
      case 'bot': case 'eot': case 'bol': case 'eol': case 'wb': case 'nwb':
        emit({ op: 'assert', kind: node.op }); return;
      case 'concat': for (const s of node.subs) emitNode(s); return;
      case 'cap':
        emit({ op: 'save', n: 2 * node.idx });
        emitNode(node.sub);
        emit({ op: 'save', n: 2 * node.idx + 1 });
        return;
      case 'alt': {
        const jmpEnds = [];
        node.subs.forEach((sub, i) => {
          if (i === node.subs.length - 1) { emitNode(sub); return; }
          const split = emit({ op: 'split', x: 0, y: 0 });
          insts[split].x = insts.length;
          emitNode(sub);
          jmpEnds.push(emit({ op: 'jmp', x: 0 }));
          insts[split].y = insts.length;
        });
        for (const j of jmpEnds) insts[j].x = insts.length;
        return;
      }
      case 'rep': {
        const { sub, min, max, greedy } = node;
        for (let i = 0; i < min; i += 1) emitNode(sub);
        if (max === -1) {
          if (min === 0 || true) {
            const split = emit({ op: 'split', x: 0, y: 0 });
            const bodyStart = insts.length;
            if (greedy) insts[split].x = bodyStart; else insts[split].y = bodyStart;
            emitNode(sub);
            emit({ op: 'jmp', x: split });
            if (greedy) insts[split].y = insts.length; else insts[split].x = insts.length;
          }
        } else {
          const extra = max - min;
          const splits = [];
          for (let i = 0; i < extra; i += 1) {
            const split = emit({ op: 'split', x: 0, y: 0 });
            splits.push(split);
            if (greedy) insts[split].x = insts.length; else insts[split].y = insts.length;
            emitNode(sub);
          }
          const end = insts.length;
          for (const split of splits) {
            if (greedy) insts[split].y = end; else insts[split].x = end;
          }
        }
        return;
      }
      default: throw new Error(`re2: unknown node ${node.op}`);
    }
  }
  emit({ op: 'save', n: 0 });
  emitNode(root);
  emit({ op: 'save', n: 1 });
  emit({ op: 'match' });
  return insts;
}

// ---------------------------------------------------------------------------
// Pike VM: priority thread simulation (Go's leftmost-first semantics)

function assertHolds(kind, runes, pos) {
  const n = runes.length;
  switch (kind) {
    case 'bot': return pos === 0;
    case 'eot': return pos === n;
    case 'bol': return pos === 0 || runes[pos - 1].cp === 0x0a;
    case 'eol': return pos === n || runes[pos].cp === 0x0a;
    case 'wb': case 'nwb': {
      const before = pos > 0 && isWordCp(runes[pos - 1].cp);
      const after = pos < n && isWordCp(runes[pos].cp);
      return kind === 'wb' ? before !== after : before === after;
    }
    default: return false;
  }
}

function addThread(prog, runes, list, seen, pc, caps, pos) {
  if (seen.has(pc)) return;
  seen.add(pc);
  const inst = prog[pc];
  switch (inst.op) {
    case 'jmp': addThread(prog, runes, list, seen, inst.x, caps, pos); return;
    case 'split':
      addThread(prog, runes, list, seen, inst.x, caps, pos);
      addThread(prog, runes, list, seen, inst.y, caps, pos);
      return;
    case 'save': {
      const next = caps.slice();
      next[inst.n] = pos;
      addThread(prog, runes, list, seen, pc + 1, next, pos);
      return;
    }
    case 'assert':
      if (assertHolds(inst.kind, runes, pos)) addThread(prog, runes, list, seen, pc + 1, caps, pos);
      return;
    default: list.push({ pc, caps });
  }
}

function runProg(prog, runes, fromRune, numCap) {
  const n = runes.length;
  const width = 2 * (numCap + 1);
  let carried = []; // unclosed thread pcs carried into the current position
  let matched = null;
  for (let pos = fromRune; pos <= n; pos += 1) {
    const seen = new Set();
    const clist = [];
    for (const t of carried) addThread(prog, runes, clist, seen, t.pc, t.caps, pos);
    if (matched === null) {
      const caps = new Array(width).fill(-1);
      caps[0] = pos;
      addThread(prog, runes, clist, seen, 0, caps, pos);
    }
    carried = [];
    for (const t of clist) {
      const inst = prog[t.pc];
      if (inst.op === 'match') { matched = t.caps; break; } // cut lower-priority threads
      if (pos < n && inst.op === 'rune' && inst.pred(runes[pos].cp)) {
        carried.push({ pc: t.pc + 1, caps: t.caps });
      }
    }
    if (pos === n) break;
    if (carried.length === 0 && matched !== null) break;
  }
  return matched;
}

// ---------------------------------------------------------------------------
// compileRegex + the builtins

export function compileRegex(pattern) {
  if (typeof pattern !== 'string') {
    throw regoError(CODES.evalBuiltin, 'compileRegex: pattern must be a string');
  }
  const { node, numCap, names } = new Parser(pattern).parse();
  if (estSize(node) > 5000000) throw parseError(ERR.large, null);
  const prog = compileProg(node, numCap);
  const groupNames = [];
  for (const [idx, name] of names) if (groupNames[idx] === undefined) groupNames[idx] = name;
  return {
    source: pattern,
    groupNames,
    exec(text, from = 0) {
      if (typeof text !== 'string') return null;
      const runes = toRunes(text);
      let fromRune = 0;
      while (fromRune < runes.length && runes[fromRune].start < from) fromRune += 1;
      if (from > text.length) return null;
      const caps = runProg(prog, runes, fromRune, numCap);
      if (caps === null) return null;
      const unit = (runeIdx) => (runeIdx >= runes.length ? text.length : runes[runeIdx].start);
      const groups = [];
      for (let i = 0; i <= numCap; i += 1) {
        const a = caps[2 * i], b = caps[2 * i + 1];
        if (a === -1 || b === -1) groups.push(null);
        else {
          const start = unit(a), end = unit(b);
          groups.push({ start, end, text: text.slice(start, end) });
        }
      }
      const byName = {};
      for (const [idx, name] of names) if (!(name in byName)) byName[name] = groups[idx];
      return {
        index: groups[0].start,
        end: groups[0].end,
        match: groups[0].text,
        groups,
        names: byName,
      };
    },
  };
}

defineBuiltin(MATCH, {
  fn: ([pattern, value]) => {
    operandOf(MATCH, 1, pattern, 'string');
    operandOf(MATCH, 2, value, 'string');
    let compiled;
    try {
      compiled = compileRegex(pattern);
    } catch (error) {
      if (error && error.name === 'RegoError') throw builtinError(MATCH, error.message);
      throw error;
    }
    return compiled.exec(value) !== null;
  },
});

defineBuiltin(IS_VALID, {
  fn: ([pattern]) => {
    if (typeof pattern !== 'string') return false;
    try {
      new Parser(pattern).parse();
      return true;
    } catch {
      return false;
    }
  },
});
