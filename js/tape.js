// A tape you keep: its history of passes, rendered by the workers, plus what happens to it on the shelf and in the machine.
import * as T from './tape-core.js';

const FIR = 8192, CHUNK = 16384;
let seedCounter = (Date.now() % 100000) | 0;

export class Tape {
  constructor(fmt, p, { generation = 1 } = {}) {
    this.fmt = fmt; this.p = { ...p, emph: { ...p.emph } };   // the tape's physics is fixed when it is made
    this.seed = ++seedCounter; this.tracks = p.channels; this.generation = generation;
    this.passes = Array.from({ length: this.tracks }, () => []);
    this.flux = Array.from({ length: this.tracks }, () => new Float32Array(0));
    this.orig = Array.from({ length: this.tracks }, () => new Float32Array(0));
    this.cells = 0; this.nextId = 1; this.storage = []; this.wear = 0; this.plays = 0; this.log = [];
  }
  get seconds() { return this.cells / T.FS; }
  get recorded() { return this.passes.some(ps => ps.some(x => x.kind === 'rec')); }
  grow(n) {
    if (n <= this.cells) return;
    const g = a => { const b = new Float32Array(n); b.set(a); return b; };
    this.flux = this.flux.map(g); this.orig = this.orig.map(g); this.cells = n;
  }
  // chs: one array per track, or null for a track left alone. pe: the electronics for this pass (bias, level, EQ…)
  addRecord(chs, startSec, pe, { erase = true, eraseLevel = null } = {}) {
    const cell0 = Math.round(startSec * T.FS), n = Math.max(...chs.map(c => (c ? c.length : 0)));
    this.grow(cell0 + n);
    chs.forEach((x, t) => {
      if (!x) return;
      if (erase) this.passes[t].push({ kind: 'erase', cell0, n: x.length, id: this.nextId++, level: eraseLevel });
      const a = T.headCurrent(x, pe);
      this.passes[t].push({ kind: 'rec', cell0, n: x.length, a, aStart: 0, bias: pe.bias, fBias: pe.fBias, phase: Math.random() / pe.fBias, id: this.nextId++ });
      this.orig[t].fill(0, cell0, cell0 + x.length); this.orig[t].set(x, cell0);
    });
    this.storage = [];   // freshly written: what happened on the shelf before is overwritten (an approximation for unrecorded stretches)
  }
  addBulkErase() { for (const ps of this.passes) ps.push({ kind: 'bulk', id: this.nextId++ }); this.storage = []; for (const o of this.orig) o.fill(0); }
  // the tape's full read-out (flux, before playback electronics), re-rendered from its whole history
  async render(pool, sim, { onProgress, onVis } = {}) {
    const p = { ...this.p, layers: sim.layers, bins: sim.bins, noise: sim.noise ?? true, jitter: true, eraseLevel: this.p.eraseLevel };
    const m = T.buildModel(p), zoneCells = Math.ceil(m.zone / p.V * T.FS) + 4, n = this.cells;
    const outs = Array.from({ length: this.tracks }, () => new Float32Array(n));
    const jobs = [];
    this.passes.forEach((passes, t) => {
      for (let j0 = 0; j0 < n; j0 += CHUNK) {
        const count = Math.min(CHUNK, n - j0), lo = j0 - zoneCells, hi = j0 + count + zoneCells;
        const sl = []; const transfer = [];
        for (const ps of passes) {
          if (ps.kind === 'bulk') { sl.length = 0; transfer.length = 0; sl.push({ kind: 'bulk', id: ps.id }); continue; }
          if (ps.cell0 + ps.n < lo || ps.cell0 > hi) continue;
          if (ps.kind === 'erase') { sl.push({ kind: 'erase', cell0: ps.cell0, n: ps.n, id: ps.id, level: ps.level }); continue; }
          const s0 = Math.max(0, lo - ps.cell0 - 2), s1 = Math.min(ps.n, hi - ps.cell0 + 2), a = ps.a.slice(s0, s1);
          sl.push({ kind: 'rec', cell0: ps.cell0, n: ps.n, a, aStart: s0, bias: ps.bias, fBias: ps.fBias, phase: ps.phase, id: ps.id });
          transfer.push(a.buffer);
        }
        jobs.push({ t, j0, count, sl, transfer });
      }
    });
    let done = 0; const t0 = performance.now();
    await Promise.all(jobs.map(job => pool.run({ type: 'tape', params: p, passes: job.sl, j0: job.j0, count: job.count, seed: this.seed * 31 + job.t }, job.transfer).then(d => {
      const o = outs[job.t], base = job.j0 - FIR / 2;
      for (let i = 0; i < job.count + FIR - 1; i++) { const k = base + i; if (k >= 0 && k < n) o[k] += d.y[i]; }
      done++;
      if (onVis) onVis(job.t, job.j0 / n, job.count / n, d.vis, d.L);
      if (onProgress) onProgress(done / jobs.length, (performance.now() - t0) / 1000);
    })));
    this.flux = outs;
  }
  // what you hear: the read-out through the tape's flaws and shelf life, then the playback electronics and the transport
  playback(pe) {
    const p = this.p, lengthM = this.cells / T.FS * p.V;
    const dfx = T.defects(p, lengthM, this.wear, this.seed);
    return this.flux.map((y, t) => {
      let z = T.dropouts(y, p, dfx);
      if (this.storage.length) z = T.shelf(z, p, this.storage, this.rewound !== false);
      z = T.applyEmphasis(z, pe.emph, true);
      const g = pe.outGain || 1; for (let i = 0; i < z.length; i++) z[i] *= g;
      if (pe.transport && pe.wrms > 0) z = T.transport(z, { ...pe, V: p.V }, this.seed + 31 * t + this.plays);
      return z;
    });
  }
  defectCount() { return T.defects(this.p, this.cells / T.FS * this.p.V, this.wear, this.seed).length; }
}
