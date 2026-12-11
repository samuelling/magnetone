// The disk computer's drives. Both read and write the group code of gcr.js; they differ in the mechanism.
//
// 5¼-inch: a stepper the computer drives directly, with no sensor for track 0 and no index hole. To find its place the
// computer steps outward forty tracks whatever happens, the head knocking against its stop once it gets there. A track
// starts wherever the head happened to be when it was formatted.
// 3½-inch: two heads (one a side), a track-0 sensor, a motor that changes speed with the track (five zones), and a disk
// that is drawn in and thrown out by the drive.
import * as D from '../disk-core.js';
import * as G from './gcr.js';
import { Disk, DriveError } from '../machine/floppy.js';

const PS = [[0, 2], [4, 6], [8, 10], [12, 14], [1, 3], [5, 7], [9, 11], [13, 15]];   // the two sectors of each block of a 5¼-inch track
export const blocksOf = p => (p.kind === '525' ? 280 : 1600);
// where a 512-byte block lives: [{ i: track index, s: sector, o: offset in the block, n: bytes }]
export function locate(p, b) {
  if (p.kind === '525') { const i = b >> 3, [a, c] = PS[b & 7]; return [{ i, s: a, o: 0, n: 256 }, { i, s: c, o: 256, n: 256 }]; }
  let z = 0, rem = b; for (; z < 5; z++) { const per = 32 * (12 - z); if (rem < per) break; rem -= per; }
  const n = 12 - z, tr = z * 16 + Math.floor(rem / (2 * n)), side = Math.floor((rem % (2 * n)) / n);
  return [{ i: tr * 2 + side, s: rem % n, o: 0, n: 512 }];
}
// a disk laid down from blocks, each track as a formatter would have written it
export function diskFromBlocks(p, label, block) {
  const disk = new Disk({ label, p }), secs = new Map();
  for (let b = 0; b < blocksOf(p); b++) for (const q of locate(p, b)) secs.set(q.i * 16 + q.s, [b, q.o, q.n]);
  for (let i = 0; i < disk.count; i++) {
    const get = s => { const [b, o, n] = secs.get(i * 16 + s), d = block(b); return d ? d.subarray(o, o + n) : null; };
    const N = p.ncOf[i], bw = p.kind === '525' ? G.track525(i, get) : G.track35(i, p.secOf[i], get), c0 = Math.floor(((i * 7919 + disk.seed * 131) % 997) / 997 * N);
    const ps = D.writePass(G.fullTurn(bw, N, 0), c0, 0, i & 1 ? 1 : -1, c0 + N); ps.kind = 'w'; ps.id = disk.nextId++;
    disk.tracks[i].passes.push(ps);
  }
  return disk;
}

