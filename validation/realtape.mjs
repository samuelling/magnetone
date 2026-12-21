// A real cassette deck between CSAVE and CLOAD, simulated: what the page sends out of the audio jack is put through the
// things a deck and a cable do to it (band limits, speed error, wow and flutter, hiss, hum, dropouts, level, polarity), and
// what comes back goes through the page's input conditioning and the computer's reader. node validation/realtape.mjs
import fs from 'fs';
import * as C from '../js/machine/cassette.js';
import { Conditioner, Separator } from '../js/machine/linein.js';
import { Basic } from '../js/machine/basic.js';

const FS = C.FS;
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function biquad(x, type, f, q = 0.707) {
  const w = 2 * Math.PI * f / FS, al = Math.sin(w) / (2 * q), c = Math.cos(w); let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; } else { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; }
  const a0 = 1 + al, a1 = -2 * c, a2 = 1 - al, y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
// o: { speed (1 = right), wow, flutter (fractions), lo, hi (Hz), hiss, hum (re pulse height), level (pulse height at the input), invert, dropouts (per second), sat }
export function deck(x, o, seed = 1) {
  const r = rng(seed), gauss = () => Math.sqrt(-2 * Math.log(r() + 1e-12)) * Math.cos(2 * Math.PI * r());
  // record: the deck's input band and the tape's soft ceiling
  let y = biquad(biquad(x, 'hp', o.lo), 'lp', o.hi); for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * o.sat) / o.sat;
  // playback at a slightly different, unsteady speed
  const n = Math.floor(y.length / o.speed) - 2, z = new Float32Array(n + Math.round(o.pre * FS)); let pos = 0, p0 = Math.round(o.pre * FS);
  const ph1 = r() * 6.28, ph2 = r() * 6.28;
  for (let i = 0; i < n && pos < y.length - 2; i++) { const k = Math.floor(pos), f = pos - k; z[p0 + i] = y[k] * (1 - f) + y[k + 1] * f; const t = i / FS; pos += o.speed * (1 + o.wow * Math.sin(2 * Math.PI * 0.9 * t + ph1) + o.flutter * Math.sin(2 * Math.PI * 11 * t + ph2)); }
  // dropouts: the signal sags for a few milliseconds
  for (let k = 0, nd = Math.round(o.dropouts * z.length / FS); k < nd; k++) { const c = Math.floor(r() * z.length), w = Math.round((0.002 + r() * 0.006) * FS), depth = 0.35 + r() * 0.4; for (let i = Math.max(0, c - w); i < Math.min(z.length, c + w); i++) z[i] *= 1 - depth * Math.cos((i - c) / w * Math.PI / 2) ** 2; }
  // playback band, hiss, hum, the cable's polarity and the input's level
  let out = biquad(biquad(z, 'hp', o.lo), 'lp', o.hi);
  for (let i = 0; i < out.length; i++) { const t = i / FS; out[i] = (o.invert ? -1 : 1) * o.level * (out[i] + o.hiss * gauss() + o.hum * (Math.sin(2 * Math.PI * 60 * t) + 0.4 * Math.sin(2 * Math.PI * 180 * t + 1))); if (out[i] > 1) out[i] = 1; else if (out[i] < -1) out[i] = -1; }
  return out;
}
export function program() {
  const b = new Basic({ mem: new Uint8Array(65536), mode32() {}, relay() {} });
  for (const l of fs.readFileSync(new URL('../programs/hangman.bas', import.meta.url), 'utf8').trim().split(/\r?\n/)) { const m = /^(\d+)\s?(.*)$/.exec(l); if (m) b.storeLine(+m[1], m[2]); }
  return b.image();
}
// CLOAD from a block of audio: the bytes the computer ends up with, or what went wrong
export function cload(audio, thr = 0.5, sep = true) {
  const mem = new Uint8Array(65536); mem.fill(0x20, 0x3C00, 0x4000);
  const b = new Basic({ mem, mode32() {}, relay() {}, threshold: thr }); b.boot(); b.key(13); for (let i = 0; i < 50; i++) b.tick(100);
  for (const ch of 'CLOAD\r') b.key(ch.charCodeAt(0)); for (let i = 0; i < 50; i++) b.tick(100);
  const cond = new Conditioner(), dsep = sep ? new Separator() : null; let syncs = 0;
  for (let o = 0; o < audio.length && b.state === 'cload'; o += 2048) { let y = cond.run(audio.subarray(o, o + 2048)); if (dsep) y = dsep.run(y); for (let i = 0; i < y.length && b.state === 'cload'; i++) b.tapeSample(y[i]); if (b.cload && b.cload.sync) syncs++; }
  return { done: b.state !== 'cload', image: b.image(), state: b.state };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const image = program(), wave = C.encodeBytes(C.basicFile('H', image));
  console.log(`hangman: ${image.length} bytes, ${(wave.length / FS).toFixed(1)} s of signal`);
  const base = { speed: 1, wow: 0.0015, flutter: 0.001, lo: 80, hi: 9000, hiss: 0.01, hum: 0.01, level: 0.25, invert: false, dropouts: 0, sat: 1.2, pre: 3 };
  const cases = [['a decent deck', {}], ['polarity inverted', { invert: true }], ['3 % fast', { speed: 1.03 }], ['4 % slow, heavy wow', { speed: 0.96, wow: 0.006, flutter: 0.003 }], ['quiet (pulses at -34 dBFS)', { level: 0.02 }], ['hot, clipping at the input', { level: 3 }],
    ['dull (4 kHz), tape driven hard', { hi: 4000, sat: 3 }], ['very dull (2.5 kHz)', { hi: 2500 }], ['hiss at -30 dB', { hiss: 0.032 }], ['hiss at -20 dB (a bad tape)', { hiss: 0.1 }], ['hiss at -12 dB (a terrible one)', { hiss: 0.25 }], ['hum as big as a third of a pulse', { hum: 0.33 }], ['one dropout every 2 s', { dropouts: 0.5 }], ['three dropouts a second', { dropouts: 3 }], ['a portable: 150 Hz to 6 kHz, 2 % fast, hiss -26 dB, inverted', { lo: 150, hi: 6000, speed: 1.02, hiss: 0.05, invert: true, wow: 0.004 }]];
  for (const [name, o] of cases) {
    const audio = deck(wave, { ...base, ...o }, +(process.argv[2] || 7)), r0 = cload(audio, 0.5, false), r = cload(audio), same = r.image.length === image.length && r.image.every((v, i) => v === image[i]);
    let wrong = 0; if (r.done && !same) for (let i = 0; i < Math.max(image.length, r.image.length); i++) if (image[i] !== r.image[i]) wrong++;
    const s0 = r0.done && r0.image.length === image.length && r0.image.every((v, i) => v === image[i]);
    console.log(`${name.padEnd(62)} port alone: ${(s0 ? 'ok' : r0.done ? 'errors' : 'no load').padEnd(8)} with separator: ${!r.done ? 'no load (never found the file, or never finished)' : same ? 'loaded, every byte right' : `loaded with ${wrong} bytes wrong`}`);
  }
}
