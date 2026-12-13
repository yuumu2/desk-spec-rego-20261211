// L072-uri: uri.parse, uri.is_valid (Go's net/url, as OPA v1.23.0's uribuiltins expose them).
// Its row is in DESIGN.md "Leaves".
//
// Everything below is a byte-level port of Go 1.27's net/url Parse (the version the real
// OPA v1.23.0 binary is built with), measured exhaustively against that binary before
// implementation. The pipeline, in the order errors surface:
//
//   1. The fragment is cut at the first '#' — but only unescaped at the very end, so an
//      authority or path error beats a bad fragment escape, while the fragment error itself
//      quotes the whole original string. Every other error quotes the string with the
//      fragment already removed.
//   2. A control byte (below 0x20, or 0x7F) in the string as cut fails with
//      `net/url: invalid control character in URL`; the fragment itself is exempt.
//   3. getScheme: a letter, then letters/digits/'+'/'-'/'.', then ':'. A ':' first is
//      `missing protocol scheme`; any other byte first means no scheme at all. The scheme
//      is lowercased.
//   4. The query is cut at the first '?' (a lone trailing '?' is ForceQuery, which OPA
//      does not emit); RawQuery stands raw, never validated.
//   5. A rest starting with "//" has an authority: [userinfo@]host, split at the LAST '@'
//      and the first '/'. The host is fully validated before the userinfo is looked at.
//      A rest not starting with '/' when a scheme is present is the opaque part, taken
//      whole; with no scheme, a ':' in its first segment fails with
//      `first path segment in URL cannot contain colon`.
//   6. setPath unescapes the path (encodePath); raw_path is the input text when Go's
//      escape of the decoded path would differ from it, else the decoded path — which is
//      exactly u.RawPath-or-Path (NOT u.EscapedPath()).
//   7. The fragment is unescaped (encodeFragment).
//
// parseHost: a '[' that does not open the host, or a second one, is `invalid IP-literal`.
// A bracketed host is [content]portpart with the ']' found by LastIndex: the port part is
// checked first (`invalid port "<part>" after host` — validOptionalPort: empty, or ':' +
// ASCII digits), then the content is split at its first "%25" and each part passes one
// left-to-right scan combining unescaping and the host-name character check (a byte of
// " \^`{|}" fails with `invalid character "<c>" in host name`): the address part uses the
// host rule (a %-decoded byte must be >= 0x80 or '%' itself, else the EscapeError stands),
// the zone part the zone rule (a decoded byte may not be a control, DEL, non-ASCII, or one
// of #/?@\^`{|}). The joined text must then satisfy netip.ParseAddr — a plain IPv4 result
// is `invalid IP-literal` again. A reg-name host is scanned the same way after its port
// is split off: for http/https the port splits at the FIRST ':' and the whole remainder
// must be a valid port; for any other scheme (or none) it splits at the LAST ':' — a
// valid trailing port peels off a colon-bearing hostname (ftp://a:b:80/ has hostname
// "a:b"), an invalid one fails naming only that last remainder. Host characters are
// otherwise unchecked (']', '"', '<' all stand). The userinfo, checked last, must satisfy
// validUserinfo on the raw text of both its parts (letters, digits and
// -._~!$&'()*+,;=:@ plus '%' escapes) — `net/url: invalid userinfo` — before its username
// and password are unescaped (encodeUserPassword: any byte).
//
// uri.parse emits an object with only the non-empty components among scheme, hostname
// (brackets stripped, zone kept), port, path, raw_path, raw_query and fragment; the
// userinfo and the opaque part are dropped. uri.is_valid is false for a non-string and
// for the empty string, and otherwise reports whether uri.parse would succeed (it never
// raises, even in strict mode). Operand 1 of uri.parse must be a string (eval_type_error).
// Neither name is in the evaluator's SIMPLE_BUILTINS stopgap at cee8630, so registration
// alone is reached.

import { builtinError, operandOf } from '../core/operands.js';
import { defineBuiltin } from '../core/registry.js';
import { objectOf } from '../core/value.js';

