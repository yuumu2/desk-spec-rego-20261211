// The YAML subset OPA v1.23.0 accepts for METADATA annotation blocks
// (gopkg.in/yaml.v3, as ast.ParseModule reads them): block mappings and
// sequences, flow collections, plain / single-quoted / double-quoted
// scalars, block scalars, anchors and aliases, comments. A parsed node is
// {tag, value, raw, line, quoted} with tag one of
// 'null' | 'bool' | 'int' | 'float' | 'str' | 'seq' | 'map'; a map's value
// is its entries [{key, keyLine, value}] in document order (key a string),
// a seq's value its item nodes, a scalar's value the resolved JS value
// (an int's value its canonical decimal text). Errors are YamlError whose
// message is go-yaml's own text, as OPA reports it.

export class YamlError extends Error {
  constructor(message) {
    super(message);
    this.name = 'YamlError';
  }
}

const yamlFail = (message) => {
  throw new YamlError(`yaml: ${message}`);
};

// A scanner/parser problem on content line 1 carries no "line N:" prefix in
// go-yaml's formatting; later lines do (measured against OPA v1.23.0).
const linePrefix = (line) => (line > 1 ? `line ${line}: ` : '');

const BOOL_WORDS = new Map([
  ['true', true], ['True', true], ['TRUE', true],
  ['false', false], ['False', false], ['FALSE', false],
]);
// The wider YAML 1.1 set go-yaml accepts when the target is a bool.
const BOOL_WORDS_11 = new Map([
  ...BOOL_WORDS,
  ['y', true], ['Y', true], ['yes', true], ['Yes', true], ['YES', true],
  ['n', false], ['N', false], ['no', false], ['No', false], ['NO', false],
  ['on', true], ['On', true], ['ON', true], ['off', false], ['Off', false], ['OFF', false],
]);

function parseIntText(text) {
  // Returns the canonical decimal text of a YAML int literal, or null.
  let t = text.replace(/_/g, '');
  let sign = '';
  if (t.startsWith('+')) t = t.slice(1);
  else if (t.startsWith('-')) { sign = '-'; t = t.slice(1); }
  let digits = null;
  let base = 10;
  if (/^0x[0-9a-fA-F]+$/.test(t)) { digits = t.slice(2); base = 16; }
  else if (/^0o[0-7]+$/.test(t)) { digits = t.slice(2); base = 8; }
  else if (/^0b[01]+$/.test(t)) { digits = t.slice(2); base = 2; }
  else if (/^0[0-7]+$/.test(t)) { digits = t.slice(1); base = 8; }
  else if (/^[0-9]+$/.test(t)) { digits = t; base = 10; }
  if (digits === null) return null;
  let v = 0n;
  const B = BigInt(base);
  for (const ch of digits) v = v * B + BigInt(parseInt(ch, base));
  return (v === 0n ? '' : sign) + v.toString();
}

const FLOAT_RE = /^[-+]?(\.[0-9]+|[0-9][0-9_]*(\.[0-9_]*)?)([eE][-+]?[0-9]+)?$/;

/** Resolves a plain (unquoted) scalar's text to a node value, go-yaml v3 style. */
export function resolvePlain(text, line) {
  if (text === '' || text === '~' || text === 'null' || text === 'Null' || text === 'NULL') {
    return { tag: 'null', value: null, raw: text, line, quoted: false };
  }
  if (BOOL_WORDS.has(text)) return { tag: 'bool', value: BOOL_WORDS.get(text), raw: text, line, quoted: false };
  const intText = parseIntText(text);
  if (intText !== null) return { tag: 'int', value: intText, raw: text, line, quoted: false };
  if (FLOAT_RE.test(text) && /[.eE]/.test(text)) {
    return { tag: 'float', value: Number(text.replace(/_/g, '')), raw: text, line, quoted: false };
  }
  const low = text.toLowerCase();
  if (low === '.inf') return { tag: 'float', value: text.startsWith('-') ? -Infinity : Infinity, raw: text, line, quoted: false };
  if (low === '.nan') return { tag: 'float', value: NaN, raw: text, line, quoted: false };
  return { tag: 'str', value: text, raw: text, line, quoted: false };
}

/** Whether a plain scalar node reads as the given bool for a bool target. */
export function boolTargetValue(node) {
  if (node.tag === 'bool') return node.value;
  if (node.tag === 'str' && !node.quoted && BOOL_WORDS_11.has(node.raw)) return BOOL_WORDS_11.get(node.raw);
  return undefined;
}

