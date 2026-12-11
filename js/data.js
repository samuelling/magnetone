// Data on cassette, the way home computers did it: bytes as audio tones (frequency-shift keying), read back by counting
// zero crossings. 300 baud is the Kansas City standard (a 0 is four cycles of 1200 Hz, a 1 eight cycles of 2400 Hz);
// 1200 baud keeps the tones and packs one or two cycles per bit. Each byte is a start bit (0), eight data bits (least
// significant first) and two stop bits (1). The file goes in numbered blocks of 256 bytes, each with two sync bytes and a
// CRC-16, so the reader can find its place again after damage and say which blocks failed.
import { FS } from './tape-core.js';

export const SCHEMES = {
  kcs300: { name: '300 baud', baud: 300, f0: 1200, f1: 2400 },
  b1200: { name: '1200 baud', baud: 1200, f0: 1200, f1: 2400 },
};
const SYNC = 0x16, STX = 0x02, BLOCK = 256;

export function crc16(bytes, from = 0, to = bytes.length) {
  let c = 0xFFFF;
  for (let i = from; i < to; i++) { c ^= bytes[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; }
  return c;
}
// file → framed byte stream: block 0 is the header (name and length), then the data
export function frame(data, name) {
  const enc = new TextEncoder().encode(name.slice(0, 64));
  const header = new Uint8Array(4 + 1 + enc.length);
  new DataView(header.buffer).setUint32(0, data.length); header[4] = enc.length; header.set(enc, 5);
  const blocks = [header];
  for (let i = 0; i < data.length; i += BLOCK) blocks.push(data.subarray(i, Math.min(data.length, i + BLOCK)));
  const out = [];
  blocks.forEach((b, n) => {
    const start = out.length;
    out.push(SYNC, SYNC, STX, n >> 8, n & 255, b.length - 1 & 255, b.length > 0 ? 1 : 0);
    for (const v of b) out.push(v);
    const c = crc16(Uint8Array.from(out), start + 3, out.length);
    out.push(c >> 8, c & 255);
  });
  return { stream: Uint8Array.from(out), nBlocks: blocks.length };
}
// framed stream → tones (phase-continuous), with a leader and a trailer of 1s
export function modulate(stream, scheme, amp = 0.35) {
  const { baud, f0, f1 } = scheme, bitLen = FS / baud, bits = [];
  const lead = Math.round(1.5 * baud), trail = Math.round(0.3 * baud);
  for (let i = 0; i < lead; i++) bits.push(1);
  for (const v of stream) { bits.push(0); for (let k = 0; k < 8; k++) bits.push((v >> k) & 1); bits.push(1, 1); }
  for (let i = 0; i < trail; i++) bits.push(1);
  const n = Math.ceil(bits.length * bitLen), y = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) { const b = bits[Math.min(bits.length - 1, Math.floor(i / bitLen))]; ph += 2 * Math.PI * (b ? f1 : f0) / FS; y[i] = amp * Math.sin(ph); }
  return y;
}

