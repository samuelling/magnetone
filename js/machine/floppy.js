// A disk and the drive it goes in. The disk is its history (every write, every magnet), read back through the particle
// engine a chunk at a time; the drive turns it, steps the head, and reads and writes sectors as the controller chip did.
import * as D from '../disk-core.js';
import * as G from '../magnet.js';

let seedCounter = (Date.now() % 100000) | 0;
const N = D.NCELL, MARGIN = 96, MAG_A = 1440, KEEP = 12, JACKET = 0.4e-3;

export class Disk {
  // p: the engine's parameters; another disk format brings its own geometry in them (rOf, ncOf, cellS, secOf, jacket)
  constructor({ label = 'Disk', flawsPerM = 0.03, p = null } = {}) {
    this.label = label; this.p = p || D.diskParams(); this.count = this.p.rOf ? this.p.rOf.length : D.TRACKS; this.seed = ++seedCounter; this.nextId = 1; this.writeProtect = false;
    const rand = D.mulberry32(this.seed * 7919 + 13);
    this.tracks = Array.from({ length: this.count }, (_, t) => {
      const g = D.trackGeom(t, this.p), flaws = [], N = g.ncell, nch = N / D.CHUNK;
      let n = 0, pr = Math.exp(-flawsPerM * 2 * Math.PI * g.r), acc = rand(); while (acc > pr) { n++; acc *= rand(); }   // Poisson
      for (let i = 0; i < n; i++) { const len = 200e-6 * Math.exp(0.8 * (rand() * 2 - 1)), c = rand() * N, h = len / g.dx / 2; flaws.push({ c0: c - h, c1: c + h, d: 3e-6 * Math.exp(0.7 * (rand() * 2 - 1)) }); }
      return { t, n: N, nch, passes: [], e: null, valid: new Uint8Array(nch), cgen: new Uint32Array(nch), pending: new Map(), map: new Float32Array(nch * 8), mapOk: new Uint8Array(nch), status: new Uint8Array(this.p.secOf ? this.p.secOf[t] : D.SECTORS), flaws, used: 0 };
    });
    this.marks = []; this.onChange = null; this.tick = 0;
  }
  get formatted() { return this.tracks.some(tr => tr.passes.some(p => p.kind === 'w')); }
  changed() { if (this.onChange) this.onChange(); }
  invalidate(t, c0 = 0, c1 = this.tracks[t].n) {
    const tr = this.tracks[t]; tr.status.fill(0);
    const a = Math.floor((c0 - MARGIN) / D.CHUNK), b = Math.floor((c1 + MARGIN) / D.CHUNK);
    for (let q = a; q <= b && q < a + tr.nch; q++) { const c = ((q % tr.nch) + tr.nch) % tr.nch; tr.valid[c] = 0; tr.mapOk[c] = 0; tr.cgen[c]++; }
    this.changed();
  }
  // a write: { c0, c1, rev, s0 } in cells; c0 is brought into the ring, and c1 may run past the index
  addWrite(t, ps) {
    const tr = this.tracks[t], sh = Math.floor(ps.c0 / tr.n) * tr.n;
    if (sh) { ps.c0 -= sh; ps.c1 -= sh; for (let i = 0; i < ps.rev.length; i++) ps.rev[i] -= sh; }
    ps.kind = 'w'; ps.id = this.nextId++;
    // an older write wholly under enough newer ones cannot be read back any more: forget it
    const covers = (a, b) => (a.c0 <= b.c0 && a.c1 >= b.c1) || (a.c1 > tr.n && a.c0 - tr.n <= b.c0 && a.c1 - tr.n >= b.c1);
    tr.passes = tr.passes.filter((old, i) => {
      if (old.kind !== 'w') return true;
      let k = covers(ps, old) ? 1 : 0; for (let q = i + 1; q < tr.passes.length; q++) if (tr.passes[q].kind === 'w' && covers(tr.passes[q], old)) k++;
      return k < this.p.depthMax;
    });
    tr.passes.push(ps);
    this.invalidate(t, ps.c0, ps.c1);
  }
  bulkErase() { for (const tr of this.tracks) { tr.passes = []; this.invalidate(tr.t); } this.marks = []; }
  // a magnet set down on the jacket at radius r, angle theta, its face `dist` above the jacket, then lifted off
  addMagnet(kind, r, theta, dist = 0) {
    const blocks = G.placed(kind, r * Math.cos(theta), r * Math.sin(theta), (this.p.jacket || JACKET) + dist), floor = this.p.hkMed * Math.exp(-3 * this.p.sigHk) * 0.5;
    let peak = 0, hit = 0;
    for (const tr of this.tracks) {
      const rt = D.trackGeom(tr.t, this.p).r, ht = new Float32Array(MAG_A), hn = new Float32Array(MAG_A), hr = new Float32Array(MAG_A); let mx = 0;
      for (let i = 0; i < MAG_A; i++) {
        const ph = 2 * Math.PI * i / MAG_A, c = Math.cos(ph), s = Math.sin(ph), [Hx, Hy, Hz] = G.magnetH(blocks, rt * c, rt * s, 0);
        ht[i] = (-s * Hx + c * Hy) / G.HK_FERRIC; hr[i] = (c * Hx + s * Hy) / G.HK_FERRIC; hn[i] = Hz / G.HK_FERRIC;
        mx = Math.max(mx, Math.hypot(ht[i], hr[i], hn[i]));
      }
      peak = Math.max(peak, mx);
      if (mx < floor) continue;
      tr.passes.push({ kind: 'mag', ht, hn, hr, id: this.nextId++ }); this.invalidate(tr.t); hit++;
    }
    this.marks.push({ kind, r, theta });
    return { peak, tracks: hit };
  }
  // the history a chunk needs, in its own frame
  slice(t, a, b) {
    const tr = this.tracks[t], lo = a - MARGIN, hi = b + MARGIN, out = [], transfer = [];
    for (const ps of tr.passes) {
      if (ps.kind === 'mag') {
        const da = tr.n / MAG_A, i0 = Math.floor(lo / da) - 1, i1 = Math.ceil(hi / da) + 1, n = i1 - i0 + 1;
        const pick = src => { const o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = src[(((i0 + i) % MAG_A) + MAG_A) % MAG_A]; return o; };
        const s = { kind: 'mag', x0: i0 * da, da, ht: pick(ps.ht), hn: pick(ps.hn), hr: pick(ps.hr), id: ps.id };
        out.push(s); transfer.push(s.ht.buffer, s.hn.buffer, s.hr.buffer); continue;
      }
      for (const sh of [tr.n, 0, -tr.n]) {   // the part of a pass written earlier comes first
        if (ps.c0 + sh >= hi || ps.c1 + sh <= lo) continue;
        const rev = ps.rev; let i0 = 0, i1 = rev.length, x = lo - 32 - sh;
        { let l = 0, h = rev.length; while (l < h) { const m = (l + h) >> 1; if (rev[m] < x) l = m + 1; else h = m; } i0 = l; }
        x = hi + 32 - sh; { let l = i0, h = rev.length; while (l < h) { const m = (l + h) >> 1; if (rev[m] <= x) l = m + 1; else h = m; } i1 = l; }
        const r = new Float64Array(i1 - i0); for (let i = i0; i < i1; i++) r[i - i0] = rev[i] + sh;
        out.push({ kind: 'w', c0: i0 > 0 ? rev[i0 - 1] + sh : ps.c0 + sh, c1: i1 < rev.length ? rev[i1] + sh : ps.c1 + sh, rev: r, s0: (i0 & 1) ? -ps.s0 : ps.s0, settled: i0 > 0, id: ps.id });
        transfer.push(r.buffer);
      }
    }
    const flaws = []; for (const f of tr.flaws) for (const sh of [tr.n, 0, -tr.n]) if (f.c0 + sh < hi && f.c1 + sh > lo) flaws.push({ c0: f.c0 + sh, c1: f.c1 + sh, d: f.d });
    return { passes: out, flaws: flaws.length ? flaws : null, transfer };
  }
  // render what is missing of a track (all of it, starting at the chunk under the head)
  ensure(pool, t, fromCell = 0) {
    const tr = this.tracks[t], jobs = [], c0 = Math.floor(fromCell / D.CHUNK);
    tr.used = ++this.tick;
    if (!tr.e) {
      tr.e = new Float32Array(tr.n); tr.valid.fill(0);
      const live = this.tracks.filter(x => x.e && x.pending.size === 0 && x !== tr).sort((x, y) => x.used - y.used);
      while (live.length >= KEEP) { const old = live.shift(); old.e = null; old.valid.fill(0); }
    }
    for (let q = 0; q < tr.nch; q++) {
      const c = (c0 + q) % tr.nch;
      if (tr.valid[c]) continue;
      const gen = tr.cgen[c], key = c + ':' + gen;
      if (!tr.pending.has(key)) {
        const sl = this.slice(t, c * D.CHUNK, (c + 1) * D.CHUNK);
        const pr = pool.run({ type: 'disk', p: this.p, t, passes: sl.passes, flaws: sl.flaws, i0: c * D.CHUNK, count: D.CHUNK, seed: this.seed * 64 + t }, sl.transfer).then(d => {
          tr.pending.delete(key);
          if (tr.cgen[c] !== gen || !tr.e) return;
          tr.e.set(d.e, c * D.CHUNK); tr.valid[c] = 1; tr.map.set(D.mapBins(d.e), c * 8); tr.mapOk[c] = 1; this.changed();
        }, err => { tr.pending.delete(key); throw err; });
        tr.pending.set(key, pr);
      }
      jobs.push(tr.pending.get(key));
    }
    return jobs.length ? Promise.all(jobs).then(() => (tr.valid.every(v => v) ? undefined : this.ensure(pool, t, fromCell))) : Promise.resolve();
  }
  window(t, start, len) {
    const tr = this.tracks[t], e = tr.e, out = new Float32Array(len); let s = ((Math.floor(start) % tr.n) + tr.n) % tr.n, o = 0;
    while (o < len) { const n = Math.min(len - o, tr.n - s); out.set(e.subarray(s, s + n), o); o += n; s = 0; }
    return out;
  }
  // flaws as the read head meets them: the signal drops by the spacing loss at the shortest wavelength
  lifts(t, start, len) {
    const tr = this.tracks[t], lam = 2 * D.HALF * D.trackGeom(t, this.p).dx, out = [];
    for (const f of tr.flaws) for (const sh of [0, tr.n, 2 * tr.n]) if (f.c0 + sh < start + len && f.c1 + sh > start) out.push({ c0: f.c0 + sh, c1: f.c1 + sh, f: Math.exp(-2 * Math.PI * f.d / lam) });
    return out;
  }
  // a disk made from sector contents (each track laid down as a format would, already holding its data)
  static fromSectors(label, get, damOf = t => (t === 17 ? 0xFA : 0xFB)) {
    const d = new Disk({ label });
    for (let t = 0; t < D.TRACKS; t++) {
      const img = D.trackImage(t, s => get(t, s), damOf(t)), raw = D.fmEncode(img.bytes, img.clocks), full = new Uint8Array(N / D.HALF).fill(1);
      full.set(raw.subarray(0, full.length));
      const ps = D.writePass(full, 0, 0, t & 1 ? 1 : -1, N); ps.kind = 'w'; ps.id = d.nextId++;
      d.tracks[t].passes.push(ps);
    }
    return d;
  }
}