const PARSE_NAME = 'uri.parse';
const HEX = '0123456789ABCDEF';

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

const GO_ESCAPES = { 0x07: '\\a', 0x08: '\\b', 0x09: '\\t', 0x0a: '\\n', 0x0b: '\\v', 0x0c: '\\f', 0x0d: '\\r' };
const PRINTABLE = /[\p{L}\p{M}\p{N}\p{P}\p{S} ]/u;

/**
 * Go's strconv.Quote of the byte string `bytes`: printable runes stand (a '"' or '\' is
 * backslashed, the named control escapes are used), a byte that is not a whole printable
 * rune becomes \xNN, and a non-printable rune becomes \uXXXX / \UXXXXXXXX.
 */
function goQuote(bytes) {
  let out = '"';
  for (let i = 0; i < bytes.length;) {
    const [cp, size] = decodeRune(bytes, i);
    if (size === 1 && cp === 0xfffd && bytes[i] >= 0x80) {
      out += `\\x${HEX[bytes[i] >> 4]}${HEX[bytes[i] & 0x0f]}`.toLowerCase();
    } else if (cp === 0x22) out += '\\"';
    else if (cp === 0x5c) out += '\\\\';
    else if (GO_ESCAPES[cp] !== undefined) out += GO_ESCAPES[cp];
    else if (PRINTABLE.test(String.fromCodePoint(cp))) out += String.fromCodePoint(cp);
    else if (cp < 0x80) out += `\\x${HEX[cp >> 4]}${HEX[cp & 0x0f]}`.toLowerCase();
    else if (cp <= 0xffff) out += `\\u${cp.toString(16).padStart(4, '0')}`;
    else out += `\\U${cp.toString(16).padStart(8, '0')}`;
    i += size;
  }
  return `${out}"`;
}

function hexVal(b) {
  if (b >= 0x30 && b <= 0x39) return b - 0x30;
  if (b >= 0x61 && b <= 0x66) return b - 0x61 + 10;
  if (b >= 0x41 && b <= 0x46) return b - 0x41 + 10;
  return -1;
}
const isHexByte = (b) => hexVal(b) >= 0;
const isDigitByte = (b) => b >= 0x30 && b <= 0x39;

/** A Go parse failure: `message` is the full text after `uri.parse: `. */
class GoParseError extends Error {}

/** `parse "<url>": <inner>` as a GoParseError, quoting the given url bytes Go's way. */
function parseFail(urlBytes, inner) {
  return new GoParseError(`parse ${goQuote(urlBytes)}: ${inner}`);
}

/** Go's EscapeError text for the escape starting at byte `i` of `bytes`. */
function escapeErrorText(bytes, i) {
  return `invalid URL escape ${goQuote(bytes.slice(i, i + 3))}`;
}

/**
 * Go's unescape over `bytes` in `mode` ('path', 'fragment', 'user' — no byte rule).
 * Throws GoParseError carrying the bare EscapeError text (the caller wraps it).
 * The host and zone modes live in unescapeHostLike below, interleaved with the
 * host-name character scan, because Go reaches those failures in byte order.
 */
function unescapeBytes(bytes, mode) {
  void mode;
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b !== 0x25) { out.push(b); continue; }
    const hi = i + 1 < bytes.length ? hexVal(bytes[i + 1]) : -1;
    const lo = i + 2 < bytes.length ? hexVal(bytes[i + 2]) : -1;
    if (hi < 0 || lo < 0) throw new GoParseError(escapeErrorText(bytes, i));
    out.push((hi << 4) | lo);
    i += 2;
  }
  return out;
}

const HOST_BAD_CHARS = new Set([0x20, 0x5c, 0x5e, 0x60, 0x7b, 0x7c, 0x7d]); // space \ ^ ` { | }
// Bytes a %-escape may not decode to in a zone (Go's encodeZone rule): controls, DEL,
// non-ASCII bytes, and # / ? @ \ ^ ` { | }.
const ZONE_BAD_DECODED = (b) => b < 0x20 || b >= 0x7f
  || b === 0x23 || b === 0x2f || b === 0x3f || b === 0x40
  || b === 0x5c || b === 0x5e || b === 0x60 || b === 0x7b || b === 0x7c || b === 0x7d;