function biquad(x, type, f, Q) {
  const w = 2 * Math.PI * f / FS, al = Math.sin(w) / (2 * Q), c = Math.cos(w);
  let b0, b1, b2; const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = (1 + c) / 2; } else { b0 = (1 - c) / 2; b1 = 1 - c; b2 = (1 - c) / 2; }
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
// tones → bits → bytes, the way the hardware did it: band-limit, find zero crossings (with a little hysteresis),
// call each half-cycle long (a 0 tone) or short (a 1 tone), then a UART samples the middle of each bit
export function demodulate(y, scheme) {
  const { baud, f0, f1 } = scheme, bitLen = FS / baud;
  let x = biquad(biquad(y, 'hp', 600, 0.7), 'lp', 4000, 0.7);
  let env = 0; const hyst = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { env = 0.999 * env + 0.001 * Math.abs(x[i]); hyst[i] = 0.15 * env; }
  const split = FS / (2 * Math.sqrt(f0 * f1));   // half-period between the two tones, in samples
  const tone = new Uint8Array(x.length).fill(1);
  let state = x[0] >= 0 ? 1 : -1, last = 0, cur = 1;
  for (let i = 1; i < x.length; i++) {
    if ((state > 0 && x[i] < -hyst[i]) || (state < 0 && x[i] > hyst[i])) {
      state = -state; const len = i - last; last = i;
      cur = len < split ? 1 : 0;
      tone.fill(cur, Math.max(0, i - len), i);
    }
  }
  tone.fill(cur, last);
  const bytes = [], vote = (c) => { const w = Math.max(2, Math.round(bitLen * 0.3)); let s = 0, n = 0; for (let k = Math.round(c - w); k <= Math.round(c + w); k++) if (k >= 0 && k < tone.length) { s += tone[k]; n++; } return n ? s / n : 1; };
  let i = 1, framing = 0;
  while (i < tone.length - 11 * bitLen) {
    if (!(tone[i - 1] === 1 && tone[i] === 0)) { i++; continue; }
    if (vote(i + bitLen / 2) > 0.5) { i++; continue; }   // not a real start bit
    let v = 0;
    for (let k = 0; k < 8; k++) if (vote(i + (1.5 + k) * bitLen) > 0.5) v |= 1 << k;
    if (vote(i + 9.5 * bitLen) < 0.5) { framing++; i += Math.round(bitLen); continue; }   // no stop bit: lost our place
    bytes.push(v);
    i += Math.round(9.6 * bitLen);
  }
  return { bytes: Uint8Array.from(bytes), framing };
}
// bytes → blocks found by their sync and number; each checked against its CRC
export function unframe(bytes, nBlocks) {
  const found = new Array(nBlocks).fill(null);
  for (let i = 0; i + 9 < bytes.length; i++) {
    if (bytes[i] !== SYNC || bytes[i + 1] !== SYNC || bytes[i + 2] !== STX) continue;
    const n = (bytes[i + 3] << 8) | bytes[i + 4], len = bytes[i + 6] ? bytes[i + 5] + 1 : 0;
    if (n >= nBlocks || i + 7 + len + 2 > bytes.length) continue;
    const crc = (bytes[i + 7 + len] << 8) | bytes[i + 8 + len], ok = crc16(bytes, i + 3, i + 7 + len) === crc;
    if (!found[n] || (ok && !found[n].ok)) found[n] = { ok, data: bytes.slice(i + 7, i + 7 + len) };
    i += 6 + len;
  }
  return found;
}
// the whole read-back, compared with what was written
export function readBack(y, job) {
  const { bytes, framing } = demodulate(y, job.scheme);
  const blocks = unframe(bytes, job.nBlocks), n = job.data.length, out = new Uint8Array(n), bad = new Uint8Array(n);
  bad.fill(1);
  blocks.slice(1).forEach((b, k) => {
    if (!b) return;
    const o = k * BLOCK;
    for (let j = 0; j < b.data.length && o + j < n; j++) { out[o + j] = b.data[j]; bad[o + j] = b.data[j] !== job.data[o + j] ? 1 : 0; }
  });
  let wrong = 0; for (let j = 0; j < n; j++) wrong += bad[j];
  return { out, bad, wrong, framing, blocks: blocks.map(b => (b ? (b.ok ? 'ok' : 'crc') : 'missing')), bytesRead: bytes.length };
}

// ---------------------------------------------------------------- things to save
export function basicListing() {
  return [
    '10 REM TAPE INFINITY DEMO', '20 PRINT "LOADING FROM TAPE..."', '30 FOR I = 1 TO 10', '40 PRINT TAB(I); "*"',
    '50 NEXT I', '60 DIM A(16)', '70 FOR J = 0 TO 15 : A(J) = J * J : NEXT J', '80 PRINT "SQUARES:"',
    '90 FOR J = 0 TO 15 : PRINT A(J); : NEXT J', '100 PRINT', '110 INPUT "YOUR NAME"; N$', '120 PRINT "HELLO, "; N$; "!"',
    '130 IF N$ = "" THEN 110', '140 PRINT "THE TAPE REMEMBERS."', '150 GOTO 20', '',
  ].join('\n');
}
// a small 8-bit greyscale picture, drawn here: a pair of reels and the name
export function picture(w = 64, h = 48) {
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#202020'); grd.addColorStop(1, '#606060');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  for (const x of [18, 46]) { g.fillStyle = '#d8d8d8'; g.beginPath(); g.arc(x, 20, 13, 0, 7); g.fill(); g.fillStyle = '#303030'; g.beginPath(); g.arc(x, 20, 4, 0, 7); g.fill();
    for (let k = 0; k < 3; k++) { const a = k * 2.094; g.beginPath(); g.moveTo(x, 20); g.arc(x, 20, 10, a, a + 0.9); g.closePath(); g.fill(); } }
  g.fillStyle = '#f0f0f0'; g.font = 'bold 9px sans-serif'; g.textAlign = 'center'; g.fillText('MAGNETONE', w / 2, 44);
  const d = g.getImageData(0, 0, w, h).data, px = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) px[i] = Math.round(0.3 * d[4 * i] + 0.59 * d[4 * i + 1] + 0.11 * d[4 * i + 2]);
  return { px, w, h };
}