// ---------------------------------------------------------------------------
// Line-oriented block parser over the block's content lines.

class Lines {
  constructor(text) {
    this.rows = text.split('\n').map((raw, i) => ({ raw, num: i + 1 }));
    // Drop the artefactual final row of a trailing newline.
    if (this.rows.length > 0 && this.rows[this.rows.length - 1].raw === '') this.rows.pop();
  }

  get length() {
    return this.rows.length;
  }

  row(i) {
    return this.rows[i];
  }
}

function indentOf(row) {
  let n = 0;
  while (n < row.raw.length && row.raw[n] === ' ') n++;
  return n;
}

function contentOf(row) {
  return row.raw.slice(indentOf(row));
}

function isBlank(row) {
  const c = contentOf(row);
  return c === '' || c.startsWith('#');
}

function checkTab(row) {
  // A tab where indentation is expected (measured: line 1 reports the
  // generic scanner problem, line 2 its own line, later lines one less).
  const raw = row.raw;
  let i = 0;
  while (i < raw.length && raw[i] === ' ') i++;
  if (raw[i] === '\t') {
    if (row.num === 1) yamlFail('found character that cannot start any token');
    yamlFail(`line ${row.num === 2 ? 2 : row.num - 1}: found a tab character that violates indentation`);
  }
}

export function parseYaml(text) {
  const lines = new Lines(text);
  const anchors = new Map();
  const ctx = { lines, anchors };
  let i = 0;
  while (i < lines.length && isBlank(lines.row(i))) { checkTab(lines.row(i)); i++; }
  if (i < lines.length && contentOf(lines.row(i)) === '---') i++;
  while (i < lines.length && isBlank(lines.row(i))) i++;
  if (i >= lines.length) return { tag: 'null', value: null, raw: '', line: 1, quoted: false };
  const [node] = parseBlock(ctx, i, 0);
  return node;
}

// Parses the block node starting at or after row i whose lines are indented
// at least minIndent. Returns [node, nextRow].
function parseBlock(ctx, i, minIndent) {
  const { lines } = ctx;
  while (i < lines.length && isBlank(lines.row(i))) { checkTab(lines.row(i)); i++; }
  if (i >= lines.length) return [{ tag: 'null', value: null, raw: '', line: lines.length, quoted: false }, i];
  const row = lines.row(i);
  checkTab(row);
  const indent = indentOf(row);
  if (indent < minIndent) return [{ tag: 'null', value: null, raw: '', line: row.num, quoted: false }, i];
  const content = contentOf(row);
  if (content === '...' ) return [{ tag: 'null', value: null, raw: '', line: row.num, quoted: false }, i + 1];
  if (content === '-' || content.startsWith('- ')) return parseSequence(ctx, i, indent);
  const key = scanKey(content);
  if (key !== null) return parseMapping(ctx, i, indent);
  return parseScalarBlock(ctx, i, indent);
}

// Splits "key:" / "key: rest" at the start of a block line. Returns
// {keyText, rest, keyEnd} or null when the line is not a mapping line.
function scanKey(content) {
  if (content.startsWith('[') || content.startsWith('{')) return null; // a flow collection is a scalar here
  if (content.startsWith('"') || content.startsWith("'")) {
    const q = scanQuoted(content, 0, 1);
    if (q === null) return null;
    let j = q.end;
    while (content[j] === ' ') j++;
    if (content[j] === ':' && (j + 1 >= content.length || content[j + 1] === ' ')) {
      return { keyText: content.slice(0, q.end), rest: content.slice(j + 1).replace(/^ /, ''), quotedKey: true };
    }
    return null;
  }
  for (let j = 0; j < content.length; j++) {
    const c = content[j];
    if (c === ':' && (j + 1 >= content.length || content[j + 1] === ' ')) {
      const keyText = content.slice(0, j);
      if (keyText === '' || keyText.includes(' #')) return null;
      return { keyText, rest: content.slice(j + 1).replace(/^ /, ''), quotedKey: false };
    }
    if (c === '#' && j > 0 && content[j - 1] === ' ') return null;
  }
  return null;
}

