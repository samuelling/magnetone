// Recording worker: each job records a run of tape cells and plays them back through the layer filters.
import * as T from './tape-core.js';
import * as S from './spin.js';
import * as DK from './disk-core.js';

const FIR = 8192, NFFT = 32768;   // chunks are 16384 cells (render.js)
let key = null, model = null, spectra = null, params = null;

function setup(p) {
  const k = JSON.stringify(p);
  if (k === key) return;
  key = k; params = p; model = T.buildModel(p); spectra = T.layerFilterSpectra(p, model, FIR, NFFT);
}

const measures = {
  // output at 1 kHz and 10 kHz across bias (small signal), dB re the aligned 1 kHz
  biasCurve(p) {
    const q = { ...p, agc: false, noise: false, jitter: false }, m = T.buildModel(q), amp = 0.05;
    const pts = []; for (let b = 0.3; b <= Math.max(14, p.bias * 2.5); b *= (p.depth === 'deep' ? 1.3 : 1.12)) pts.push(b);
    const r1 = pts.map(b => [b, T.responseDb({ ...q, bias: b }, m, 1000, amp)]);
    const r10 = pts.map(b => [b, T.responseDb({ ...q, bias: b }, m, 10000, amp)]);
    const ref = T.responseDb(q, m, 1000, amp);
    return { r1: r1.map(([b, v]) => [b, v - ref]), r10: r10.map(([b, v]) => [b, v - ref]), bias: p.bias };
  },
  response(p) {
    const q = { ...p, agc: false }, m = T.buildModel(q);
    const amp = 0.05, out = [];   // −20 dB re MOL (MOL is aligned to 0.5)
    const fs = []; for (let f = p.depth === 'deep' ? 250 : 25; f <= 22000; f *= 2 ** (p.depth === 'deep' ? 1 / 2 : 1 / 4)) fs.push(f);
    const ref = T.responseDb(q, m, 1000, amp);
    for (const f of fs) out.push([f, T.responseDb(q, m, f, amp) - ref]);
    const refM = T.responseDb(q, m, 1000, 0.5), hi = [];   // at MOL, each relative to its own 1 kHz: treble saturation
    for (const f of fs) hi.push([f, T.responseDb(q, m, f, 0.5) - refM]);
    return { small: out, mol: hi };
  },
  levels(p) {
    const q = { ...p, agc: false, noise: false, jitter: false }, m = T.buildModel(q);
    const pts = [];
    for (let db = -30; db <= 12; db += (p.depth === 'deep' ? 3 : 1.5)) {
      const amp = 0.5 * 10 ** (db / 20), r = T.toneTest(q, m, 1000, amp);
      pts.push([db, 20 * Math.log10(r.amp * p.outGain / 0.5), r.thd * 100, r.harm.map(h => h / r.amp)]);
    }
    const mol = T.findMOL(q, m);
    return { pts, molDb: 20 * Math.log10(mol / 0.5) };
  },
  noise(p) {
    const q = { ...p, agc: false }, m = T.buildModel(q);
    const nz = T.noiseTest({ ...q, noise: true }, m, { dur: p.depth === 'deep' ? 0.25 : 1.0 }), b = T.bandRms(nz.y);
    const mol = T.findMOL(q, m), g1 = T.responseDb(q, m, 1000, mol / 10);
    const molRms = mol / Math.SQRT2 * 10 ** (g1 / 20);
    return { spec: b.spec.map(([f, v]) => [f, v === null ? null : v + 20 * Math.log10(p.outGain)]), snr: 20 * Math.log10(molRms / b.rms), snrA: 20 * Math.log10(molRms / b.rmsA), perCell: m.perCell };
  },
  depth(p) {
    // magnetisation amplitude by layer for a 1 kHz and a 10 kHz tone at −10 dB re MOL
    const q = { ...p, agc: false, noise: false, jitter: false }, m = T.buildModel(q), out = {};
    for (const f of [1000, 10000]) {
      const n = Math.round(0.03 * T.FS), x = new Float32Array(n);
      for (let i = 0; i < n; i++) x[i] = 0.158 * Math.sin(2 * Math.PI * f * i / T.FS);
      const a = T.headCurrent(x, q), Mx = T.recordCells(m, q, a, 0, n, 0, n, 1);
      const amp = [];
      for (let l = 0; l < m.L; l++) { let re = 0, im = 0; for (let c = n / 3 | 0; c < n; c++) { re += Mx[c * (m.L2 || m.L) + l] * Math.cos(2 * Math.PI * f * c / T.FS); im += Mx[c * (m.L2 || m.L) + l] * Math.sin(2 * Math.PI * f * c / T.FS); } amp.push(2 * Math.hypot(re, im) / (n - (n / 3 | 0))); }
      out[f] = amp.map((v, l) => [m.ys[l] * 1e6, v]);
    }
    return out;
  },
  calibrate(p) {   // playback gain so a quiet 1 kHz tone comes back at the level it went in
    const q = { ...p, agc: false }, m = T.buildModel(q);
    return { outGain: 10 ** (-T.responseDb(q, m, 1000, 0.05) / 20) };
  },
  spinRule() { return S.spinRule(); },
  spinTime(p) { return S.spinTime(p); },
  particleCheck(p) { return S.particleCheck(p); },
  // small-signal response and distortion at MOL, the fast model against the deep one, each with its own alignment
  depthCompare(p) {
    const fs = [125, 250, 500, 1000, 2000, 4000, 8000, 12500, 16000], out = {};
    for (const depth of ['fast', 'deep']) {
      const q = T.defaultParams(T.formatById(p.format), { depth, layers: Math.min(6, p.layers), bins: Math.min(depth === 'deep' ? 4 : 8, p.bins), agc: false, noise: false, jitter: false }), m = T.buildModel(q);
      const ref = T.responseDb(q, m, 1000, 0.05), big = T.responseDb(q, m, 1000, 0.5);
      out[depth] = { small: fs.map(f => [f, T.responseDb(q, m, f, 0.05) - ref]), mol: fs.map(f => [f, T.responseDb(q, m, f, 0.5) - big]), thd: T.toneTest(q, m, 1000, 0.5).thd };
    }
    return out;
  },
  align(p, opts) {
    if (p.depth === 'deep') return T.alignDeep(p, opts);
    const r = T.align({ ...p, trimF: opts.trimF || p.trimF }, opts);
    const q = { ...p, bias: r.bias, trimDb: r.trimDb, trimF: opts.trimF || p.trimF, agc: false }, m = T.buildModel(q);
    const mol = T.findMOL(q, m); q.drive = q.drive * mol / 0.5;
    const out = { bias: r.bias, trimDb: r.trimDb, trimF: q.trimF, drive: q.drive };
    out.outGain = 10 ** (-T.responseDb(q, m, 1000, 0.05) / 20);
    return out;
  },
};

