import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
for (const id of ['cass1', 'reel15']) {
  console.log(id);
  for (const [L, B] of [[16, 12], [8, 8], [6, 6], [6, 4], [4, 6]]) {
    const p = T.defaultParams(T.formatById(id), { layers: L, bins: B, noise: false, jitter: false });
    const m = T.buildModel(p);
    const r1 = T.toneTest(p, m, 1000, 0.2, { raw: true }), r10 = T.toneTest(p, m, 10000, 0.2, { raw: true }), r15 = T.toneTest(p, m, 15000, 0.2, { raw: true });
    const h = T.toneTest(p, m, 1000, 0.7, { raw: true });
    console.log(`  ${L}x${B}  1k ${dB(r1.amp).toFixed(2)} dB  10k ${dB(r10.amp / r1.amp).toFixed(2)}  15k ${dB(r15.amp / r1.amp).toFixed(2)}  THD(0.7) ${(100 * h.thd).toFixed(2)}%`);
  }
}
