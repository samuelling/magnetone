// The persistent tape: one fresh take equals the single-pass engine; recording over without erasing leaves a ghost.
import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
const p = T.defaultParams(T.formatById('cass1'), { noise: false, jitter: false });
const m = T.buildModel(p);
const n = Math.round(0.08 * T.FS), tone = (f, A) => Float32Array.from({ length: n }, (_, i) => A * Math.sin(2 * Math.PI * f * i / T.FS));
const amp = (y, f) => T.harmonics(y, f, Math.round(0.03 * T.FS)).amp;
const read = Mx => T.playbackWhole(p, m, Mx, n);
const a1 = T.headCurrent(tone(1000, 0.25), p, { emphasis: false, trim: false });
const a2 = T.headCurrent(tone(1500, 0.25), p, { emphasis: false, trim: false });
const rec = (a, id) => ({ kind: 'rec', cell0: 0, n, a, aStart: 0, bias: p.bias, fBias: p.fBias, phase: 0, id });
const erase = id => ({ kind: 'erase', cell0: 0, n, id });
// 1) single take vs the original engine
const y0 = read(T.recordCells(m, p, a1, 0, n, 0, n, 1)), y1 = read(T.recordTape(m, p, [rec(a1, 1)], 0, n, 1));
console.log('fresh take, 1 kHz: single-pass engine', dB(amp(y0, 1000)).toFixed(3), 'dB  tape engine', dB(amp(y1, 1000)).toFixed(3), 'dB');
// 2) take A, then take B recorded over it: with and without the erase head
const over = read(T.recordTape(m, p, [rec(a1, 1), rec(a2, 2)], 0, n, 1));
const erased = read(T.recordTape(m, p, [rec(a1, 1), erase(2), rec(a2, 3)], 0, n, 1));
console.log('take B over take A, no erase:  1.5 kHz', dB(amp(over, 1500)).toFixed(1), 'dB, ghost of A (1 kHz)', dB(amp(over, 1000) / amp(over, 1500)).toFixed(1), 'dB re B');
console.log('take B over take A, erased:     1.5 kHz', dB(amp(erased, 1500)).toFixed(1), 'dB, ghost of A (1 kHz)', dB(amp(erased, 1000) / amp(erased, 1500)).toFixed(1), 'dB re B');
// 3) erase head alone over take A
const er = read(T.recordTape(m, p, [rec(a1, 1), erase(2)], 0, n, 1));
console.log('erase depth (1 kHz after erasing):', dB(amp(er, 1000) / amp(y1, 1000)).toFixed(1), 'dB');
// 4) weaker erase head
for (const lev of [1.2, 0.8, 0.5]) { const pw = { ...p, eraseLevel: lev }, mw = T.buildModel(pw);
const erw = T.playbackWhole(pw, mw, T.recordTape(mw, pw, [rec(a1, 1), erase(2)], 0, n, 1), n);
console.log(`erase head at ${lev}× the median switching field: leftover`, dB(amp(erw, 1000) / amp(y1, 1000)).toFixed(1), 'dB'); }
// 5) print-through: shelf life
for (const [lab, sec] of [['1 day', 86400], ['1 year', 3.15e7], ['10 years', 3.15e8]]) {
  const phi = T.thermalFraction(p, sec, 20), pr = T.formatById('reel15'), pp = T.defaultParams(pr);
  console.log(`thermally unstable fraction after ${lab}: ${(100 * phi).toFixed(2)} % (35 °C: ${(100 * T.thermalFraction(p, sec, 35)).toFixed(2)} %)`);
}
