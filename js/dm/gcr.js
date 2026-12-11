// Group-coded recording for the disk computer's two drives: a 5¼-inch 140K disk (35 tracks of 16 sectors, 256 bytes) and a
// 3½-inch 800K disk (80 tracks a side, two sides, 8 to 12 sectors of 512 bytes a track, the spindle slowing as the head
// moves outward so every track holds about the same length of bit).
//
// There is no clock on the disk. A bit cell holds a flux reversal (1) or none (0), and the code never allows more than
// two empty cells in a row, so the reader can keep time from the reversals alone. Every disk byte starts with a 1; the
// reader shifts bits in until the top bit of its register is set, takes that as a byte, and starts again. A run of
// ten-bit bytes (FF and two empty cells) pulls a reader that started in the wrong place into step. Six bits of data go in
// each disk byte (the 64 legal bytes that are not D5 or AA, which are kept for marks).
import * as D from '../disk-core.js';

export const BIT = D.HALF;   // cells in a bit cell (4 µs on the 5¼-inch disk, 2 µs on the 3½-inch)
const CODE = [0x96, 0x97, 0x9A, 0x9B, 0x9D, 0x9E, 0x9F, 0xA6, 0xA7, 0xAB, 0xAC, 0xAD, 0xAE, 0xAF, 0xB2, 0xB3, 0xB4, 0xB5, 0xB6, 0xB7, 0xB9, 0xBA, 0xBB, 0xBC, 0xBD, 0xBE, 0xBF, 0xCB, 0xCD, 0xCE, 0xCF, 0xD3,
  0xD6, 0xD7, 0xD9, 0xDA, 0xDB, 0xDC, 0xDD, 0xDE, 0xDF, 0xE5, 0xE6, 0xE7, 0xE9, 0xEA, 0xEB, 0xEC, 0xED, 0xEE, 0xEF, 0xF2, 0xF3, 0xF4, 0xF5, 0xF6, 0xF7, 0xF9, 0xFA, 0xFB, 0xFC, 0xFD, 0xFE, 0xFF];
const DECODE = new Int16Array(256).fill(-1); CODE.forEach((v, i) => { DECODE[v] = i; });
const rev2 = v => ((v & 1) << 1) | ((v >> 1) & 1);

// ---------------------------------------------------------------- the two disks
// 5¼-inch: the same coating, track spacing and speed as the single-density disk; only the code on it differs.
export function fmt525(over = {}) {
  const n = 35;
  return D.diskParams({
    kind: '525', name: '5¼-inch 140K', tracks: 35, sides: 1, secSize: 256, jacket: 0.4e-3, diskR: 0.0667, holeR: 0.0143,
    rOf: Float64Array.from({ length: n }, (_, t) => D.R0 - t * D.PITCH), ncOf: Float64Array.from({ length: n }, () => D.NCELL), secOf: Uint8Array.from({ length: n }, () => 16),
    cellS: D.CELL_S, pitch: D.PITCH, ...over,
  });
}
// 3½-inch: a harder, finer oxide (about 650 Oe) under a narrower gap, 135 tracks to the inch, the upper side's tracks
// 1.5 mm nearer the centre. Index = track × 2 + side. Five speed zones of 16 tracks: 395, 429, 472, 526 and 588 rpm.
const Z_CELLS = [608000, 560000, 508000, 456000, 408000], Z_SECS = [12, 11, 10, 9, 8];
export function fmt35(over = {}) {
  const n = 160, r = i => 0.0395 - (i & 1) * 0.0015 - (i >> 1) * 0.0001875, z = i => (i >> 1) >> 4;
  return D.diskParams({
    kind: '35', name: '3½-inch 800K', tracks: 80, sides: 2, secSize: 512, jacket: 1.4e-3, diskR: 0.043, holeR: 0.0125,
    thick: 1.9e-6, gap: 1.2e-6, spacing: 0.2e-6, trackW: 0.115e-3, hkMed: 1.3, sigHk: 0.3, iw: 6.5, rise: 0.15e-6,
    pLen: 0.3, pDiam: 0.05, lpHz: 700e3, eCal: 1.15, vRef: 1.63,
    rOf: Float64Array.from({ length: n }, (_, i) => r(i)), ncOf: Float64Array.from({ length: n }, (_, i) => Z_CELLS[z(i)]), secOf: Uint8Array.from({ length: n }, (_, i) => Z_SECS[z(i)]),
    cellS: 0.25e-6, pitch: 0.0001875, ...over,
  });
}
export const rpmOf = (p, i) => 60 / (p.ncOf[i] * p.cellS);

