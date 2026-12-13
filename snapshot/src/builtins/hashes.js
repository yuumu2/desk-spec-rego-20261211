// L086-hashes: crypto.md5, crypto.sha1, crypto.sha256 in plain JavaScript. Its row is in
// DESIGN.md "Leaves".
//
// Everything below is measured against the real OPA v1.23.0 binary (Go's crypto/md5,
// crypto/sha1 and crypto/sha256 underneath), never guessed:
//
// - Each builtin hashes the UTF-8 bytes of its string operand and returns the digest as
//   lowercase hex (32, 40 and 64 characters respectively): crypto.md5("lorem ipsum") is
//   "80a751fde577028640c419000e33eba6", crypto.sha1("lorem ipsum") is
//   "bfb7759a67daeb65410490b4d98bb9da7d1ea2ce", crypto.sha256("lorem ipsum") is
//   "5e2bf57d3f40c4b6df69daf1936cb766f832374b4fc0259a7cbff06e2f70f269".
// - The algorithms are implemented from scratch in plain JavaScript below (MD5 per
//   RFC 1321, SHA-1 and SHA-256 per FIPS 180-4): the campaign bans the `crypto` global,
//   and no ready-made digest is used anywhere. Padding is the Merkle–Damgård rule both
//   families share: a 0x80 byte, zeros, then the message bit length — little-endian
//   64-bit for MD5, big-endian 64-bit for SHA-1/SHA-256.
// - Every operand must be a string (eval_type_error via operandOf:
//   `crypto.md5: operand 1 must be string but got number`); a string operand never
//   fails, so there is no eval_builtin_error case. None of these names is in the
//   evaluator's SIMPLE_BUILTINS stopgap at cee8630 (checked: the stopgap holds only
//   the comparison, arithmetic, count and member names), so registration alone is
//   reached — no core file is touched.

import { operandOf } from '../core/operands.js';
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

const HEX_DIGITS = '0123456789abcdef';

function hexOf(bytes) {
  let out = '';
  for (const b of bytes) out += HEX_DIGITS[b >> 4] + HEX_DIGITS[b & 0x0f];
  return out;
}

function wordsToBytesBE(words) {
  const out = [];
  for (const w of words) out.push((w >>> 24) & 0xff, (w >>> 16) & 0xff, (w >>> 8) & 0xff, w & 0xff);
  return out;
}

function wordsToBytesLE(words) {
  const out = [];
  for (const w of words) out.push(w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff);
  return out;
}

/**
 * The padded message: `bytes`, a 0x80 byte, zeros up to 56 mod 64, then the bit
 * length as a 64-bit integer — little-endian when `littleEndianLength` (MD5),
 * big-endian otherwise (SHA-1, SHA-256). Lengths here stay far below 2^53 bits,
 * so the split into low/high 32-bit halves is exact.
 */
function pad(bytes, littleEndianLength) {
  const bitLenLo = (bytes.length << 3) >>> 0;
  const bitLenHi = Math.floor(bytes.length / 0x20000000) >>> 0;
  const out = [...bytes, 0x80];
  while (out.length % 64 !== 56) out.push(0);
  const lenWords = littleEndianLength ? [bitLenLo, bitLenHi] : [bitLenHi, bitLenLo];
  for (const w of lenWords) {
    if (littleEndianLength) out.push(w & 0xff, (w >>> 8) & 0xff, (w >>> 16) & 0xff, (w >>> 24) & 0xff);
    else out.push((w >>> 24) & 0xff, (w >>> 16) & 0xff, (w >>> 8) & 0xff, w & 0xff);
  }
  return out;
}

const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
const rotr = (x, n) => ((x >>> n) | (x << (32 - n))) >>> 0;

