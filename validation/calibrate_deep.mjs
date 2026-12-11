// Align each format for the deep model (3-D axes, interaction fields, the coating's own field): bias by overbias, record
// treble trim, drive for MOL at −6 dBFS, playback gain. Coarser than calibrate.mjs, because every render is slow.
import fs from 'fs';
import * as T from '../js/tape-core.js';
import { ALIGNMENT } from '../js/align.js';
const dB = v => 20 * Math.log10(v);
const ALIGN = {
  reel15: { fA: 10000, overDb: 3, fT: 16000, trimF: 18000 }, reel75: { fA: 10000, overDb: 3, fT: 12500, trimF: 16000 },
  reel375: { fA: 6300, overDb: 3, fT: 8000, trimF: 11000 }, cass1: { fA: 10000, overDb: 2, fT: 10000, trimF: 14000 },
  cass2: { fA: 10000, overDb: 2, fT: 12500, trimF: 15000 }, cass4: { fA: 10000, overDb: 2, fT: 12500, trimF: 15000 },
  dictation: { fA: 4000, overDb: 2, fT: 4000, trimF: 5000 }, super8: { fA: 5000, overDb: 2, fT: 5000, trimF: 7000 },
};
const SIM = { depth: 'deep', layers: 5, bins: 3, azBins: 2, agc: false, noise: false, jitter: false };
const tone = (p, m, f, amp) => T.toneTest(p, m, f, amp, { dur: 0.035, skip: 0.012 });
const resp = (p, m, f, amp) => dB(tone(p, m, f, amp).amp / amp);
const out = {};
for (const id of process.argv.slice(2)) {
  const fmt = T.formatById(id), a = ALIGN[id], fast = ALIGNMENT[id] || { bias: 3, drive: 0.25, trimDb: 0 }, t0 = Date.now();
  const p = T.defaultParams(fmt, { ...SIM, levelDb: 0, trimF: a.trimF, trimDb: 0, drive: fast.drive * 8, bias: fast.bias });
  const m = T.buildModel(p), amp = 0.05;
  // bias: output at fA across bias, then the point overDb past the peak
  const bs = [0.3, 0.4, 0.5, 0.6, 0.75, 0.9, 1.05, 1.2, 1.4, 1.7, 2.0, 2.4].map(k => fast.bias * k), cv = bs.map(b => resp({ ...p, bias: b }, m, a.fA, amp));
  let ip = cv.indexOf(Math.max(...cv)), bias = bs[bs.length - 1];
  for (let i = ip; i < bs.length - 1; i++) if (cv[i + 1] <= cv[ip] - a.overDb) { const fr = (cv[i] - (cv[ip] - a.overDb)) / (cv[i] - cv[i + 1]); bias = bs[i] * (bs[i + 1] / bs[i]) ** fr; break; }
  p.bias = bias;
  // treble trim: flat at fT re 1 kHz (secant on the measured difference)
  const at = t => resp({ ...p, trimDb: t }, m, a.fT, amp) - resp({ ...p, trimDb: t }, m, 1000, amp);
  let t0v = 0, d0 = at(0), t1v = Math.min(40, Math.max(-6, -d0)), d1 = at(t1v);
  for (let it = 0; it < 2 && Math.abs(d1) > 0.3; it++) { const t2 = Math.min(48, Math.max(-6, t1v - d1 * (t1v - t0v) / ((d1 - d0) || 1e-9))); t0v = t1v; d0 = d1; t1v = t2; d1 = at(t2); }
  p.trimDb = t1v;
  // drive: 3 % third harmonic distortion at 1 kHz from an input sine of amplitude 0.5
  let lo = 0.02, hi = 8;
  for (let it = 0; it < 9; it++) { const mid = Math.sqrt(lo * hi); if (tone(p, m, 1000, mid).thd > 0.03) hi = mid; else lo = mid; }
  const mol = Math.sqrt(lo * hi); p.drive = p.drive * mol / 0.5;
  const g1 = resp(p, m, 1000, 0.05), outGain = 10 ** (-g1 / 20);
  const r = [100, 1000, 4000, a.fT].map(f => `${f}:${(resp(p, m, f, 0.05) - g1).toFixed(1)}`).join(' ');
  out[id] = { bias: +bias.toFixed(4), trimDb: +p.trimDb.toFixed(2), trimF: a.trimF, drive: +p.drive.toFixed(5), outGain: +outGain.toFixed(5) };
  console.log(id.padEnd(9), JSON.stringify(out[id]), '| fast bias', fast.bias, 'drive', fast.drive, '| signal/bias at MOL', dB(p.drive * 0.5 / bias).toFixed(1), 'dB | resp', r, '| bias curve', cv.map(v => v.toFixed(1)).join(' '), '|', ((Date.now() - t0) / 1000).toFixed(0), 's');
  fs.writeFileSync(new URL(`./align_deep_${id}.json`, import.meta.url), JSON.stringify(out[id]));
}