// ---------------------------------------------------------------- bits
class Bits {
  constructor() { this.b = []; }
  byte(v) { for (let i = 7; i >= 0; i--) this.b.push((v >> i) & 1); return this; }
  bytes(...vs) { for (const v of vs) this.byte(v); return this; }
  sync(n) { for (; n > 0; n--) { this.byte(0xFF); this.b.push(0, 0); } return this; }
  six(v) { return this.byte(CODE[v & 63]); }
  get length() { return this.b.length; }
}
const fourFour = (bw, v) => bw.bytes((v >> 1) | 0xAA, v | 0xAA);

// ---------------------------------------------------------------- 5¼-inch fields
function data525(bw, data) {
  const aux = new Uint8Array(86), six = new Uint8Array(256);
  for (let i = 0; i < 256; i++) { const v = data ? data[i] : 0; six[i] = v >> 2; const a = i % 86, sh = i < 86 ? 0 : i < 172 ? 2 : 4; aux[a] |= rev2(v & 3) << sh; }
  bw.bytes(0xD5, 0xAA, 0xAD);
  let last = 0;
  for (let i = 85; i >= 0; i--) { bw.six(aux[i] ^ last); last = aux[i]; }
  for (let i = 0; i < 256; i++) { bw.six(six[i] ^ last); last = six[i]; }
  bw.six(last).bytes(0xDE, 0xAA, 0xEB);
}
function addr525(bw, vol, t, s) { bw.bytes(0xD5, 0xAA, 0x96); fourFour(bw, vol); fourFour(bw, t); fourFour(bw, s); fourFour(bw, vol ^ t ^ s); bw.bytes(0xDE, 0xAA, 0xEB); }
// a whole track, as a formatter lays it down: sixteen sectors in order, each a gap of sync, its address, and its data
export function track525(t, get = null, vol = 254) {
  const bw = new Bits();
  for (let s = 0; s < 16; s++) { bw.sync(13); addr525(bw, vol, t, s); bw.sync(6); data525(bw, get ? get(s) : null); }
  return bw;
}
// what the drive writes when it saves one sector: five sync bytes, then the data field (the address field is never rewritten)
export function sector525(data) { const bw = new Bits(); bw.sync(5); data525(bw, data); bw.byte(0xFF); return Uint8Array.from(bw.b); }