/**
 * The single left-to-right pass parseHost runs over a reg-name host, a bracketed
 * address part ('host' rule: a decoded byte must be >= 0x80 or '%' itself) or a
 * bracketed zone part ('zone' rule: ZONE_BAD_DECODED). A raw byte of HOST_BAD_CHARS
 * fails with `invalid character "<c>" in host name`; a '%' must be two hex digits and
 * satisfy the mode's decoded-byte rule (the EscapeError otherwise) — whichever comes
 * first in the string is the failure Go reports. Returns the decoded bytes; failures
 * are GoParseError already wrapped in the `parse "<url>":` form.
 */
function unescapeHostLike(bytes, urlBytes, mode) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if (b === 0x25) {
      const hi = i + 1 < bytes.length ? hexVal(bytes[i + 1]) : -1;
      const lo = i + 2 < bytes.length ? hexVal(bytes[i + 2]) : -1;
      if (hi < 0 || lo < 0) throw parseFail(urlBytes, escapeErrorText(bytes, i));
      const decoded = (hi << 4) | lo;
      const bad = mode === 'host'
        ? decoded < 0x80 && decoded !== 0x25
        : ZONE_BAD_DECODED(decoded);
      if (bad) throw parseFail(urlBytes, escapeErrorText(bytes, i));
      out.push(decoded);
      i += 2;
    } else if (HOST_BAD_CHARS.has(b)) {
      throw parseFail(urlBytes, `invalid character ${goQuote([b])} in host name`);
    } else {
      out.push(b);
    }
  }
  return out;
}

/** Whether byte `b` must be escaped in encodePath mode (Go's shouldEscape). */
function shouldEscapePath(b) {
  if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39)) return false;
  switch (b) {
    case 0x2d: case 0x5f: case 0x2e: case 0x7e: return false; // - _ . ~
    case 0x24: case 0x26: case 0x2b: case 0x2c: case 0x2f: // $ & + , /
    case 0x3a: case 0x3b: case 0x3d: case 0x40: return false; // : ; = @
    default: return true;
  }
}

/** Go's escape(bytes, encodePath): %XX uppercase for the bytes shouldEscapePath rejects. */
function escapePathBytes(bytes) {
  const out = [];
  for (const b of bytes) {
    if (shouldEscapePath(b)) out.push(0x25, HEX.charCodeAt(b >> 4), HEX.charCodeAt(b & 0x0f));
    else out.push(b);
  }
  return out;
}

const bytesEqual = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/* ------------------------------------------------------------------ */
/* netip.ParseAddr (the bracketed-host check), byte-level port.        */
/* Throws GoParseError carrying `ParseAddr("<in>"): <msg>` text.       */
/* ------------------------------------------------------------------ */

function addrFail(inBytes, msg, atBytes) {
  let text = `ParseAddr(${goQuote(inBytes)}): ${msg}`;
  if (atBytes && atBytes.length > 0) text += ` (at ${goQuote(atBytes)})`;
  return new GoParseError(text);
}

/**
 * Go's parseIPv4 over bytes[start..]: returns nothing (validity only — the caller keeps the
 * text as written). Errors quote the full `inBytes` as `in`, and `at` as a suffix of the
 * field being read, exactly as netip builds them.
 */