/* ------------------------------------------------------------------ */
/* MD5 (RFC 1321).                                                     */
/* ------------------------------------------------------------------ */

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];
const MD5_K = [
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

function md5Bytes(bytes) {
  const msg = pad(bytes, true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  for (let off = 0; off < msg.length; off += 64) {
    const m = [];
    for (let j = 0; j < 16; j += 1) {
      m.push((msg[off + j * 4] | (msg[off + j * 4 + 1] << 8) | (msg[off + j * 4 + 2] << 16) | (msg[off + j * 4 + 3] << 24)) >>> 0);
    }
    let a = a0; let b = b0; let c = c0; let d = d0;
    for (let i = 0; i < 64; i += 1) {
      let f; let g;
      if (i < 16) { f = (b & c) | (~b & d); g = i; }
      else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
      else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
      else { f = c ^ (b | ~d); g = (7 * i) % 16; }
      const tmp = d;
      d = c;
      c = b;
      b = (b + rotl((a + f + MD5_K[i] + m[g]) >>> 0, MD5_S[i])) >>> 0;
      a = tmp;
    }
    a0 = (a0 + a) >>> 0;
    b0 = (b0 + b) >>> 0;
    c0 = (c0 + c) >>> 0;
    d0 = (d0 + d) >>> 0;
  }
  return wordsToBytesLE([a0, b0, c0, d0]);
}

/* ------------------------------------------------------------------ */
/* SHA-1 (FIPS 180-4).                                                 */
/* ------------------------------------------------------------------ */

function sha1Bytes(bytes) {
  const msg = pad(bytes, false);
  let h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0];
  const w = new Array(80);
  for (let off = 0; off < msg.length; off += 64) {
    for (let j = 0; j < 16; j += 1) {
      w[j] = ((msg[off + j * 4] << 24) | (msg[off + j * 4 + 1] << 16) | (msg[off + j * 4 + 2] << 8) | msg[off + j * 4 + 3]) >>> 0;
    }
    for (let j = 16; j < 80; j += 1) w[j] = rotl(w[j - 3] ^ w[j - 8] ^ w[j - 14] ^ w[j - 16], 1);
    let [a, b, c, d, e] = h;
    for (let i = 0; i < 80; i += 1) {
      let f; let k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc; }
      else { f = b ^ c ^ d; k = 0xca62c1d6; }
      const tmp = (rotl(a, 5) + f + e + k + w[i]) >>> 0;
      e = d; d = c; c = rotl(b, 30); b = a; a = tmp;
    }
    h = [(h[0] + a) >>> 0, (h[1] + b) >>> 0, (h[2] + c) >>> 0, (h[3] + d) >>> 0, (h[4] + e) >>> 0];
  }
  return wordsToBytesBE(h);
}

/* ------------------------------------------------------------------ */
/* SHA-256 (FIPS 180-4).                                               */
/* ------------------------------------------------------------------ */

const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Bytes(bytes) {
  const msg = pad(bytes, false);
  let h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let j = 0; j < 16; j += 1) {
      w[j] = ((msg[off + j * 4] << 24) | (msg[off + j * 4 + 1] << 16) | (msg[off + j * 4 + 2] << 8) | msg[off + j * 4 + 3]) >>> 0;
    }
    for (let j = 16; j < 64; j += 1) {
      const s0 = rotr(w[j - 15], 7) ^ rotr(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rotr(w[j - 2], 17) ^ rotr(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    h = [(h[0] + a) >>> 0, (h[1] + b) >>> 0, (h[2] + c) >>> 0, (h[3] + d) >>> 0,
      (h[4] + e) >>> 0, (h[5] + f) >>> 0, (h[6] + g) >>> 0, (h[7] + hh) >>> 0];
  }
  return wordsToBytesBE(h);
}

/* ------------------------------------------------------------------ */
/* The builtins.                                                       */
/* ------------------------------------------------------------------ */

// digest(algorithm, bytes): the digest (a Uint8Array) of `bytes` under md5, sha1 or sha256.
export function digest(algorithm, bytes) {
  const list = Array.from(bytes ?? []);
  if (algorithm === 'md5') return Uint8Array.from(md5Bytes(list));
  if (algorithm === 'sha1') return Uint8Array.from(sha1Bytes(list));
  if (algorithm === 'sha256') return Uint8Array.from(sha256Bytes(list));
  throw new Error(`unknown hash algorithm: ${algorithm}`);
}

/** crypto.md5(x): the MD5 digest of the UTF-8 bytes of `x`, lowercase hex. */
export function cryptoMd5(s) {
  operandOf('crypto.md5', 1, s, 'string');
  return hexOf(md5Bytes(utf8Bytes(s)));
}

/** crypto.sha1(x): the SHA-1 digest of the UTF-8 bytes of `x`, lowercase hex. */
export function cryptoSha1(s) {
  operandOf('crypto.sha1', 1, s, 'string');
  return hexOf(sha1Bytes(utf8Bytes(s)));
}

/** crypto.sha256(x): the SHA-256 digest of the UTF-8 bytes of `x`, lowercase hex. */
export function cryptoSha256(s) {
  operandOf('crypto.sha256', 1, s, 'string');
  return hexOf(sha256Bytes(utf8Bytes(s)));
}

defineBuiltin('crypto.md5', { fn: ([s]) => cryptoMd5(s) });
defineBuiltin('crypto.sha1', { fn: ([s]) => cryptoSha1(s) });
defineBuiltin('crypto.sha256', { fn: ([s]) => cryptoSha256(s) });
