import * as T from '../js/tape-core.js';
for (const id of ['reel75', 'cass1', 'reel15']) for (const pair of [false, true]) for (const [noise, jitter] of [[false, false], [false, true], [true, true]]) {
  const p = T.defaultParams(T.formatById(id), { biasPair: pair, noise, jitter, bias: 2.5, drive: 1, agc: false });
  const m = T.buildModel(p);
  const nz = T.noiseTest(p, m, { dur: 0.4 }), b = T.bandRms(nz.y);
  const peak = b.spec.reduce((a, v) => (v[1] !== null && v[1] > a[1] ? v : a), [0, -999]);
  console.log(id.padEnd(7), pair ? 'pair  ' : 'single', `noise ${noise ? 'on ' : 'off'} jitter ${jitter ? 'on ' : 'off'}`, 'rms', (20 * Math.log10(b.rms)).toFixed(1), 'dB  loudest band', Math.round(peak[0]), 'Hz');
}
