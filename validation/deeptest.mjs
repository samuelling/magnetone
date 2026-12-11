// The deep particle model: its limits, its convergence, and its checks against more literal physics.
import * as T from '../js/tape-core.js';
import * as S from '../js/spin.js';
const dB = v => 20 * Math.log10(v), fmt = T.formatById('cass1');
const base = { layers: 6, bins: 4, noise: false, jitter: false, agc: false };
const lev = (over, f, a = 0.16) => { const p = T.defaultParams(fmt, { ...base, ...over }), al = T.defaultParams(fmt, base); Object.assign(p, { bias: al.bias, drive: al.drive, trimDb: al.trimDb, trimF: al.trimF, outGain: 1 }); const m = T.buildModel(p); return dB(T.toneTest(p, m, f, a, { dur: 0.04 }).amp / a); };
// 1) with interactions and the coating's field off, and axes in one plane, it is the fast model
console.log('1 kHz, fast model', lev({ depth: 'fast', bins: 8 }, 1000, 0.02).toFixed(2), 'dB; deep with interactions and own field off', lev({ depth: 'deep', sigInt: 0, selfField: 0 }, 1000, 0.02).toFixed(2), 'dB');
// 2) what each ingredient does to the small-signal level (same bias and drive as the fast alignment)
for (const f of [300, 1000, 6000, 12000]) console.log(`${String(f).padStart(5)} Hz: neighbours' fields only ${lev({ depth: 'deep', selfField: 0 }, f).toFixed(1)} dB, plus the coating's own field ${lev({ depth: 'deep' }, f).toFixed(1)} dB, without the head's mirror ${lev({ depth: 'deep', headImage: 0, demagIters: 5 }, f).toFixed(1)} dB`);
// 3) convergence of the self-consistent field
{ const p = T.defaultParams(fmt, { ...base, depth: 'deep', demagIters: 5 }), m = T.buildModel(p), log = []; T.setDeepLog((it, r) => log.push(r.toFixed(3)));
  T.toneTest(p, m, 1000, 0.05, { dur: 0.04 }); console.log('residual |F(field of M) − M| / |M| by step, 1 kHz at −20 dB:', log.join(' → ')); log.length = 0;
  T.toneTest(p, m, 1000, 0.5, { dur: 0.04 }); console.log('                                            1 kHz at MOL:   ', log.join(' → ')); T.setDeepLog(null); }
// 4) spin dynamics against the switching rule
{ const r = S.spinRule(); let e = 0; for (const [a, h] of r.slow) e = Math.max(e, Math.abs(h - S.astroid(a * Math.PI / 180)));
  console.log('LLG with a slowly raised field against the astroid: largest difference', e.toFixed(4), '× the anisotropy field over', r.slow.length, 'angles');
  console.log('LLG with a', r.unitNs.toFixed(2), 'ns rise and damping 0.05 at 45°:', r.fast[6][1].toFixed(3), '(astroid 0.500)'); }
{ const p = T.defaultParams(fmt), r = S.spinTime(p);
  console.log('LLG with a thermal field (KV/kT = ' + r.beta + ') against Néel–Brown:', r.pts.map(([lt, h]) => `10^${lt.toFixed(1)} s: ${h.toFixed(3)} / ${S.sharrock(10 ** lt, r.beta, r.h0).toFixed(3)}`).join(', ')); }
// 5) discrete particles against the population formula
{ const p = T.defaultParams(fmt, { depth: 'deep' }), r = S.particleCheck(p); let e1 = 0, e2 = 0, e3 = 0;
  r.model.forEach(([, v], i) => { e1 = Math.max(e1, Math.abs(v - r.mc[i][1])); e2 = Math.max(e2, Math.abs(v - r.vector[i][1])); e3 = Math.max(e3, Math.abs(v - r.thermal[i][1])); });
  console.log(`${r.N} particles against the formula (magnetisation, −1…1): same rule ${e1.toFixed(3)}, neighbours' field as a vector ${e2.toFixed(3)}, thermal hops ${e3.toFixed(3)} (largest differences)`); }
