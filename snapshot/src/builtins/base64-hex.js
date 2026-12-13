// L070-base64-hex: base64.encode, base64.decode, base64.is_valid, base64url.encode,
// base64url.encode_no_pad, base64url.decode, hex.encode, hex.decode (UTF-8 bytes in
// strings). Its row is in DESIGN.md "Leaves".
//
// Everything below is measured against the real OPA v1.23.0 binary (Go 1.27's
// encoding/base64 and encoding/hex underneath), never guessed:
//
// - The encoders work on the UTF-8 bytes of the string. base64.encode is Go's
//   StdEncoding (standard alphabet, '=' padding), base64url.encode is URLEncoding
//   ('-' and '_', padded), base64url.encode_no_pad is RawURLEncoding (no padding),
//   hex.encode is lowercase hex. A decoded byte string becomes a Rego string the
//   way Go holds it: valid UTF-8 stands, an invalid byte reads as U+FFFD (Go's
//   utf8.DecodeRuneInString rule), so count(base64.decode("2E84...k=")) is 30.
// - base64.decode is Go's StdEncoding.DecodeString, a port of Go's decodeQuantum
//   below: '\r' and '\n' are skipped anywhere before the final padded quantum
//   completes (even between the two '=' of a "XX==" ending); after a padded
//   quantum only newlines may follow. Padding bits are NOT checked ("Zh=="
//   decodes to "f"). Every failure is CorruptInputError —
//   `illegal base64 data at input byte N` — with Go's byte offset: an invalid
//   byte names its own index; a '=' at quantum position 0 or 1 names its index;
//   a '=' at position 2 looks past any newlines for the second '=' (the end of
//   the input fails at the length, any other byte fails one before it); a
//   partial quantum at the end fails at the raw index where its first byte
//   sits once newlines are counted (si - j in the port below).
// - base64.is_valid reports whether that same StdEncoding decode succeeds; a
//   non-string operand is simply false. It never raises.
// - base64url.decode is OPA's own ast.Base64UrlDecode over the padded
//   URLEncoding, measured case by case: a byte length of 1 mod 4 is
//   `illegal base64url string: <s>` — unless the string ends with '=', which
//   goes to the decoder as it stands. Otherwise a string not ending in '='
//   first gains the padding its length calls for ("==" for 2 mod 4, "=" for
//   3 mod 4) and the padded URLEncoding reads it; a string ending in '=' is
//   read as it stands whatever its length. So "aGVsbG8" and "aGVsbG8=" both
//   decode, "YQ=" fails at byte 3 (the padded reading runs out mid-quantum),
//   and "aGVsbG8=\n" is an illegal base64url string (length 9, no trailing '=').
// - hex.decode is Go's encoding/hex DecodeString: pairs are read left to
//   right and the first bad byte fails with
//   `encoding/hex: invalid byte: U+XXXX` (Go's %#U form: the character in
//   single quotes when it is printable, so 'g' reads `U+0067 'g'`, a space
//   `U+0020 ' '` and a newline just `U+000A`); a bad last byte of an
//   odd-length string is reported the same way, ahead of the length itself,
//   and only an all-hex odd-length string fails with
//   `encoding/hex: odd length hex string`. Uppercase digits are hex too.
// - Every operand must be a string (eval_type_error via operandOf) except
//   base64.is_valid's, which is false instead. Decode failures are
//   eval_builtin_error `<name>: <Go's words>`; in non-strict mode they leave
//   the call undefined, as usual. None of these names is in the evaluator's
//   SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap holds only the
//   comparison, arithmetic, count and member names), so registration alone
//   is reached — no core file is touched.

import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';