// ---------------------------------------------------------------- the drive and its controller
// clock: { now(): seconds, sleep(seconds): Promise } in the computer's own time. hooks: step(), motor(on), busy(on), change().
export class Drive {
  constructor({ pool, clock, hooks = {} }) {
    this.pool = pool; this.clock = clock; this.h = hooks; this.disk = null; this.closed = false; this.track = 5 + Math.floor(Math.random() * 25);
    this.motor = false; this.t0 = 0; this.eps0 = (Math.random() - 0.5) * 0.006; this.lastUse = -1e9; this.active = 0; this.rand = D.mulberry32((Math.random() * 1e9) | 0); this.flip = 1;
    this.chain = Promise.resolve();
  }
  get ready() { return !!this.disk && this.closed; }
  eps() { return this.eps0 + 0.0015 * Math.sin(this.clock.now() * 1.9); }
  angle() { return (((this.clock.now() - this.t0) / D.REV_S * N * (1 + this.eps0)) % N + N) % N; }
  insert(disk) { this.disk = disk; this.closed = true; if (this.h.change) this.h.change(); }
  eject() { const d = this.disk; this.disk = null; this.closed = false; this.motor = false; if (this.h.motor) this.h.motor(false); if (this.h.change) this.h.change(); return d; }
  // one operation at a time
  run(fn) {
    const go = async () => { this.active++; if (this.h.busy) this.h.busy(true); try { return await fn(); } finally { this.active--; this.lastUse = this.clock.now(); if (!this.active && this.h.busy) this.h.busy(false); } };
    const pr = this.chain.then(go, go); this.chain = pr.catch(() => {}); return pr;
  }
  idle() { if (this.motor && !this.active && this.clock.now() - this.lastUse > 2.5) { this.motor = false; if (this.h.motor) this.h.motor(false); } }
  async spin() {
    if (!this.ready) throw new DriveError('NR');
    if (!this.motor) { this.motor = true; this.t0 = this.clock.now() - Math.random() * D.REV_S; if (this.h.motor) this.h.motor(true); await this.clock.sleep(0.5); }
  }
  async seek(t) {
    while (this.track !== t) { this.track += t > this.track ? 1 : -1; if (this.h.step) this.h.step(this.track); await this.clock.sleep(0.04); }
    await this.clock.sleep(0.015);
  }
  async restore() { for (let i = 0; i < 4 && this.track < D.TRACKS - 1; i++) { this.track++; if (this.h.step) this.h.step(this.track); await this.clock.sleep(0.04); } await this.seek(0); }
  // one turn (and a little more) of the track under the head, through the read chain
  async turn(t, fromIndex = false) {
    const disk = this.disk, start = fromIndex ? 0 : this.angle(), W = N + 46000, eps = this.eps();
    await disk.ensure(this.pool, t, start);
    if (this.disk !== disk) throw new DriveError('NR');
    const pulses = D.detectPulses(disk.window(t, start, W), Math.floor(start), disk.p, this.rand, disk.lifts(t, start, W));
    const sep = D.separate(pulses, eps), secs = D.findSectors(sep.raw, sep.pos), st = disk.tracks[t].status;
    for (let s = 0; s < D.SECTORS; s++) { const f = secs.filter(x => x.idOk && x.track === t && x.sector === s); st[s] = f.some(x => x.dataOk) ? 1 : f.length ? 2 : 3; }
    disk.changed();
    return { secs, start, eps, pulses: pulses.length };
  }
  readSector(t, s) {
    return this.run(async () => {
      await this.spin(); await this.seek(t);
      const { secs, start, eps } = await this.turn(t), hit = secs.find(x => x.idOk && x.track === t && x.sector === s && x.data);
      if (!hit) { await this.clock.sleep(2 * D.REV_S); return { err: 'RNF' }; }
      await this.clock.sleep((hit.endPos - start) * D.CELL_S / (1 + eps));
      return hit.dataOk ? { data: hit.data, dam: hit.dam } : { err: 'CRC', data: hit.data };
    });
  }
  writeSector(t, s, data, dam = 0xFB) {
    return this.run(async () => {
      await this.spin(); await this.seek(t);
      if (this.disk.writeProtect) return { err: 'WP' };
      const { secs, start, eps } = await this.turn(t), hit = secs.find(x => x.idOk && x.track === t && x.sector === s);
      if (!hit) { await this.clock.sleep(2 * D.REV_S); return { err: 'RNF' }; }
      // the write gate opens 11 byte times after the ID field's CRC: sync, data mark, data, CRC
      const img = D.sectorImage(data, dam), step = D.HALF * (1 + eps), c0 = hit.idEndPos + step + 11 * 16 * step;
      const ps = D.writePass(D.fmEncode(img.bytes, img.clocks), c0, eps, this.flip = -this.flip);
      this.disk.addWrite(t, ps);
      await this.clock.sleep((ps.c1 - start) * D.CELL_S / (1 + eps));
      return {};
    });
  }
  // write a whole track from the index hole round to the index hole
  formatTrack(t, sectorData = null, dam = 0xFB) {
    return this.run(async () => {
      await this.spin(); await this.seek(t);
      if (this.disk.writeProtect) return { err: 'WP' };
      const eps = this.eps(), img = D.trackImage(t, sectorData, dam), raw = D.fmEncode(img.bytes, img.clocks);
      const full = new Uint8Array(Math.ceil(N / (D.HALF * (1 + eps))) + 16).fill(1); full.set(raw.subarray(0, full.length));
      await this.clock.sleep((N - this.angle()) * D.CELL_S);
      this.disk.addWrite(t, D.writePass(full, 0, eps, this.flip = -this.flip, N));
      await this.clock.sleep(D.REV_S);
      return {};
    });
  }
  // which sectors of a track read cleanly (one turn)
  verifyTrack(t) {
    return this.run(async () => {
      await this.spin(); await this.seek(t);
      await this.turn(t); await this.clock.sleep(D.REV_S * 1.1);
      return Array.from(this.disk.tracks[t].status, v => v === 1);
    });
  }
  // read the whole surface without the motor or the clock (for the picture, and for saving an image of the disk)
  async survey(onTrack) {
    const disk = this.disk, out = new Uint8Array(D.TRACKS * D.SECTORS * D.SECSIZE), bad = [];
    for (let t = 0; t < D.TRACKS && this.disk === disk; t++) {
      const { secs } = await this.turn(t, true);
      for (let s = 0; s < D.SECTORS; s++) {
        const hit = secs.find(x => x.idOk && x.track === t && x.sector === s && x.dataOk) || secs.find(x => x.idOk && x.track === t && x.sector === s && x.data);
        if (hit) out.set(hit.data.subarray(0, D.SECSIZE), (t * D.SECTORS + s) * D.SECSIZE);
        if (!hit || !hit.dataOk) bad.push([t, s]);
      }
      if (onTrack) onTrack(t);
    }
    return { image: out, bad };
  }
}
export class DriveError extends Error { constructor(code) { super(code); this.code = code; } }
