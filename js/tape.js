// A tape you keep: its history of passes, rendered by the workers, plus what happens to it on the shelf and in the machine.
import * as T from './tape-core.js';
import * as G from './magnet.js';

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
      const a = T.headCurrent(x, pe), id = this.nextId++;
      // flaws on the tape now, plus dust passing the head during this take, lift the tape off the record head
      const toCells = d => ({ c0: Math.round(d.x / this.p.V * T.FS) - Math.round(d.len / this.p.V * T.FS / 2), c1: Math.round(d.x / this.p.V * T.FS) + Math.max(1, Math.round(d.len / this.p.V * T.FS / 2)), d: d.d });
      const lengthM = this.cells / T.FS * this.p.V;
      const drops = [...T.defects(this.p, lengthM, this.wear, this.seed), ...T.dust(this.p, lengthM, this.seed * 1009 + id)].map(toCells)
        .filter(d => d.c1 > cell0 && d.c0 < cell0 + x.length);
      this.passes[t].push({ kind: 'rec', cell0, n: x.length, a, aStart: 0, bias: pe.bias, fBias: pe.fBias, phase: Math.random() / pe.fBias, id, drops });
      this.orig[t].fill(0, cell0, cell0 + x.length); this.orig[t].set(x, cell0);
    });
  }
  // time on the shelf becomes part of the history: which particles turned thermally active, and the field of the neighbouring
  // wraps at that moment. The current read-out updates straight away; later recordings re-read it through the history.
  addShelf(seconds, tempC, rewound) {
    const phi = T.thermalFraction(this.p, seconds, tempC);
    this.storage.push({ seconds, tempC, rewound }); this.rewound = rewound;
    this.flux = this.flux.map((y, t) => {
      const f = T.printField(y, this.p, rewound);
      this.passes[t].push({ kind: 'shelf', cell0: 0, n: this.cells, phi, f, id: this.nextId++ });
      const z = new Float32Array(y.length); for (let i = 0; i < y.length; i++) z[i] = y[i] * (1 - phi) + phi * f[i];
      return z;
    });
    return phi;
  }
  // a magnet set down on the cassette or reel (or waved past it), given as a pass with the field along the take
  addMagnet(kind, dist, path) {
    const lengthM = this.cells / T.FS * this.p.V, peaks = [];
    this.passes.forEach((ps, t) => {
      const f = G.fieldAlongTape(this.p, this.fmt, kind, dist, t, lengthM, this.rewound !== false, path);
      ps.push({ kind: 'magnet', K: f.K, n: f.n, step: f.step, hl: f.hl, hd: f.hd, ht: f.ht, id: this.nextId++ });
      peaks.push(f.peak);
    });
    return peaks;
  }
  addBulkErase() { for (const ps of this.passes) ps.push({ kind: 'bulk', id: this.nextId++ }); for (const o of this.orig) o.fill(0); }
  // the tape's full read-out (flux, before playback electronics), re-rendered from its whole history
  async render(pool, sim, { onProgress, onVis } = {}) {
    const p = { ...this.p, layers: sim.layers, bins: sim.bins, noise: sim.noise ?? true, jitter: true, eraseLevel: this.p.eraseLevel };
    const m = T.buildModel(p), zoneCells = Math.ceil(m.zone / p.V * T.FS) + 4 + (m.deepMargin || 0), n = this.cells;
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
          if (ps.kind === 'magnet') {
            const x0 = lo / T.FS * this.p.V, x1 = hi / T.FS * this.p.V, i0 = Math.max(0, Math.floor(x0 / ps.step) - 1), i1 = Math.min(ps.n - 1, Math.ceil(x1 / ps.step) + 1);
            if (i1 <= i0) continue;
            const nl = i1 - i0 + 1, pick = a => { const o = new Float32Array(ps.K * nl); for (let k = 0; k < ps.K; k++) o.set(a.subarray(k * ps.n + i0, k * ps.n + i0 + nl), k * nl); return o; };
            const hl = pick(ps.hl), hd = pick(ps.hd), ht = pick(ps.ht);
            sl.push({ kind: 'magnet', K: ps.K, nl, step: ps.step, gStart: i0, hl, hd, ht, id: ps.id }); transfer.push(hl.buffer, hd.buffer, ht.buffer); continue;
          }
          if (ps.kind === 'shelf') {
            const s0 = Math.max(0, lo - 2), s1 = Math.min(ps.n, hi + 2), f = ps.f.slice(s0, s1);
            sl.push({ kind: 'shelf', cell0: ps.cell0, n: ps.n, phi: ps.phi, f, fStart: s0, id: ps.id }); transfer.push(f.buffer); continue;
          }
          const s0 = Math.max(0, lo - ps.cell0 - 2), s1 = Math.min(ps.n, hi - ps.cell0 + 2), a = ps.a.slice(s0, s1);
          const drops = (ps.drops || []).filter(d => d.c1 > lo && d.c0 < hi).map(d => ({ c0: d.c0, c1: d.c1, d: d.d }));
          sl.push({ kind: 'rec', cell0: ps.cell0, n: ps.n, a, aStart: s0, bias: ps.bias, fBias: ps.fBias, phase: ps.phase, id: ps.id, drops });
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
      let z = T.dropouts(y, p, dfx);   // flaws lift the tape off the playback head too (shelf time is already in the read-out)
      z = T.applyEmphasis(z, pe.emph, true);
      const g = pe.outGain || 1; for (let i = 0; i < z.length; i++) z[i] *= g;
      if (pe.transport && pe.wrms > 0) z = T.transport(z, { ...pe, V: p.V }, this.seed + this.plays);   // one capstan: both tracks share the same wow and flutter
      return z;
    });
  }
  defectCount() { return T.defects(this.p, this.cells / T.FS * this.p.V, this.wear, this.seed).length; }
}