/** The UTF-8 bytes of `s`, a lone surrogate stored as its three-byte encoding, as Go holds it. */
function utf8Bytes(s) {
  const out = [];
  for (let i = 0; i < s.length; i += 1) {
    const cp = s.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return out;
}

/**
 * One rune from `bytes` at `i`, Go's utf8.DecodeRuneInString: [codePoint, size]; an invalid
 * encoding is [0xFFFD, 1] — a bad lead byte, a missing or out-of-range continuation (the second
 * byte's range narrows for E0/ED/F0/F4), or a truncated sequence.
 */
function decodeRune(bytes, i) {
  const b0 = bytes[i];
  if (b0 < 0x80) return [b0, 1];
  let lo = 0x80;
  let hi = 0xbf;
  let size = 0;
  if (b0 >= 0xc2 && b0 < 0xe0) size = 2;
  else if (b0 === 0xe0) { size = 3; lo = 0xa0; }
  else if (b0 > 0xe0 && b0 < 0xed) size = 3;
  else if (b0 === 0xed) { size = 3; hi = 0x9f; }
  else if (b0 > 0xed && b0 < 0xf0) size = 3;
  else if (b0 === 0xf0) { size = 4; lo = 0x90; }
  else if (b0 > 0xf0 && b0 < 0xf4) size = 4;
  else if (b0 === 0xf4) { size = 4; hi = 0x8f; }
  else return [0xfffd, 1];
  if (i + size > bytes.length) return [0xfffd, 1];
  const b1 = bytes[i + 1];
  if (b1 < lo || b1 > hi) return [0xfffd, 1];
  for (let j = 2; j < size; j += 1) {
    const bj = bytes[i + j];
    if (bj < 0x80 || bj > 0xbf) return [0xfffd, 1];
  }
  let cp = size === 2 ? b0 & 0x1f : size === 3 ? b0 & 0x0f : b0 & 0x07;
  for (let j = 1; j < size; j += 1) cp = (cp << 6) | (bytes[i + j] & 0x3f);
  return [cp, size];
}

/** The string Go reads from `bytes`: runes as decoded above, U+FFFD for anything invalid. */
function stringOfBytes(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const [cp, size] = decodeRune(bytes, i);
    out += String.fromCodePoint(cp);
    i += size;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* encoding/base64.                                                    */
/* ------------------------------------------------------------------ */

const STD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function decodeMapOf(alphabet) {
  const map = new Map();
  for (let i = 0; i < alphabet.length; i += 1) map.set(alphabet.charCodeAt(i), i);
  return map;
}
const STD_MAP = decodeMapOf(STD_ALPHABET);
const URL_MAP = decodeMapOf(URL_ALPHABET);

/** Go's CorruptInputError: `offset` is the byte the error names. */
class CorruptInput extends Error {
  constructor(offset) {
    super(`illegal base64 data at input byte ${offset}`);
    this.offset = offset;
  }
}

/** Go's Encoding.Encode over `bytes` with `alphabet`, '=' padding unless `pad` is false. */
function goEncode(bytes, alphabet, pad) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 0x03) << 4) | (b1 >> 4)];
    if (i + 1 < bytes.length) out += alphabet[((b1 & 0x0f) << 2) | (b2 >> 6)];
    else if (pad) out += '=';
    if (i + 2 < bytes.length) out += alphabet[b2 & 0x3f];
    else if (pad) out += '=';
  }
  return out;
}

/**
 * Go's padded Encoding.DecodeString over `bytes` with the alphabet `map`, a port of
 * decodeQuantum: returns the decoded bytes, or throws CorruptInput with Go's offset.
 * '\r' and '\n' are skipped anywhere before the final padded quantum completes;
 * after it, only newlines may follow (any other byte fails at its own index).
 */