// ---------------------------------------------------------------- 3½-inch fields
// 524 bytes (12 tag bytes and 512 of data) through three running checksums that feed one another, three bytes to four
// disk bytes: the top two bits of each, then the three low sixes.
function scramble35(src) {
  const out = new Uint8Array(524); let c1 = 0, c2 = 0, c3 = 0, j = 0;
  for (;;) {
    c1 = (c1 & 0xFF) << 1; if (c1 & 0x100) c1++;
    let v = src[j]; c3 += v; if (c1 & 0x100) { c3++; c1 &= 0xFF; } out[j++] = v ^ c1;
    v = src[j]; c2 += v; if (c3 > 0xFF) { c2++; c3 &= 0xFF; } out[j++] = v ^ c3;
    if (j === 524) break;
    v = src[j]; c1 += v; if (c2 > 0xFF) { c1++; c2 &= 0xFF; } out[j++] = v ^ c2;
  }
  return { out, sums: [c1 & 0xFF, c2 & 0xFF, c3 & 0xFF] };
}
function unscramble35(enc) {
  const out = new Uint8Array(524); let c1 = 0, c2 = 0, c3 = 0, j = 0;
  for (;;) {
    c1 = (c1 & 0xFF) << 1; if (c1 & 0x100) c1++;
    let v = enc[j] ^ (c1 & 0xFF); c3 += v; if (c1 & 0x100) { c3++; c1 &= 0xFF; } out[j++] = v;
    v = enc[j] ^ (c3 & 0xFF); c2 += v; if (c3 > 0xFF) { c2++; c3 &= 0xFF; } out[j++] = v;
    if (j === 524) break;
    v = enc[j] ^ (c2 & 0xFF); c1 += v; if (c2 > 0xFF) { c1++; c2 &= 0xFF; } out[j++] = v;
  }
  return { out, sums: [c1 & 0xFF, c2 & 0xFF, c3 & 0xFF] };
}
function data35(bw, sector, data) {
  const src = new Uint8Array(524); if (data) src.set(data.subarray(0, 512), 12);
  const { out, sums } = scramble35(src);
  bw.bytes(0xD5, 0xAA, 0xAD).six(sector);
  for (let j = 0; j < 524; j += 3) {
    const a = out[j], b = out[j + 1], c = j + 2 < 524 ? out[j + 2] : 0;
    bw.six(((a >> 6) << 4) | ((b >> 6) << 2) | (c >> 6)).six(a).six(b); if (j + 2 < 524) bw.six(c);
  }
  bw.six(((sums[0] >> 6) << 4) | ((sums[1] >> 6) << 2) | (sums[2] >> 6)).six(sums[0]).six(sums[1]).six(sums[2]).bytes(0xDE, 0xAA, 0xFF);
}
export function order35(n) { const o = new Array(n).fill(-1); let slot = 0; for (let s = 0; s < n; s++) { while (o[slot] >= 0) slot = (slot + 1) % n; o[slot] = s; slot = (slot + 2) % n; } return o; }
export function track35(i, n, get = null) {
  const bw = new Bits(), track = i >> 1, side = i & 1, hi = (side << 5) | (track >> 6);
  for (const s of order35(n)) {
    bw.sync(45).bytes(0xD5, 0xAA, 0x96).six(track).six(s).six(hi).six(0x22).six((track ^ s ^ hi ^ 0x22) & 63).bytes(0xDE, 0xAA, 0xFF);
    bw.sync(5); data35(bw, s, get ? get(s) : null);
  }
  return bw;
}
export function sector35(sector, data) { const bw = new Bits(); bw.sync(5); data35(bw, sector, data); return Uint8Array.from(bw.b); }

// a track image padded with sync to more than a full turn (the write stops after exactly one, wherever it began)
export function fullTurn(bw, ncell, eps = 0) { const need = Math.ceil(ncell / (BIT * (1 + eps))) + 20; while (bw.length < need) bw.sync(1); return Uint8Array.from(bw.b); }

