import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
const id = process.argv[2];
for (const eqMode of ['playback', 'record']) for (const bias of process.argv[3].split(',').map(Number)) {
  const base = T.defaultParams(T.formatById(id), { drive: 1, agc: false, trimDb: 0, eqMode, bias });
  const m = T.buildModel(base);
  const mol = T.findMOL(base, m), small = mol / 10;
  const g1 = T.responseDb(base, m, 1000, small), g10 = T.responseDb(base, m, 10000, small);
  const nz = T.noiseTest({ ...base, noise: true, jitter: true }, m, { dur: 0.4 }), nb = T.bandRms(nz.y);
  const molRms = mol / Math.SQRT2 * 10 ** (g1 / 20);
  // HF headroom: input amplitude at 10 kHz where output compresses by 3 dB vs small signal
  console.log(`${eqMode.padEnd(8)} bias ${bias}  10k re 1k ${(g10 - g1).toFixed(1)}  S/N ${dB(molRms / nb.rms).toFixed(1)} / ${dB(molRms / nb.rmsA).toFixed(1)}(A)`);
}