function goDecode(bytes, map) {
  const out = [];
  const n = bytes.length;
  let si = 0;
  let j = 0; // data bytes collected in the current quantum
  const dbuf = [0, 0, 0, 0];
  let finished = false; // a padded quantum has completed: the data is over
  for (;;) {
    if (si >= n) {
      if (finished || j === 0) return out;
      throw new CorruptInput(si - j); // a partial quantum at the end of the input
    }
    const c = bytes[si];
    if (finished) {
      if (c === 0x0a || c === 0x0d) { si += 1; continue; }
      throw new CorruptInput(si);
    }
    if (c === 0x0a || c === 0x0d) { si += 1; continue; }
    if (c === 0x3d) { // '='
      if (j === 0 || j === 1) throw new CorruptInput(si);
      if (j === 3) {
        out.push(((dbuf[0] << 2) | (dbuf[1] >> 4)) & 0xff, (((dbuf[1] & 0x0f) << 4) | (dbuf[2] >> 2)) & 0xff);
        si += 1;
        finished = true;
        j = 0;
        continue;
      }
      // j === 2: a second '=' must follow, past any newlines.
      si += 1;
      while (si < n && (bytes[si] === 0x0a || bytes[si] === 0x0d)) si += 1;
      if (si >= n) throw new CorruptInput(si);
      if (bytes[si] !== 0x3d) throw new CorruptInput(si - 1);
      out.push(((dbuf[0] << 2) | (dbuf[1] >> 4)) & 0xff);
      si += 1;
      finished = true;
      j = 0;
      continue;
    }
    const v = map.get(c);
    if (v === undefined) throw new CorruptInput(si);
    dbuf[j] = v;
    j += 1;
    si += 1;
    if (j === 4) {
      out.push(
        ((dbuf[0] << 2) | (dbuf[1] >> 4)) & 0xff,
        (((dbuf[1] & 0x0f) << 4) | (dbuf[2] >> 2)) & 0xff,
        (((dbuf[2] & 0x03) << 6) | dbuf[3]) & 0xff,
      );
      j = 0;
    }
  }
}

/**
 * OPA's ast.Base64UrlDecode over the string `s`, measured against the binary (see the
 * header): returns the decoded bytes (a Uint8Array), or throws an Error whose message
 * is the text after `base64url.decode: ` — either `illegal base64url string: <s>` or
 * Go's `illegal base64 data at input byte N`.
 */
/** A failure of OPA's base64url decode: `message` is the text after `base64url.decode: `. */
class UrlDecodeError extends Error {}