function parseMapping(ctx, i, indent) {
  const { lines } = ctx;
  const entries = [];
  const startLine = lines.row(i).num;
  while (i < lines.length) {
    const row = lines.row(i);
    if (isBlank(row)) { i++; continue; }
    checkTab(row);
    if (indentOf(row) !== indent) break;
    const content = contentOf(row);
    if (content === '---' || content === '...') break;
    const key = scanKey(content);
    if (key === null) yamlFail(`line ${row.num}: could not find expected ':'`);
    const keyNode = key.quotedKey
      ? { tag: 'str', value: scanQuoted(content, 0, row.num).value, raw: key.keyText, line: row.num, quoted: true }
      : resolvePlain(key.keyText.trim(), row.num);
    let value;
    if (key.rest === '' || key.rest.startsWith('#')) {
      // Nested block, a same-indent sequence, or null.
      let j = i + 1;
      while (j < lines.length && isBlank(lines.row(j))) j++;
      if (j < lines.length && indentOf(lines.row(j)) > indent) {
        [value, i] = parseBlock(ctx, j, indent + 1);
      } else if (
        j < lines.length && indentOf(lines.row(j)) === indent
        && (contentOf(lines.row(j)) === '-' || contentOf(lines.row(j)).startsWith('- '))
      ) {
        [value, i] = parseSequence(ctx, j, indent);
      } else {
        value = { tag: 'null', value: null, raw: '', line: row.num, quoted: false };
        i++;
      }
    } else {
      [value, i] = parseInline(ctx, i, key.rest, indent, row.num);
    }
    entries.push({ key: keyString(keyNode), keyLine: row.num, value });
  }
  return [{ tag: 'map', value: entries, raw: '', line: startLine, quoted: false }, i];
}

function parseSequence(ctx, i, indent) {
  const { lines } = ctx;
  const items = [];
  const startLine = lines.row(i).num;
  while (i < lines.length) {
    const row = lines.row(i);
    if (isBlank(row)) { i++; continue; }
    checkTab(row);
    if (indentOf(row) !== indent) break;
    const content = contentOf(row);
    if (!(content === '-' || content.startsWith('- '))) break;
    const rest = content === '-' ? '' : content.slice(2);
    const itemLine = row.num;
    if (rest === '' || rest.startsWith('#')) {
      let j = i + 1;
      while (j < lines.length && isBlank(lines.row(j))) j++;
      if (j < lines.length && indentOf(lines.row(j)) > indent) {
        let node;
        [node, i] = parseBlock(ctx, j, indent + 1);
        items.push(node);
      } else {
        items.push({ tag: 'null', value: null, raw: '', line: itemLine, quoted: false });
        i++;
      }
      continue;
    }
    // The item's content begins at column indent + 2: rewrite the row so the
    // block parsers see it at its own indent, then parse from there.
    const saved = row.raw;
    row.raw = ' '.repeat(indent + 2) + rest;
    let node;
    const key = scanKey(rest);
    if (key !== null) [node, i] = parseMapping(ctx, i, indent + 2);
    else [node, i] = parseInline(ctx, i, rest, indent + 2, itemLine);
    row.raw = saved;
    items.push(node);
  }
  return [{ tag: 'seq', value: items, raw: '', line: startLine, quoted: false }, i];
}

// A block-level scalar: a flow collection, a quoted scalar, a block scalar,
// an anchor/alias, or a plain scalar with folded continuation lines.
function parseScalarBlock(ctx, i, indent) {
  const row = ctx.lines.row(i);
  return parseInline(ctx, i, contentOf(row), indent, row.num);
}