export class GDrive {
  constructor({ kind, pool, clock, hooks = {} }) {
    this.kind = kind; this.p = kind === '525' ? G.fmt525() : G.fmt35(); this.pool = pool; this.clock = clock; this.h = hooks;
    this.disk = null; this.motor = false; this.t0 = 0; this.side = 0; this.active = 0; this.lastUse = -1e9; this.flip = 1;
    this.track = kind === '525' ? 4 + Math.floor(Math.random() * 28) : 0; this.calibrated = kind !== '525';
    this.eps0 = (Math.random() - 0.5) * 0.005; this.rand = D.mulberry32((Math.random() * 1e9) | 0); this.chain = Promise.resolve();
  }
  get ready() { return !!this.disk; }
  get tracks() { return this.p.tracks; }
  idx(track = this.track, side = this.side) { return this.kind === '35' ? track * 2 + side : track; }
  rpm() { return G.rpmOf(this.p, this.idx()); }
  eps() { return this.eps0 + 0.0012 * Math.sin(this.clock.now() * 1.7); }
  angle(i = this.idx()) { const N = this.p.ncOf[i], x = (this.clock.now() - this.t0) / (N * this.p.cellS) * (1 + this.eps0); return (x - Math.floor(x)) * N; }
  insert(disk) { this.disk = disk; if (this.h.change) this.h.change('in'); }
  eject() { const d = this.disk; this.disk = null; if (this.motor) { this.motor = false; if (this.h.motor) this.h.motor(false); } if (d && this.h.change) this.h.change('out'); return d; }
  run(fn) {
    const go = async () => { this.active++; if (this.h.busy) this.h.busy(true); try { return await fn(); } finally { this.active--; this.lastUse = this.clock.now(); if (!this.active && this.h.busy) this.h.busy(false); } };
    const pr = this.chain.then(go, go); this.chain = pr.catch(() => {}); return pr;
  }
  idle() { if (this.motor && !this.active && this.clock.now() - this.lastUse > (this.kind === '525' ? 1 : 0.6)) { this.motor = false; if (this.h.motor) this.h.motor(false); } }
  async spin() {
    if (!this.disk) throw new DriveError('NR');
    if (!this.motor) { this.motor = true; this.t0 = this.clock.now() - Math.random(); if (this.h.motor) this.h.motor(true, this.rpm()); await this.clock.sleep(this.kind === '525' ? 0.3 : 0.4); }
  }
  async step(dir, ms) {
    const to = this.track + dir;
    if (to < 0 || to >= this.tracks) { if (this.h.step) this.h.step(this.track, true); } else { this.track = to; if (this.h.step) this.h.step(to, false); }
    await this.clock.sleep(ms / 1000);
  }
  // find track 0: the 5¼-inch drive cannot see it, so it steps out forty times and lets the stop do the rest
  async recalibrate() {
    if (this.kind === '525') { for (let k = 0; k < 40; k++) await this.step(-1, 20); this.calibrated = true; } else while (this.track > 0) await this.step(-1, 10);
    await this.clock.sleep(0.03);
  }
  async seek(track, side = 0) {
    if (!this.calibrated) await this.recalibrate();
    const z0 = this.p.ncOf[this.idx()]; let k = 0;
    if (this.kind !== '35') side = 0;
    if (this.track === track) { this.side = side; return; }   // switching heads takes no time
    while (this.track !== track) await this.step(track > this.track ? 1 : -1, this.kind === '525' ? (k++ < 2 ? 20 : 12) : 10);
    this.side = side;
    await this.clock.sleep(this.kind === '525' ? 0.025 : 0.03);
    if (this.p.ncOf[this.idx()] !== z0) { if (this.h.motor) this.h.motor(true, this.rpm()); await this.clock.sleep(0.15); }   // the motor settles at the zone's speed
  }
  // a little more than one turn of the track under the head, through the read chain
  async turn(i, fromStart = false) {
    const disk = this.disk, p = this.p, N = p.ncOf[i], n = p.secOf[i], start = fromStart ? 0 : this.angle(i), W = N + Math.round(N / n * 1.4), eps = this.eps();
    await disk.ensure(this.pool, i, start);
    if (this.disk !== disk) throw new DriveError('NR');
    const pulses = D.detectPulses(disk.window(i, start, W), Math.floor(start), disk.p, this.rand, disk.lifts(i, start, W));
    const { nib, pos } = G.readBytes(pulses, eps), all = (this.kind === '525' ? G.find525 : G.find35)(nib, pos);
    const tr = this.kind === '35' ? i >> 1 : i, sd = this.kind === '35' ? i & 1 : 0, secs = all.filter(x => x.idOk && x.track === tr && x.side === sd), st = disk.tracks[i].status;
    for (let s = 0; s < n; s++) { const f = secs.filter(x => x.sector === s); st[s] = f.some(x => x.dataOk) ? 1 : f.length ? 2 : 3; }
    // where the sectors lie on this track (for the picture): worked out from the first address field that could be read
    const trk = disk.tracks[i], ref = secs[0]; if (this.kind === '35' && !trk.slots) trk.slots = G.order35(n);
    if (ref) trk.sec0 = (((ref.idEnd - ((trk.slots ? trk.slots.indexOf(ref.sector) : ref.sector) + 0.085) * N / n) % N) + N) % N;
    disk.changed();
    return { secs, start, eps, N };
  }
  readSector(track, side, s) {
    return this.run(async () => {
      await this.spin(); await this.seek(track, side);
      const i = this.idx(), { secs, start, eps, N } = await this.turn(i), hit = secs.find(x => x.sector === s && x.dataOk) || secs.find(x => x.sector === s && x.data);
      if (!hit) { await this.clock.sleep(1.5 * N * this.p.cellS); return { err: 'RNF' }; }
      await this.clock.sleep((hit.end - start) * this.p.cellS / (1 + eps));
      return hit.dataOk ? { data: hit.data } : { err: 'CRC', data: hit.data };
    });
  }
  writeSector(track, side, s, data) {
    return this.run(async () => {
      await this.spin(); await this.seek(track, side);
      if (this.disk.writeProtect) return { err: 'WP' };
      const i = this.idx(), { secs, start, eps, N } = await this.turn(i), hit = secs.find(x => x.sector === s);
      if (!hit) { await this.clock.sleep(1.5 * N * this.p.cellS); return { err: 'RNF' }; }
      // the write current comes on a byte and a half after the address field and stays on for exactly the data field
      const bits = this.kind === '525' ? G.sector525(data) : G.sector35(s, data), ps = D.writePass(bits, hit.idEnd + 12 * G.BIT * (1 + eps), eps, this.flip = -this.flip);
      this.disk.addWrite(i, ps);
      await this.clock.sleep((ps.c1 - start) * this.p.cellS / (1 + eps));
      return {};
    });
  }
  formatTrack(track, side = 0, get = null) {
    return this.run(async () => {
      await this.spin(); await this.seek(track, side);
      if (this.disk.writeProtect) return { err: 'WP' };
      const i = this.idx(), N = this.p.ncOf[i], eps = this.eps(), c0 = this.angle(i);
      const bw = this.kind === '525' ? G.track525(i, get) : G.track35(i, this.p.secOf[i], get);
      this.disk.addWrite(i, D.writePass(G.fullTurn(bw, N, eps), c0, eps, this.flip = -this.flip, c0 + N));
      await this.clock.sleep(N * this.p.cellS);
      return {};
    });
  }
  verifyTrack(track, side = 0) {
    return this.run(async () => {
      await this.spin(); await this.seek(track, side);
      const i = this.idx(); await this.turn(i); await this.clock.sleep(this.p.ncOf[i] * this.p.cellS * 1.1);
      return Array.from(this.disk.tracks[i].status, v => v === 1);
    });
  }
  // read every track without the mechanism (for the picture, and for saving an image): blocks and the ones that failed
  async survey(onTrack) {
    const disk = this.disk, p = this.p, nb = blocksOf(p), image = new Uint8Array(nb * 512), got = new Map(), badSec = new Set();
    for (let i = 0; i < disk.count && this.disk === disk; i++) {
      const { secs } = await this.turn(i, true);
      for (let s = 0; s < p.secOf[i]; s++) { const hit = secs.find(x => x.sector === s && x.dataOk) || secs.find(x => x.sector === s && x.data); if (hit) got.set(i * 16 + s, hit.data); if (!hit || !hit.dataOk) badSec.add(i * 16 + s); }
      if (onTrack) onTrack(i, disk.count);
    }
    const bad = [];
    for (let b = 0; b < nb; b++) { let ok = true; for (const q of locate(p, b)) { const d = got.get(q.i * 16 + q.s); if (d) image.set(d.subarray(0, q.n), b * 512 + q.o); if (badSec.has(q.i * 16 + q.s)) ok = false; } if (!ok) bad.push(b); }
    return { image, bad, badSectors: badSec.size };
  }
}