function base64UrlDecodeBytes(s) {
  const bytes = utf8Bytes(s);
  const endsPad = bytes.length > 0 && bytes[bytes.length - 1] === 0x3d;
  if (bytes.length % 4 === 1 && !endsPad) {
    throw new UrlDecodeError(`illegal base64url string: ${s}`);
  }
  let padded = bytes;
  if (!endsPad) {
    if (bytes.length % 4 === 2) padded = [...bytes, 0x3d, 0x3d];
    else if (bytes.length % 4 === 3) padded = [...bytes, 0x3d];
  }
  try {
    return Uint8Array.from(goDecode(padded, URL_MAP));
  } catch (e) {
    if (e instanceof CorruptInput) throw new UrlDecodeError(e.message);
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/* encoding/hex.                                                       */
/* ------------------------------------------------------------------ */

const HEX_DIGITS = '0123456789abcdef';
const PRINTABLE = /[\p{L}\p{M}\p{N}\p{P}\p{S} ]/u;

/** Go's %#U of the byte `b`: `U+XXXX`, plus the character in single quotes when printable. */
function goUFormat(b) {
  let text = `U+${b.toString(16).toUpperCase().padStart(4, '0')}`;
  if (PRINTABLE.test(String.fromCodePoint(b))) {
    // Go's %#U sets the character off in single quotes as it stands — even a
    // quote or a backslash is not escaped (measured: `U+0027 '''`, `U+005C '\'`).
    text += ` '${String.fromCodePoint(b)}'`;
  }
  return text;
}

function hexValue(b) {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  return -1;
}

/** A failure of Go's hex decoder: `message` is the error text exactly as OPA reports it. */
class GoHexError extends Error {}

/**
 * Go's encoding/hex DecodeString over `bytes`: the decoded bytes, or a GoHexError.
 * Pairs are read left to right; an odd length checks its last byte's validity
 * before reporting the length itself.
 */
function goHexDecode(bytes) {
  const out = [];
  const pairs = Math.floor(bytes.length / 2);
  for (let i = 0; i < pairs; i += 1) {
    const hi = hexValue(bytes[i * 2]);
    if (hi < 0) throw new GoHexError(`encoding/hex: invalid byte: ${goUFormat(bytes[i * 2])}`);
    const lo = hexValue(bytes[i * 2 + 1]);
    if (lo < 0) throw new GoHexError(`encoding/hex: invalid byte: ${goUFormat(bytes[i * 2 + 1])}`);
    out.push((hi << 4) | lo);
  }
  if (bytes.length % 2 === 1) {
    const last = bytes[bytes.length - 1];
    if (hexValue(last) < 0) throw new GoHexError(`encoding/hex: invalid byte: ${goUFormat(last)}`);
    throw new GoHexError('encoding/hex: odd length hex string');
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* The builtins.                                                       */
/* ------------------------------------------------------------------ */

/** base64.encode(x): Go's StdEncoding of the UTF-8 bytes of `x`. */
export function base64Encode(s) {
  operandOf('base64.encode', 1, s, 'string');
  return goEncode(utf8Bytes(s), STD_ALPHABET, true);
}

/** base64.decode(x): Go's StdEncoding decode of `x`, as a string. */
export function base64Decode(s) {
  operandOf('base64.decode', 1, s, 'string');
  try {
    return stringOfBytes(goDecode(utf8Bytes(s), STD_MAP));
  } catch (e) {
    if (e instanceof CorruptInput) throw builtinError('base64.decode', e.message);
    throw e;
  }
}

/** base64.is_valid(x): false for a non-string, else whether base64.decode would succeed. */
export function base64IsValid(s) {
  if (typeof s !== 'string') return false;
  try {
    goDecode(utf8Bytes(s), STD_MAP);
    return true;
  } catch (e) {
    if (e instanceof CorruptInput) return false;
    throw e;
  }
}

/** base64url.encode(x): Go's URLEncoding (padded) of the UTF-8 bytes of `x`. */
export function base64UrlEncode(s) {
  operandOf('base64url.encode', 1, s, 'string');
  return goEncode(utf8Bytes(s), URL_ALPHABET, true);
}

/** base64url.encode_no_pad(x): Go's RawURLEncoding of the UTF-8 bytes of `x`. */
export function base64UrlEncodeNoPad(s) {
  operandOf('base64url.encode_no_pad', 1, s, 'string');
  return goEncode(utf8Bytes(s), URL_ALPHABET, false);
}

/** base64url.decode(x): OPA's ast.Base64UrlDecode of `x`, as a string. */
export function base64UrlDecodeString(s) {
  operandOf('base64url.decode', 1, s, 'string');
  try {
    return stringOfBytes(base64UrlDecodeBytes(s));
  } catch (e) {
    if (e instanceof UrlDecodeError) throw builtinError('base64url.decode', e.message);
    throw e;
  }
}

// base64UrlDecode(text): the bytes of the base64url `text`, padded or not, or null.
export function base64UrlDecode(text) {
  if (typeof text !== 'string') return null;
  try {
    return base64UrlDecodeBytes(text);
  } catch {
    return null;
  }
}

/** hex.encode(x): lowercase hex of the UTF-8 bytes of `x`. */
export function hexEncode(s) {
  operandOf('hex.encode', 1, s, 'string');
  let out = '';
  for (const b of utf8Bytes(s)) out += HEX_DIGITS[b >> 4] + HEX_DIGITS[b & 0x0f];
  return out;
}

/** hex.decode(x): Go's encoding/hex decode of `x`, as a string. */
export function hexDecode(s) {
  operandOf('hex.decode', 1, s, 'string');
  try {
    return stringOfBytes(goHexDecode(utf8Bytes(s)));
  } catch (e) {
    if (e instanceof GoHexError) throw builtinError('hex.decode', e.message);
    throw e;
  }
}

defineBuiltin('base64.encode', { fn: ([s]) => base64Encode(s) });
defineBuiltin('base64.decode', { fn: ([s]) => base64Decode(s) });
defineBuiltin('base64.is_valid', { fn: ([s]) => base64IsValid(s) });
defineBuiltin('base64url.encode', { fn: ([s]) => base64UrlEncode(s) });
defineBuiltin('base64url.encode_no_pad', { fn: ([s]) => base64UrlEncodeNoPad(s) });
defineBuiltin('base64url.decode', { fn: ([s]) => base64UrlDecodeString(s) });
defineBuiltin('hex.encode', { fn: ([s]) => hexEncode(s) });
defineBuiltin('hex.decode', { fn: ([s]) => hexDecode(s) });