// Parses an inline value whose first line's text is `text` on row i (the
// caller has already consumed any "key:" prefix). parentIndent is the
// indent of the owning key/dash. Returns [node, nextRow].
function parseInline(ctx, i, text, parentIndent, lineNum) {
  const { lines } = ctx;
  let s = text;
  // Strip a trailing comment from a plain (non-quoted, non-flow) value.
  const first = s[0];
  if (first === '&') {
    const m = /^&([^\s[\]{},]+)\s*/.exec(s);
    if (m !== null) {
      const rest = s.slice(m[0].length);
      let node;
      let next;
      if (rest === '') {
        let j = i + 1;
        while (j < lines.length && isBlank(lines.row(j))) j++;
        if (j < lines.length && indentOf(lines.row(j)) > parentIndent) [node, next] = parseBlock(ctx, j, parentIndent + 1);
        else if (
          j < lines.length && indentOf(lines.row(j)) === parentIndent
          && (contentOf(lines.row(j)) === '-' || contentOf(lines.row(j)).startsWith('- '))
        ) [node, next] = parseSequence(ctx, j, parentIndent);
        else { node = { tag: 'null', value: null, raw: '', line: lineNum, quoted: false }; next = i + 1; }
      } else {
        [node, next] = parseInline(ctx, i, rest, parentIndent, lineNum);
      }
      ctx.anchors.set(m[1], node);
      return [node, next];
    }
  }
  if (first === '*') {
    const name = s.slice(1).trim().split(/\s/)[0];
    const node = ctx.anchors.get(name);
    if (node === undefined) yamlFail(`${linePrefix(lineNum)}unknown anchor '${name}' referenced`);
    return [node, i + 1];
  }
  if (first === '!') {
    const m = /^!(!)?(\S+)\s*/.exec(s);
    if (m !== null) {
      const [node, next] = parseInline(ctx, i, s.slice(m[0].length), parentIndent, lineNum);
      if (m[2] === 'str' && node.tag !== 'seq' && node.tag !== 'map') {
        return [{ ...node, tag: 'str', value: node.raw, quoted: true }, next];
      }
      return [node, next];
    }
  }
  if (first === '[' || first === '{') {
    const flow = new Flow(ctx, i, s);
    const node = flow.parseValue();
    flow.skipWs();
    return [node, flow.finish()];
  }
  if (first === '"' || first === "'") {
    // A quoted scalar may span rows until its closing quote.
    let joined = s;
    let j = i;
    let q = scanQuoted(joined, 0, lineNum);
    while (q === null && j + 1 < lines.length) {
      j++;
      joined += `\n${lines.row(j).raw}`;
      q = scanQuoted(joined, 0, lineNum);
    }
    if (q === null) yamlFail(`line ${lines.length + 1}: found unexpected end of stream`);
    return [{ tag: 'str', value: q.value, raw: joined.slice(0, q.end), line: lineNum, quoted: true }, j + 1];
  }
  if (first === '|' || first === '>') {
    return parseBlockScalar(ctx, i, s, parentIndent, lineNum);
  }
  // Plain scalar: this line plus deeper-indented continuation lines.
  let value = stripComment(s).trim();
  let j = i + 1;
  const parts = [value];
  while (j < lines.length) {
    const row = lines.row(j);
    if (isBlank(row)) break;
    if (indentOf(row) <= parentIndent) break;
    const c = contentOf(row);
    if (scanKey(c) !== null || c === '-' || c.startsWith('- ')) break;
    checkForMappingValue(c, row.num);
    parts.push(stripComment(c).trim());
    j++;
  }
  value = parts.filter((p) => p !== '').join(' ');
  checkForMappingValue(value, lineNum);
  return [resolvePlain(value, lineNum), j];
}

function stripComment(s) {
  const idx = s.indexOf(' #');
  return idx === -1 ? s : s.slice(0, idx);
}

// A ':' followed by a space inside a plain scalar is go-yaml's
// "mapping values are not allowed in this context".
function checkForMappingValue(text, line) {
  for (let k = 0; k < text.length; k++) {
    if (text[k] === ':' && (k + 1 >= text.length || text[k + 1] === ' ')) {
      yamlFail(`${linePrefix(line)}mapping values are not allowed in this context`);
    }
  }
}

function parseBlockScalar(ctx, i, header, parentIndent, lineNum) {
  const { lines } = ctx;
  const folded = header[0] === '>';
  let chomp = 'clip';
  let explicitIndent = null;
  for (const c of header.slice(1)) {
    if (c === '-') chomp = 'strip';
    else if (c === '+') chomp = 'keep';
    else if (c >= '1' && c <= '9') explicitIndent = Number(c);
    else if (c === ' ' || c === '#') break;
  }
  let j = i + 1;
  const collected = [];
  let baseIndent = explicitIndent !== null ? parentIndent + explicitIndent : null;
  while (j < lines.length) {
    const row = lines.row(j);
    if (row.raw.trim() === '') { collected.push({ raw: '', num: row.num }); j++; continue; }
    const ind = indentOf(row);
    if (baseIndent === null) {
      if (ind <= parentIndent) break;
      baseIndent = ind;
    }
    if (ind < baseIndent) break;
    collected.push({ raw: row.raw.slice(baseIndent), num: row.num });
    j++;
  }
  // Trailing blank rows belong to the chomping decision, not the text.
  let trailing = 0;
  while (collected.length > 0 && collected[collected.length - 1].raw === '') { collected.pop(); trailing++; }
  let body;
  if (folded) {
    body = '';
    let prevBlank = false;
    for (const [idx, part] of collected.entries()) {
      if (part.raw === '') { body += '\n'; prevBlank = true; continue; }
      if (idx > 0 && !prevBlank) body += ' ';
      body += part.raw;
      prevBlank = false;
    }
  } else {
    body = collected.map((p) => p.raw).join('\n');
  }
  if (collected.length > 0) {
    if (chomp === 'clip') body += '\n';
    else if (chomp === 'keep') body += '\n' + '\n'.repeat(trailing);
  }
  return [{ tag: 'str', value: body, raw: body, line: lineNum, quoted: true }, j];
}

