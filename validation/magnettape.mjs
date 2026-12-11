// A magnet next to a recorded cassette: which magnets hurt, at what distance, and how the damage is laid out.
import * as T from '../js/tape-core.js';
import * as G from '../js/magnet.js';
const dB = v => 20 * Math.log10(v);
for (const id of ['cass1', 'cass4']) {
  const fmt = T.formatById(id), p = T.defaultParams(fmt, { noise: false, jitter: false, layers: 4, bins: 4 });
  const m = T.buildModel(p), n = Math.round(2.0 * T.FS), lengthM = n / T.FS * p.V;
  const x = Float32Array.from({ length: n }, (_, i) => 0.15 * Math.sin(2 * Math.PI * 1000 * i / T.FS));
  const a = T.headCurrent(x, p, { emphasis: false, trim: false });
  const rec = { kind: 'rec', cell0: 0, n, a, aStart: 0, bias: p.bias, fBias: p.fBias, phase: 0, id: 1 };
  const y0 = T.playbackWhole(p, m, T.recordTape(m, p, [rec], 0, n, 1), n);
  const env = y => { const w = Math.round(0.01 * T.FS), out = []; for (let s = 0; s + w <= n; s += w) { let q = 0; for (let i = s; i < s + w; i++) q += y[i] * y[i]; out.push(Math.sqrt(q / w)); } return out; };
  const e0 = env(y0);
  for (const [kind, dist] of [['fridge', 0], ['screwdriver', 0], ['speaker', 0], ['neodisc', 0], ['neodisc', 10e-3], ['neoblock', 0], ['neoblock', 15e-3]]) {
    const f = G.fieldAlongTape(p, fmt, kind, dist, 0, lengthM, true, 'place');
    const mp = { kind: 'magnet', K: f.K, nl: f.n, step: f.step, gStart: 0, hl: f.hl, hd: f.hd, ht: f.ht, id: 2 };
    const y = T.playbackWhole(p, m, T.recordTape(m, p, [rec, mp], 0, n, 1), n), e = env(y);
    const loss = e.map((v, i) => dB(v / e0[i])), worst = Math.min(...loss), hit = loss.filter(v => v < -1).length / loss.length;
    console.log(`${id} ${G.MAGNETS[kind].name.padEnd(24)} ${String(dist * 1e3).padStart(2)} mm off: peak field ${(f.peak * G.HK_FERRIC / 1e3).toFixed(1).padStart(6)} kA/m (${f.peak.toFixed(2)}× ferric median) · worst ${worst.toFixed(1)} dB · ${(100 * hit).toFixed(0)} % of the take down > 1 dB`);
  }
}
