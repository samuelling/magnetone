// Compare the JS stack/Preisach engine with the Python particle prototype on the same tone tests.
import fs from 'fs';
import * as T from '../js/tape-core.js';
const GEO = {
  super8:   { V: 0.0761, gRec: 2e-6, dRec: 0.3e-6, gPb: 1.2e-6, dPb: 1.0e-6, thick: 8e-6,  fBias: 60e3,  zone: 12e-6 },
  cassette: { V: 0.0476, gRec: 2e-6, dRec: 0.3e-6, gPb: 1.0e-6, dPb: 0.3e-6, thick: 5e-6,  fBias: 105e3, zone: 15.75e-6 },
  reel15:   { V: 0.381,  gRec: 8e-6, dRec: 0.2e-6, gPb: 3.0e-6, dPb: 0.3e-6, thick: 12e-6, fBias: 150e3, zone: 40.5e-6 },
};
const dB = v => 20 * Math.log10(v);
const rows = [];
const report = {};
for (const fmt of Object.keys(GEO)) {
  const py = JSON.parse(fs.readFileSync(`py_${fmt}.json`));
  const p = T.defaultParams(T.formatById('super8'), { ...GEO[fmt], layers: 4, bins: 6, headLen: 0, lowCut: 40, maxEqDb: 18,
    hkMed: 1, sigHk: 0.30, sigTh: 20, mr: 1, jitter: false, noise: false, biasPair: false, eqMode: 'playback', agc: false, levelDb: 0, drive: py.G, bias: py.B });
  const m = T.buildModel(p);
  const k = 2 / ((1920 - 1) / 2);   // numpy magnitude -> amplitude (Hann on the 1920-sample segment)
  const t0 = Date.now();
  const js = (g, b, f, a) => { const r = T.toneTest({ ...p, drive: g, bias: b }, m, f, a, { raw: true }); return [r.amp, r.thd]; };
  const out = { response: {}, bias: {}, thd: {}, nobias: {} };
  for (const f of Object.keys(py.response)) out.response[f] = js(py.G, py.B, +f, 0.2);
  for (const b of Object.keys(py.bias)) out.bias[b] = { 1000: js(py.G, +b, 1000, 0.3), 10000: js(py.G, +b, 10000, 0.3) };
  for (const a of Object.keys(py.thd)) out.thd[a] = js(py.G, py.B, 1000, +a);
  for (const a of Object.keys(py.nobias)) out.nobias[a] = js(6 * py.G, 0, 1000, +a);
  out.seconds = (Date.now() - t0) / 1000;
  report[fmt] = { py, js: out };
  console.log(`\n== ${fmt}  (python ${py.seconds.toFixed(0)} s with ${py.per_bin} particles/bin; js ${out.seconds.toFixed(1)} s, exact population)`);
  const r1p = py.response['1000'][0] * k, r1j = out.response['1000'][0];
  console.log(' level @1k (amp 0.2):  py', r1p.toFixed(4), ' js', r1j.toFixed(4), ` diff ${dB(r1j / r1p).toFixed(2)} dB`);
  console.log(' response re 1 kHz (amp 0.2)        py dB    js dB');
  for (const f of Object.keys(py.response)) console.log(`   ${f.padStart(6)} Hz  ${dB(py.response[f][0] / py.response['1000'][0]).toFixed(2).padStart(8)} ${dB(out.response[f][0] / out.response['1000'][0]).toFixed(2).padStart(8)}`);
  console.log(' bias sweep (amp 0.3), dB re max of 1 kHz   py 1k   js 1k | py 10k  js 10k');
  const mp = Math.max(...Object.values(py.bias).map(v => v['1000'][0])) , mj = Math.max(...Object.values(out.bias).map(v => v[1000][0]));
  for (const b of Object.keys(py.bias)) {
    const f = v => (v > 0 ? dB(v) : -99).toFixed(1).padStart(7);
    console.log(`   B=${b.padEnd(4)} ${f(py.bias[b]['1000'][0] / mp)} ${f(out.bias[b][1000][0] / mj)} | ${f(py.bias[b]['10000'][0] / mp)} ${f(out.bias[b][10000][0] / mj)}`);
  }
  console.log(' THD at 1 kHz vs drive amplitude        py %    js %');
  for (const a of Object.keys(py.thd)) console.log(`   ${a.padEnd(5)} ${(100 * py.thd[a][1]).toFixed(2).padStart(8)} ${(100 * out.thd[a][1]).toFixed(2).padStart(8)}`);
  console.log(' no bias (6x drive), output level vs input  py     js');
  for (const a of Object.keys(py.nobias)) console.log(`   ${a.padEnd(5)} ${(py.nobias[a][0] * k).toExponential(2).padStart(10)} ${out.nobias[a][0].toExponential(2).padStart(10)}`);
}
fs.writeFileSync('compare.json', JSON.stringify(report));