function parseIPv4Bytes(bytes, start, inBytes) {
  let pos = 0; // fields stored
  let val = 0;
  let digits = 0;
  let fieldStart = start;
  for (let i = start; i < bytes.length; i += 1) {
    // A fifth field, whatever its first byte, is too long — ahead of its own checks.
    if (pos === 4) throw addrFail(inBytes, 'IPv4 address too long');
    const b = bytes[i];
    if (b === 0x2e) { // '.'
      if (digits === 0) {
        throw addrFail(inBytes, 'IPv4 field must have at least one digit', bytes.slice(fieldStart));
      }
      pos += 1;
      val = 0;
      digits = 0;
      fieldStart = i + 1;
    } else if (isDigitByte(b)) {
      if (digits > 0 && bytes[fieldStart] === 0x30) {
        throw addrFail(inBytes, 'IPv4 field has octet with leading zero');
      }
      val = val * 10 + (b - 0x30);
      if (val > 255) throw addrFail(inBytes, 'IPv4 field has value >255');
      digits += 1;
    } else {
      throw addrFail(inBytes, 'unexpected character', bytes.slice(i));
    }
  }
  if (digits === 0) {
    // The string ended on a '.': the empty last field is reported from its dot.
    throw addrFail(inBytes, 'IPv4 field must have at least one digit', bytes.slice(fieldStart - 1));
  }
  if (pos < 3) throw addrFail(inBytes, 'IPv4 address too short');
  if (pos === 4) throw addrFail(inBytes, 'IPv4 address too long');
}

/**
 * Go's parseIPv6 over the full byte string `inBytes` (zone split happens inside, on the
 * first '%'; error `in` stays the full string while `at` is taken from the zone-stripped
 * text). Returns nothing on success.
 */
function parseIPv6Bytes(inBytes) {
  let bytes = inBytes;
  const pct = bytes.indexOf(0x25);
  if (pct >= 0) {
    const addrPart = bytes.slice(0, pct);
    if (!addrPart.includes(0x3a)) throw addrFail(inBytes, 'missing IPv6 address');
    if (pct === bytes.length - 1) throw addrFail(inBytes, 'zone must be a non-empty string');
    bytes = addrPart;
  }
  let i = 0;
  let ellipsis = -1;
  let j = 0; // bytes of address filled
  if (bytes.length > 0 && bytes[0] === 0x3a) { // ':'
    if (bytes.length === 1 || bytes[1] !== 0x3a) {
      throw addrFail(inBytes, 'each colon-separated field must have at least one digit', bytes);
    }
    ellipsis = 0;
    i = 2;
    if (i === bytes.length) return; // "::"
  }
  for (;;) {
    const fieldStart = i;
    let digits = 0;
    while (i < bytes.length && isHexByte(bytes[i])) {
      i += 1;
      digits += 1;
      if (digits > 4) {
        throw addrFail(inBytes, 'each group must have 4 or less digits', bytes.slice(fieldStart));
      }
    }
    if (digits === 0) {
      throw addrFail(inBytes, 'each colon-separated field must have at least one digit', bytes.slice(fieldStart));
    }
    if (i < bytes.length && bytes[i] === 0x2e) { // '.': an embedded IPv4 tail
      if ((ellipsis < 0 && j !== 12) || j + 4 > 16) {
        throw addrFail(inBytes, 'embedded IPv4 address must replace the final 2 fields of the address', bytes.slice(fieldStart));
      }
      parseIPv4Bytes(bytes, fieldStart, inBytes);
      j += 4;
      i = bytes.length;
      break;
    }
    j += 2;
    if (i === bytes.length) break;
    if (bytes[i] !== 0x3a) {
      throw addrFail(inBytes, 'unexpected character, want colon', bytes.slice(i));
    }
    if (i === bytes.length - 1) {
      throw addrFail(inBytes, 'colon must be followed by more characters', bytes.slice(i));
    }
    i += 1;
    if (bytes[i] === 0x3a) { // ':'
      if (ellipsis >= 0) throw addrFail(inBytes, 'multiple :: in address', bytes.slice(i));
      ellipsis = j;
      i += 1;
      if (i === bytes.length) break;
    }
    if (j >= 16) break;
  }
  if (i < bytes.length) throw addrFail(inBytes, 'trailing garbage after address', bytes.slice(i));
  if (ellipsis < 0 && j !== 16) throw addrFail(inBytes, 'address string too short');
  if (ellipsis >= 0 && j === 16) {
    throw addrFail(inBytes, 'the :: must expand to at least one field of zeros');
  }
}

