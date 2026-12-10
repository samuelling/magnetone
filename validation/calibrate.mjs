// Align every format (bias by overbias, record treble trim), then measure MOL, S/N and response.
import fs from 'fs';
import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
const ALIGN = {   // overbias at fA (dB past its peak), and the record-EQ target, per format
  reel15: { fA: 10000, overDb: 3, fT: 16000, trimF: 18000 }, reel75: { fA: 10000, overDb: 3, fT: 12500, trimF: 16000 },
  reel375: { fA: 6300, overDb: 3, fT: 8000, trimF: 11000 }, cass1: { fA: 10000, overDb: 2, fT: 10000, trimF: 14000 },
  cass2: { fA: 10000, overDb: 2, fT: 12500, trimF: 15000 }, cass4: { fA: 10000, overDb: 2, fT: 12500, trimF: 15000 },
  dictation: { fA: 4000, overDb: 2, fT: 4000, trimF: 5000 },
};
const res = {};
const only = process.argv[2];
for (const fmt of T.FORMATS) {
  if (only && fmt.id !== only) continue;
  let p = T.defaultParams(fmt, { levelDb: 0, drive: 1, agc: false });
  let al = null;
  if (fmt.id === 'super8') { p.bias = 3; p.trimDb = 0; p.drive = 0.25; }
  else { const a = ALIGN[fmt.id]; p.trimF = a.trimF; al = T.align(p, a); p.bias = al.bias; p.trimDb = al.trimDb; }
  const m = T.buildModel(p);
  // drive so that MOL (3 % THD at 1 kHz) is reached by an input sine of amplitude 0.5 (−6 dBFS)
  if (fmt.id !== 'super8') { const mol1 = T.findMOL(p, m); p.drive = mol1 / 0.5; }
  const mol = T.findMOL(p, m);
  const small = mol / 10;   // −20 dB re MOL
  const g1 = T.responseDb(p, m, 1000, small);
  const outGain = 10 ** (-g1 / 20);
  const resp = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 10000, 12500, 16000, 20000].map(f => [f, T.responseDb(p, m, f, small) - g1]);
  const nz = T.noiseTest({ ...p, noise: true, jitter: true }, m, { dur: 1.0 });
  const nb = T.bandRms(nz.y);
  const molRms = mol / Math.SQRT2 * 10 ** (g1 / 20);
  res[fmt.id] = { bias: +p.bias.toFixed(4), trimDb: +p.trimDb.toFixed(2), trimF: p.trimF, drive: +p.drive.toFixed(5), outGain: +outGain.toFixed(5),
    molAmp: +mol.toFixed(4), snr: +dB(molRms / nb.rms).toFixed(1), snrA: +dB(molRms / nb.rmsA).toFixed(1), resp, peakBias: al && al.peakBias, perCell: m.perCell };
  console.log(fmt.id.padEnd(9), 'bias', p.bias.toFixed(2), 'trim', p.trimDb.toFixed(1), 'dB  MOL in', dB(mol).toFixed(1), 'dBFS',
    ' S/N', res[fmt.id].snr, 'dB unwtd,', res[fmt.id].snrA, 'dB(A)  particles/cell', m.perCell.toExponential(1));
  console.log('          resp', resp.map(([f, v]) => `${f >= 1000 ? f / 1000 + 'k' : f}:${v.toFixed(1)}`).join(' '));
}
fs.writeFileSync(only ? `align_${only}.json` : 'align.json', JSON.stringify(res, null, 1));
