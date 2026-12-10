// Print-through level: a 1 kHz burst, stored, then the echo one wrap away measured against the burst.
import * as T from '../js/tape-core.js';
const dB = v => 20 * Math.log10(v);
for (const id of ['reel15', 'reel75', 'cass1']) {
  const p = T.defaultParams(T.formatById(id));
  const n = 8 * T.FS, y = new Float32Array(n), b0 = 4 * T.FS, b1 = b0 + T.FS / 2;
  for (let i = b0; i < b1; i++) y[i] = Math.sin(2 * Math.PI * 1000 * i / T.FS);
  const rms = (a, s, e) => { let q = 0; for (let i = s; i < e; i++) q += a[i] * a[i]; return Math.sqrt(q / (e - s)); };
  const line = [];
  for (const [lab, sec, t] of [['1 day', 86400, 20], ['1 year', 3.15e7, 20], ['10 years', 3.15e8, 20], ['1 year at 35 °C', 3.15e7, 35]]) {
    const z = T.shelf(y, p, [{ seconds: sec, tempC: t }], true);
    const d = Math.round(2 * Math.PI * p.reelR / p.V * T.FS);   // about one wrap near the outside of the reel
    const pre = rms(z, b0 - d + 2000, b1 - d - 2000), main = rms(z, b0 + 2000, b1 - 2000);
    line.push(`${lab}: ${dB(pre / main).toFixed(1)} dB`);
  }
  console.log(id.padEnd(7), `wrap ${(2 * Math.PI * p.reelR / p.V).toFixed(2)} s · pre-echo`, line.join(' · '));
}