/**
 * Go's netip.ParseAddr over `bytes`: dispatches on the first '.' or ':'.
 * Returns 'ipv4' or 'ipv6'; throws GoParseError with the ParseAddr text.
 */
function parseAddrBytes(bytes) {
  if (bytes.length === 0) throw addrFail(bytes, 'unable to parse IP');
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x2e) { parseIPv4Bytes(bytes, 0, bytes); return 'ipv4'; }
    if (bytes[i] === 0x3a || bytes[i] === 0x25) { parseIPv6Bytes(bytes); return 'ipv6'; }
  }
  throw addrFail(bytes, 'unable to parse IP');
}

/* ------------------------------------------------------------------ */
/* net/url Parse.                                                      */
/* ------------------------------------------------------------------ */

/** Go's validOptionalPort over the raw port part ("" or ':'-led): ASCII digits only. */
function validOptionalPort(bytes) {
  if (bytes.length === 0) return true;
  if (bytes[0] !== 0x3a) return false;
  for (let i = 1; i < bytes.length; i += 1) if (!isDigitByte(bytes[i])) return false;
  return true;
}

function portError(urlBytes, portBytes) {
  return parseFail(urlBytes, `invalid port ${goQuote(portBytes)} after host`);
}

/**
 * Go's parseHost over the raw host bytes: returns { hostnameBytes, portBytes } with the
 * hostname decoded (brackets stripped) and the port without its ':'. Throws GoParseError
 * already wrapped in the `parse "<url>":` form.
 */
function parseHostBytes(host, urlBytes, scheme) {
  if (host.includes(0x5b)) { // '['
    if (host[0] !== 0x5b || host.indexOf(0x5b, 1) >= 0) {
      throw parseFail(urlBytes, 'invalid IP-literal');
    }
    let close = -1;
    for (let i = host.length - 1; i >= 0; i -= 1) if (host[i] === 0x5d) { close = i; break; }
    if (close < 0) throw parseFail(urlBytes, "missing ']' in host");
    const portPart = host.slice(close + 1);
    if (!validOptionalPort(portPart)) throw portError(urlBytes, portPart);
    const content = host.slice(1, close);
    // Split at the first "%25": address part before it, zone part after it.
    let addrRaw = content;
    let zoneRaw = null;
    for (let i = 0; i + 2 < content.length; i += 1) {
      if (content[i] === 0x25 && content[i + 1] === 0x32 && content[i + 2] === 0x35) {
        addrRaw = content.slice(0, i);
        zoneRaw = content.slice(i + 3);
        break;
      }
    }
    const addr = unescapeHostLike(addrRaw, urlBytes, 'host');
    const zone = zoneRaw === null ? null : unescapeHostLike(zoneRaw, urlBytes, 'zone');
    const ipBytes = zone === null ? addr : [...addr, 0x25, ...zone];
    let kind;
    try {
      kind = parseAddrBytes(ipBytes);
    } catch (e) {
      if (e instanceof GoParseError) throw parseFail(urlBytes, `invalid host: ${e.message}`);
      throw e;
    }
    if (kind === 'ipv4') throw parseFail(urlBytes, 'invalid IP-literal');
    return { hostnameBytes: ipBytes, portBytes: portPart.length > 0 ? portPart.slice(1) : [] };
  }
  // Reg-name host: for http/https the port splits at the FIRST ':' and the whole
  // remainder must be a valid port; for every other scheme (or none) it splits at
  // the LAST ':' — a valid trailing port is peeled off a colon-bearing hostname,
  // and an invalid one fails naming only that last remainder.
  const strictScheme = scheme === 'http' || scheme === 'https';
  const colon = strictScheme ? host.indexOf(0x3a) : host.lastIndexOf(0x3a);
  let hostPart = host;
  let portPart = [];
  if (colon >= 0) {
    portPart = host.slice(colon);
    if (!validOptionalPort(portPart)) throw portError(urlBytes, portPart);
    hostPart = host.slice(0, colon);
  }
  const decoded = unescapeHostLike(hostPart, urlBytes, 'host');
  return { hostnameBytes: decoded, portBytes: portPart.length > 0 ? portPart.slice(1) : [] };
}