// ---------------------------------------------------------------- reading
// Pulses (cell positions from the peak detector) to disk bytes. The reader's clock restarts at every pulse, so only the
// count of cells between two pulses matters; it follows the disk's speed slowly.
export function readBytes(pulses, eps = 0) {
  const nib = [], pos = []; let P = BIT * (1 + eps), reg = 0, last = pulses.length ? pulses[0] : 0, long = 0;
  const push = (bit, at) => { reg = ((reg << 1) | bit) & 0xFF; if (reg & 0x80) { nib.push(reg); pos.push(at); reg = 0; } };
  if (pulses.length) push(1, last);
  for (let i = 1; i < pulses.length; i++) {
    const d = pulses[i] - last; let n = Math.round(d / P); if (n < 1) n = 1;
    if (n <= 3) { P += 0.04 * (d / n - P); const lo = BIT * 0.94, hi = BIT * 1.06; if (P < lo) P = lo; else if (P > hi) P = hi; } else long++;
    for (let k = 1; k < Math.min(n, 40); k++) push(0, last + k * P);
    push(1, pulses[i]); last = pulses[i];
  }
  return { nib: Uint8Array.from(nib), pos: Float64Array.from(pos), long, P };
}
const de44 = (nib, i) => ((nib[i] << 1) | 1) & nib[i + 1];
// every sector found in a run of disk bytes: { track, sector, side, idOk, idEnd, data, dataOk, end }
export function find525(nib, pos) {
  const out = [];
  for (let i = 0; i + 14 < nib.length; i++) {
    if (nib[i] !== 0xD5 || nib[i + 1] !== 0xAA || nib[i + 2] !== 0x96) continue;
    const vol = de44(nib, i + 3), track = de44(nib, i + 5), sector = de44(nib, i + 7), sum = de44(nib, i + 9);
    const sec = { vol, track, sector, side: 0, idOk: sum === (vol ^ track ^ sector) && nib[i + 11] === 0xDE && nib[i + 12] === 0xAA, idEnd: pos[i + 13], data: null, dataOk: false, end: pos[i + 13] };
    out.push(sec); if (!sec.idOk) continue;
    let j = i + 14; const lim = Math.min(nib.length - 349, i + 14 + 30);
    while (j < lim && !(nib[j] === 0xD5 && nib[j + 1] === 0xAA && nib[j + 2] === 0xAD)) j++;
    if (j >= lim) continue;
    const aux = new Uint8Array(86), data = new Uint8Array(256); let last = 0, ok = true;
    for (let k = 85; k >= 0; k--) { const v = DECODE[nib[j + 3 + 85 - k]]; if (v < 0) ok = false; last ^= v & 63; aux[k] = last; }
    for (let k = 0; k < 256; k++) { const v = DECODE[nib[j + 89 + k]]; if (v < 0) ok = false; last ^= v & 63; data[k] = (last << 2) | rev2((aux[k % 86] >> (k < 86 ? 0 : k < 172 ? 2 : 4)) & 3); }
    const sum2 = DECODE[nib[j + 345]];
    sec.data = data; sec.dataOk = ok && sum2 === last && nib[j + 346] === 0xDE && nib[j + 347] === 0xAA; sec.end = pos[j + 348]; i = j + 340;
  }
  return out;
}
export function find35(nib, pos) {
  const out = [];
  for (let i = 0; i + 11 < nib.length; i++) {
    if (nib[i] !== 0xD5 || nib[i + 1] !== 0xAA || nib[i + 2] !== 0x96) continue;
    const f = [3, 4, 5, 6, 7].map(k => DECODE[nib[i + k]]), hi = f[2], track = (f[0] & 63) | ((hi & 1) << 6), sector = f[1], side = (hi >> 5) & 1;
    const sec = { track, sector, side, idOk: f.every(v => v >= 0) && f[4] === ((f[0] ^ f[1] ^ f[2] ^ f[3]) & 63) && nib[i + 8] === 0xDE && nib[i + 9] === 0xAA, idEnd: pos[i + 10], data: null, dataOk: false, end: pos[i + 10] };
    out.push(sec); if (!sec.idOk) continue;
    let j = i + 11; const lim = Math.min(nib.length - 710, i + 11 + 30);
    while (j < lim && !(nib[j] === 0xD5 && nib[j + 1] === 0xAA && nib[j + 2] === 0xAD)) j++;
    if (j >= lim) continue;
    const enc = new Uint8Array(524); let ok = DECODE[nib[j + 3]] === sector, q = j + 4;
    for (let k = 0; k < 524; k += 3) {
      const top = DECODE[nib[q++]], a = DECODE[nib[q++]], b = DECODE[nib[q++]], c = k + 2 < 524 ? DECODE[nib[q++]] : 0;
      if (top < 0 || a < 0 || b < 0 || c < 0) ok = false;
      enc[k] = ((top >> 4) & 3) << 6 | (a & 63); enc[k + 1] = ((top >> 2) & 3) << 6 | (b & 63); if (k + 2 < 524) enc[k + 2] = (top & 3) << 6 | (c & 63);
    }
    const { out: plain, sums } = unscramble35(enc), top = DECODE[nib[q]], s = [DECODE[nib[q + 1]], DECODE[nib[q + 2]], DECODE[nib[q + 3]]];
    const got = [((top >> 4) & 3) << 6 | (s[0] & 63), ((top >> 2) & 3) << 6 | (s[1] & 63), (top & 3) << 6 | (s[2] & 63)];
    sec.data = plain.subarray(12); sec.dataOk = ok && top >= 0 && s.every(v => v >= 0) && got.every((v, k) => v === sums[k]) && nib[q + 4] === 0xDE && nib[q + 5] === 0xAA;
    sec.end = pos[q + 5]; i = q;
  }
  return out;
}
