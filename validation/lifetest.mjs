// Shelf time and flaws as parts of the tape's history.
import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
const p = T.defaultParams(T.formatById('cass1'), { noise: false, jitter: false, layers: 6, bins: 6, reelR: 0.012, hubR: 0.011 });
const m = T.buildModel(p), FS = T.FS;
const n = Math.round(3.2 * FS);
// a 1 kHz burst in the first half second, a 700 Hz burst from 2.0 to 2.5 s
const x = new Float32Array(n);
for (let i = 0; i < n; i++) { const t = i / FS; if (t > 0.05 && t < 0.3) x[i] = 0.25 * Math.sin(2 * Math.PI * 1000 * t); if (t > 2.0 && t < 2.5) x[i] = 0.25 * Math.sin(2 * Math.PI * 700 * t); }
const a = T.headCurrent(x, p, { emphasis: false, trim: false });
const rec = (arr, id, cell0 = 0, extra = {}) => ({ kind: 'rec', cell0, n: arr.length, a: arr, aStart: 0, bias: p.bias, fBias: p.fBias, phase: 0, id, ...extra });
const read = passes => T.playbackWhole(p, m, T.recordTape(m, p, passes, 0, n, 1), n);
const rms = (y, s, e) => { let q = 0; for (let i = Math.round(s * FS); i < Math.round(e * FS); i++) q += y[i] * y[i]; return Math.sqrt(q / (Math.round(e * FS) - Math.round(s * FS))); };
const y0 = read([rec(a, 1)]);
const wrap = 2 * Math.PI * p.reelR / p.V;
console.log(`wrap ${wrap.toFixed(2)} s; burst at 0.05–0.3 s, 2.0–2.5 s`);
// shelf 10 years: the history version against the quick one
const phi = T.thermalFraction(p, 3.15e8, 20), f = T.printField(y0, p, true);
const quick = T.shelf(y0, p, [{ seconds: 3.15e8, tempC: 20 }], true);
const hist = read([rec(a, 1), { kind: 'shelf', cell0: 0, n, phi, f, fStart: 0, id: 2 }]);
console.log(`10 years on the shelf (${(100 * phi).toFixed(1)} % active): signal ${dB(rms(hist, 0.1, 0.25) / rms(y0, 0.1, 0.25)).toFixed(2)} dB (quick ${dB(rms(quick, 0.1, 0.25) / rms(y0, 0.1, 0.25)).toFixed(2)}),`,
  `echo of the 2.0 s burst one wrap earlier ${dB(rms(hist, 2.0 - wrap + 0.05, 2.5 - wrap - 0.05) / rms(y0, 2.05, 2.45)).toFixed(1)} dB (quick ${dB(rms(quick, 2.0 - wrap + 0.05, 2.5 - wrap - 0.05) / rms(y0, 2.05, 2.45)).toFixed(1)})`);
// then a new take recorded (with erase) over 1.8–3.2 s only: the first burst keeps its shelf life, the new stretch is fresh
const b = new Float32Array(n - Math.round(1.8 * FS)); for (let i = 0; i < b.length; i++) b[i] = 0.25 * Math.sin(2 * Math.PI * 1500 * i / FS);
const bb = T.headCurrent(b, p, { emphasis: false, trim: false }), c0 = Math.round(1.8 * FS);
const after = read([rec(a, 1), { kind: 'shelf', cell0: 0, n, phi, f, fStart: 0, id: 2 }, { kind: 'erase', cell0: c0, n: bb.length, id: 3 }, rec(bb, 4, c0)]);
const fresh = read([rec(a, 1), { kind: 'erase', cell0: c0, n: bb.length, id: 3 }, rec(bb, 4, c0)]);
console.log(`after re-recording 1.8–3.2 s: first burst ${dB(rms(after, 0.1, 0.25) / rms(y0, 0.1, 0.25)).toFixed(2)} dB (shelf kept), new take ${dB(rms(after, 2.2, 2.8) / rms(fresh, 2.2, 2.8)).toFixed(2)} dB vs a never-shelved tape`);
// a flaw under the record head during the take: a lasting dip there, even though playback itself is clean
const c = Math.round(0.2 * FS), drop = { c0: c - 120, c1: c + 120, d: 1.0e-6 };
const yd = read([rec(a, 1, 0, { drops: [drop] })]);
const seg = (y, s) => rms(y, s - 0.002, s + 0.002);
console.log(`1 µm flaw under the record head at 0.2 s: ${dB(seg(yd, 0.2) / seg(y0, 0.2)).toFixed(1)} dB at the flaw, ${dB(seg(yd, 0.12) / seg(y0, 0.12)).toFixed(2)} dB away from it`);
// the flaw's effect by frequency: the full field shape at the greater distance costs the treble most
for (const fr of [500, 2000, 5000, 8000]) {
  const nn = Math.round(0.4 * FS), xs = Float32Array.from({ length: nn }, (_, i) => 0.08 * Math.sin(2 * Math.PI * fr * i / FS));
  const as = T.headCurrent(xs, p, { emphasis: false, trim: false }), mid = Math.round(0.2 * FS);
  const dr = { c0: mid - 400, c1: mid + 400, d: 1.0e-6 };
  const clean = T.playbackWhole(p, m, T.recordTape(m, p, [rec(as, 1)], 0, nn, 1), nn);
  const flawed = T.playbackWhole(p, m, T.recordTape(m, p, [rec(as, 1, 0, { drops: [dr] })], 0, nn, 1), nn);
  const r2 = (y) => { let q = 0; for (let i = mid - 60; i < mid + 60; i++) q += y[i] * y[i]; return Math.sqrt(q); };
  console.log(`1 µm flaw, ${fr} Hz recorded over it: ${dB(r2(flawed) / r2(clean)).toFixed(1)} dB at its peak`);
}