self.onmessage = e => {
  const d = e.data;
  try {
    if (d.type === 'chunk') {
      setup(d.params);
      const Mx = T.recordCells(model, params, d.a, d.aStart, d.nTotal, d.j0, d.count, d.seed);
      const y = T.playChunk(Mx, model.L, d.count, spectra, NFFT);
      // a coarse picture of the magnetisation for drawing: 256 columns × layers
      const cols = 256, L = model.L, vis = new Float32Array(cols * L), step = d.count / cols;
      for (let c = 0; c < cols; c++) { const i = Math.floor(c * step), st = Mx.length / d.count | 0; for (let l = 0; l < L; l++) vis[c * L + l] = Mx[i * st + l]; }
      self.postMessage({ type: 'chunk', id: d.id, y, vis, L }, [y.buffer, vis.buffer]);
    } else if (d.type === 'tape') {
      setup(d.params);
      const Mx = T.recordTape(model, params, d.passes, d.j0, d.count, d.seed);
      const y = T.playChunk(Mx, model.L, d.count, spectra, NFFT);
      const cols = 256, L = model.L, vis = new Float32Array(cols * L), step = d.count / cols;
      for (let c = 0; c < cols; c++) { const i = Math.floor(c * step), st = Mx.length / d.count | 0; for (let l = 0; l < L; l++) vis[c * L + l] = Mx[i * st + l]; }
      self.postMessage({ type: 'tape', id: d.id, y, vis, L }, [y.buffer, vis.buffer]);
    } else if (d.type === 'disk') {
      const e = DK.renderE(d.p, d.t, d.passes, d.i0, d.count, d.seed, d.flaws);
      self.postMessage({ type: 'disk', id: d.id, e }, [e.buffer]);
    } else if (d.type === 'measure') {
      self.postMessage({ type: 'measure', id: d.id, result: measures[d.what](d.params, d.opts || {}) });
    }
  } catch (err) {
    self.postMessage({ type: 'error', id: d.id, message: String(err && err.stack || err) });
  }
};