const USERINFO_OK = new Set(utf8Bytes("-._~!$&'()*+,;=:@%"));

/** Go's validUserinfo over the raw userinfo bytes (letters/digits stand, plus USERINFO_OK). */
function validUserinfo(bytes) {
  for (const b of bytes) {
    if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39)) continue;
    if (b < 0x80 && USERINFO_OK.has(b)) continue;
    return false;
  }
  return true;
}

/**
 * Go's parseAuthority over the raw authority bytes: the host is fully validated first,
 * then the userinfo. Returns { hostnameBytes, portBytes }.
 */
function parseAuthorityBytes(authority, urlBytes, scheme) {
  let userinfo = null;
  let host = authority;
  const at = authority.lastIndexOf(0x40); // '@'
  if (at >= 0) {
    userinfo = authority.slice(0, at);
    host = authority.slice(at + 1);
  }
  const parsed = parseHostBytes(host, urlBytes, scheme);
  if (userinfo !== null) {
    const colon = userinfo.indexOf(0x3a);
    const username = colon >= 0 ? userinfo.slice(0, colon) : userinfo;
    const password = colon >= 0 ? userinfo.slice(colon + 1) : null;
    // Go checks the raw text of both parts before unescaping either.
    if (!validUserinfo(username) || (password !== null && !validUserinfo(password))) {
      throw parseFail(urlBytes, 'net/url: invalid userinfo');
    }
    try {
      unescapeBytes(username, 'user');
      if (password !== null) unescapeBytes(password, 'user');
    } catch (e) {
      if (e instanceof GoParseError) throw parseFail(urlBytes, e.message);
      throw e;
    }
  }
  return parsed;
}

/** Go's getScheme over bytes: { scheme, rest } or { rest } (no scheme); throws on ':' first. */
function getScheme(bytes, urlBytes) {
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    if ((b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a)) continue;
    if (isDigitByte(b) || b === 0x2b || b === 0x2d || b === 0x2e) { // digit + - .
      if (i === 0) return { rest: bytes };
      continue;
    }
    if (b === 0x3a) { // ':'
      if (i === 0) throw parseFail(urlBytes, 'missing protocol scheme');
      return { scheme: bytes.slice(0, i), rest: bytes.slice(i + 1) };
    }
    return { rest: bytes };
  }
  return { rest: bytes };
}

/**
 * Go's url.Parse of the string `s`, returning the [key, value] pairs OPA emits (only the
 * non-empty components, in OPA's key set). Throws GoParseError with the full
 * `parse "<url>": <inner>` message text.
 */