// Scans a quoted scalar starting at s[pos]; returns {value, end} or null
// when the closing quote is not in s yet.
export function scanQuoted(s, pos, line) {
  const quote = s[pos];
  let out = '';
  let j = pos + 1;
  while (j < s.length) {
    const c = s[j];
    if (quote === "'") {
      if (c === "'") {
        if (s[j + 1] === "'") { out += "'"; j += 2; continue; }
        return { value: out, end: j + 1 };
      }
      out += c;
      j++;
      continue;
    }
    if (c === '"') return { value: out, end: j + 1 };
    if (c === '\\') {
      const e = s[j + 1];
      if (e === undefined) return null;
      const simple = { 0: '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\x0B', f: '\f', r: '\r', e: '\x1B', '"': '"', '/': '/', '\\': '\\', ' ': ' ', N: '\x85', _: '\u00A0' };
      if (e in simple) { out += simple[e]; j += 2; continue; }
      if (e === 'x' || e === 'u' || e === 'U') {
        const n = e === 'x' ? 2 : e === 'u' ? 4 : 8;
        const hex = s.slice(j + 2, j + 2 + n);
        if (!new RegExp(`^[0-9a-fA-F]{${n}}$`).test(hex)) yamlFail(`${linePrefix(line)}did not find URI escaped octet`);
        out += String.fromCodePoint(parseInt(hex, 16));
        j += 2 + n;
        continue;
      }
      if (e === '\n') { j += 2; continue; }
      yamlFail('found unknown escape character');
    }
    out += c;
    j++;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Flow collections, parsed over the remaining rows as one character stream
// whose positions still know their content line.

class Flow {
  constructor(ctx, startRow, firstText) {
    this.ctx = ctx;
    this.texts = [{ text: firstText, num: ctx.lines.row(startRow).num }];
    this.row = startRow;
    this.pos = 0;
    this.lineNum = ctx.lines.row(startRow).num;
  }

  // The current character stream: the first text, then following rows.
  text() {
    let t = this.texts.map((x) => x.text).join('\n');
    while (this.pos > t.length && this.row + 1 < this.ctx.lines.length) {
      this.row++;
      this.texts.push({ text: this.ctx.lines.row(this.row).raw, num: this.ctx.lines.row(this.row).num });
      t = this.texts.map((x) => x.text).join('\n');
    }
    return t;
  }

  lineAt(pos) {
    let acc = 0;
    for (const part of this.texts) {
      if (pos <= acc + part.text.length) return part.num;
      acc += part.text.length + 1;
    }
    return this.texts[this.texts.length - 1].num;
  }

  peek() {
    const t = this.text();
    return this.pos < t.length ? t[this.pos] : '';
  }

  skipWs() {
    for (;;) {
      const c = this.peek();
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { this.pos++; continue; }
      if (c === '#') {
        const t = this.text();
        while (this.pos < t.length && t[this.pos] !== '\n') this.pos++;
        continue;
      }
      return;
    }
  }

  failUnclosed(startLine, close) {
    yamlFail(`line ${Math.max(1, startLine - 1)}: did not find expected ',' or '${close}'`);
  }

  parseValue() {
    this.skipWs();
    const startLine = this.lineAt(this.pos);
    const c = this.peek();
    if (c === '[') return this.parseSeq(startLine);
    if (c === '{') return this.parseMap(startLine);
    if (c === '"' || c === "'") {
      const t = this.text();
      const start = this.pos;
      const q = scanQuoted(t, start, startLine);
      if (q === null) yamlFail(`line ${this.ctx.lines.length + 1}: found unexpected end of stream`);
      this.pos = q.end;
      return { tag: 'str', value: q.value, raw: t.slice(start, q.end), line: startLine, quoted: true };
    }
    if (c === '&') {
      const m = /^&([^\s[\]{},]+)/.exec(this.text().slice(this.pos));
      this.pos += m[0].length;
      const node = this.parseValue();
      this.ctx.anchors.set(m[1], node);
      return node;
    }
    if (c === '*') {
      const m = /^\*([^\s[\]{},]+)/.exec(this.text().slice(this.pos));
      const node = this.ctx.anchors.get(m[1]);
      if (node === undefined) yamlFail(`${linePrefix(startLine)}unknown anchor '${m[1]}' referenced`);
      this.pos += m[0].length;
      return node;
    }
    if (c === '|' || c === '>') yamlFail(`${linePrefix(startLine)}found character that cannot start any token`);
    // A plain flow scalar: runs to the next , ] } or a ": " key boundary.
    let end = this.pos;
    const t = this.text();
    let raw = '';
    while (end < t.length) {
      const ch = t[end];
      if (ch === ',' || ch === ']' || ch === '}') break;
      if (ch === ':' && (end + 1 >= t.length || t[end + 1] === ' ' || t[end + 1] === ',' || t[end + 1] === '}' || t[end + 1] === ']')) break;
      if (ch === '#' && end > this.pos && t[end - 1] === ' ') break;
      raw += ch;
      end++;
    }
    this.pos = end;
    return resolvePlain(raw.trim(), startLine);
  }

  parseSeq(startLine) {
    this.pos++; // [
    const items = [];
    this.skipWs();
    if (this.peek() === ']') { this.pos++; return { tag: 'seq', value: items, raw: '', line: startLine, quoted: false }; }
    for (;;) {
      if (this.peek() === '') this.failUnclosed(startLine, ']');
      items.push(this.parseValue());
      this.skipWs();
      const c = this.peek();
      if (c === ',') { this.pos++; this.skipWs(); continue; }
      if (c === ']') { this.pos++; break; }
      this.failUnclosed(startLine, ']');
    }
    return { tag: 'seq', value: items, raw: '', line: startLine, quoted: false };
  }

  parseMap(startLine) {
    this.pos++; // {
    const entries = [];
    this.skipWs();
    if (this.peek() === '}') { this.pos++; return { tag: 'map', value: entries, raw: '', line: startLine, quoted: false }; }
    for (;;) {
      if (this.peek() === '') this.failUnclosed(startLine, '}');
      const keyNode = this.parseValue();
      this.skipWs();
      if (this.peek() !== ':') {
        // A lone scalar in a flow map is a key with a null value.
        entries.push({ key: keyString(keyNode), keyLine: keyNode.line, value: { tag: 'null', value: null, raw: '', line: keyNode.line, quoted: false } });
      } else {
        this.pos++;
        const value = this.parseValue();
        entries.push({ key: keyString(keyNode), keyLine: keyNode.line, value });
      }
      this.skipWs();
      const c = this.peek();
      if (c === ',') { this.pos++; this.skipWs(); continue; }
      if (c === '}') { this.pos++; break; }
      if (c === ':') {
        if (startLine <= 1) yamlFail(`did not find expected ',' or '}'`);
        yamlFail(`line ${startLine - 1}: did not find expected ',' or '}'`);
      }
      this.failUnclosed(startLine, '}');
    }
    return { tag: 'map', value: entries, raw: '', line: startLine, quoted: false };
  }

  finish() {
    // The flow value may have consumed following rows; the next unconsumed
    // row is one past the last row this flow read from.
    let consumed = this.row;
    // Rows joined into texts beyond the first were consumed as read.
    return consumed + 1;
  }
}

/** The string form of a scalar node used as a mapping key. */
export function keyString(node) {
  switch (node.tag) {
    case 'str': return node.value;
    case 'int': return node.value;
    case 'float': return goFloatText(node.value);
    case 'bool': return node.value ? 'true' : 'false';
    case 'null': return 'null';
    default: return node.raw;
  }
}

/** Go's strconv.FormatFloat(f, 'g', -1, 64), as encoding/json prints it. */
export function goFloatText(f) {
  if (Number.isNaN(f)) return 'NaN';
  if (f === Infinity) return '+Inf';
  if (f === -Infinity) return '-Inf';
  if (f === 0) return '0';
  if (Number.isInteger(f) && Math.abs(f) < 1e21) return String(f);
  let s = String(f);
  if (s.includes('e')) {
    const [mant, exp] = s.split('e');
    const e = Number(exp);
    s = `${mant}e${e >= 0 ? '+' : ''}${e}`;
  }
  return s;
}
