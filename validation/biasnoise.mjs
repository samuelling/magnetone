import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
const id = process.argv[2], clump = +(process.argv[3] || 1);
const base = T.defaultParams(T.formatById(id), { drive: 1, agc: false, trimDb: 0, clump });
const m = T.buildModel(base);
console.log(id, 'clump', clump);
for (const bias of (process.argv[4] || '1,1.5,2,3,4,5,6').split(',').map(Number)) {
  const p = { ...base, bias };
  const mol = T.findMOL(p, m), small = mol / 10;
  const g1 = T.responseDb(p, m, 1000, small), g10 = T.responseDb(p, m, 10000, small);
  const nz = T.noiseTest({ ...p, noise: true, jitter: true }, m, { dur: 0.4 }), nb = T.bandRms(nz.y);
  const molRms = mol / Math.SQRT2 * 10 ** (g1 / 20);
  console.log(` bias ${bias}  1k sens ${g1.toFixed(1)}  10k re 1k ${(g10 - g1).toFixed(1)}  MOL out ${dB(molRms).toFixed(1)}  S/N ${dB(molRms / nb.rms).toFixed(1)} / ${dB(molRms / nb.rmsA).toFixed(1)}(A)`);
}