function goParse(s) {
  const rawBytes = utf8Bytes(s);
  // 1. Cut the fragment (unescaped last); errors from here quote the cut string.
  let fragRaw = null;
  let rest0 = rawBytes;
  const hash = rawBytes.indexOf(0x23); // '#'
  if (hash >= 0) {
    fragRaw = rawBytes.slice(hash + 1);
    rest0 = rawBytes.slice(0, hash);
  }
  const urlBytes = rest0;
  // 2. Control bytes — in the string as cut; the fragment itself is exempt.
  for (const b of rest0) {
    if (b < 0x20 || b === 0x7f) {
      throw parseFail(urlBytes, 'net/url: invalid control character in URL');
    }
  }
  // 3. Scheme.
  const { scheme: schemeBytes, rest: afterScheme } = getScheme(rest0, urlBytes);
  const scheme = schemeBytes === undefined
    ? ''
    : stringOfBytes(schemeBytes).toLowerCase();
  let rest = afterScheme;
  // 4. Query.
  let rawQuery = '';
  let forceQuery = false;
  if (rest.length > 0 && rest[rest.length - 1] === 0x3f && rest.filter((b) => b === 0x3f).length === 1) {
    forceQuery = true;
    rest = rest.slice(0, -1);
  } else {
    const q = rest.indexOf(0x3f);
    if (q >= 0) {
      rawQuery = stringOfBytes(rest.slice(q + 1));
      rest = rest.slice(0, q);
    }
  }
  void forceQuery;
  // 5. Authority or opaque or relative path.
  let hostnameBytes = [];
  let portBytes = [];
  let pathRaw = null; // null when the rest is opaque (no path at all)
  // With no scheme, a rest starting with "///" is a path, not an empty authority.
  const authorityForm = rest.length >= 2 && rest[0] === 0x2f && rest[1] === 0x2f
    && !(scheme === '' && rest.length >= 3 && rest[2] === 0x2f);
  if (authorityForm) { // "//"
    const after = rest.slice(2);
    const slash = after.indexOf(0x2f);
    const authority = slash >= 0 ? after.slice(0, slash) : after;
    pathRaw = slash >= 0 ? after.slice(slash) : [];
    const parsed = parseAuthorityBytes(authority, urlBytes, scheme);
    hostnameBytes = parsed.hostnameBytes;
    portBytes = parsed.portBytes;
  } else if (!(rest.length > 0 && rest[0] === 0x2f)) { // not starting with '/'
    if (scheme !== '') {
      pathRaw = null; // opaque: taken whole, never validated, never emitted
    } else {
      const slash = rest.indexOf(0x2f);
      const segment = slash >= 0 ? rest.slice(0, slash) : rest;
      if (segment.includes(0x3a)) {
        throw parseFail(urlBytes, 'first path segment in URL cannot contain colon');
      }
      pathRaw = rest;
    }
  } else {
    pathRaw = rest;
  }
  // 6. Path.
  let path = '';
  let rawPath = '';
  if (pathRaw !== null) {
    let decoded;
    try {
      decoded = unescapeBytes(pathRaw, 'path');
    } catch (e) {
      if (e instanceof GoParseError) throw parseFail(urlBytes, e.message);
      throw e;
    }
    path = stringOfBytes(decoded);
    rawPath = bytesEqual(escapePathBytes(decoded), pathRaw) ? path : stringOfBytes(pathRaw);
  }
  // 7. Fragment, unescaped last; its error quotes the full original string.
  let fragment = '';
  if (fragRaw !== null) {
    let decoded;
    try {
      decoded = unescapeBytes(fragRaw, 'fragment');
    } catch (e) {
      if (e instanceof GoParseError) throw parseFail(rawBytes, e.message);
      throw e;
    }
    fragment = stringOfBytes(decoded);
  }
  const pairs = [];
  if (scheme !== '') pairs.push(['scheme', scheme]);
  const hostname = stringOfBytes(hostnameBytes);
  if (hostname !== '') pairs.push(['hostname', hostname]);
  const port = stringOfBytes(portBytes);
  if (port !== '') pairs.push(['port', port]);
  if (path !== '') pairs.push(['path', path]);
  if (path !== '') pairs.push(['raw_path', rawPath]);
  if (rawQuery !== '') pairs.push(['raw_query', rawQuery]);
  if (fragment !== '') pairs.push(['fragment', fragment]);
  return pairs;
}

/** uri.parse: Go's url.Parse as OPA exposes it (see the header for the emitted keys). */
export function uriParse(s) {
  operandOf(PARSE_NAME, 1, s, 'string');
  try {
    return objectOf(goParse(s));
  } catch (e) {
    if (e instanceof GoParseError) throw builtinError(PARSE_NAME, e.message);
    throw e;
  }
}

/** uri.is_valid: false for a non-string or the empty string, else whether uri.parse succeeds. */
export function uriIsValid(s) {
  if (typeof s !== 'string' || s === '') return false;
  try {
    goParse(s);
    return true;
  } catch (e) {
    if (e instanceof GoParseError) return false;
    throw e;
  }
}

defineBuiltin('uri.parse', { fn: ([s]) => uriParse(s) });
defineBuiltin('uri.is_valid', { fn: ([s]) => uriIsValid(s) });
