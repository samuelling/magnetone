// Main-thread side of the engine: a pool of recording workers, the record/playback electronics, the transport.
import * as T from './tape-core.js';

const FIR = 8192, CHUNK = 16384;

export class Pool {
  constructor(n = Math.max(1, Math.min(12, (navigator.hardwareConcurrency || 4) - 1))) {
    this.n = n; this.workers = []; this.idle = []; this.queue = []; this.pending = new Map(); this.nextId = 1;
    for (let i = 0; i < n; i++) this.spawn();
  }
  spawn() {
    const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    w.onmessage = e => this.done(w, e.data);
    w.onerror = e => { console.error(e); };
    this.workers.push(w); this.idle.push(w);
  }
  run(msg, transfer = []) {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.queue.push({ msg: { ...msg, id }, transfer });
      this.pump();
    });
  }
  pump() {
    while (this.idle.length && this.queue.length) {
      const w = this.idle.pop(), job = this.queue.shift();
      w.postMessage(job.msg, job.transfer);
    }
  }
  done(w, d) {
    this.idle.push(w);
    const p = this.pending.get(d.id); this.pending.delete(d.id);
    if (p) d.type === 'error' ? p.reject(new Error(d.message)) : p.resolve(d);
    this.pump();
  }
  cancel() {   // drop queued jobs and restart the busy workers
    for (const job of this.queue) { const p = this.pending.get(job.msg.id); if (p) p.reject(new Error('cancelled')); this.pending.delete(job.msg.id); }
    this.queue = [];
    for (const [id, p] of this.pending) p.reject(new Error('cancelled'));
    this.pending.clear();
    for (const w of this.workers) w.terminate();
    this.workers = []; this.idle = [];
    for (let i = 0; i < this.n; i++) this.spawn();
  }
  measure(what, params, opts) { return this.run({ type: 'measure', what, params, opts }).then(d => d.result); }
}

// Record a (multi-channel) signal to tape and play it back. channels: Float32Array[] at 48 kHz.
export async function recordToTape(pool, channels, p, { onProgress, onVis } = {}) {
  const m = T.buildModel(p);   // only for sizes (zone, layers)
  const n = channels[0].length;
  const margin = Math.ceil((m.zone / p.V + 2 / p.fBias) * T.FS) + 4;
  const outs = channels.map(() => new Float32Array(n));
  const jobs = [];
  channels.forEach((x, ch) => {
    const a = T.headCurrent(x, p);
    for (let j0 = 0; j0 < n; j0 += CHUNK) {
      const count = Math.min(CHUNK, n - j0), s0 = Math.max(0, j0 - margin), s1 = Math.min(n, j0 + count + margin);
      jobs.push({ ch, j0, count, a: a.slice(s0, s1), aStart: s0 });
    }
  });
  let done = 0;
  const t0 = performance.now();
  await Promise.all(jobs.map(job => pool.run({
    type: 'chunk', params: p, a: job.a, aStart: job.aStart, nTotal: n, j0: job.j0, count: job.count, seed: p.seed + 7919 * job.ch,
  }, [job.a.buffer]).then(d => {
    const y = d.y, o = outs[job.ch], base = job.j0 - FIR / 2;
    for (let i = 0; i < job.count + FIR - 1; i++) { const k = base + i; if (k >= 0 && k < n) o[k] += y[i]; }
    done++;
    if (onVis) onVis(job.ch, job.j0 / n, job.count / n, d.vis, d.L);
    if (onProgress) onProgress(done / jobs.length, (performance.now() - t0) / 1000);
  })));
  // playback electronics and transport
  return outs.map((y, ch) => {
    let z = T.applyEmphasis(y, p.emph, true);
    const g = p.outGain || 1;
    for (let i = 0; i < z.length; i++) z[i] *= g;
    if (p.transport && p.wrms > 0) z = T.transport(z, p, p.seed);   // one capstan for all tracks
    return z;
  });
}

export function estimateSeconds(p, seconds, channels, workers) {
  const m = T.buildModel({ ...p, layers: 1, bins: 1 });
  const perCellOps = m.M * p.layers * p.bins * (p.biasPair === false ? 1 : 2);
  return seconds * T.FS * channels * perCellOps * 5e-9 * (p.depth === 'deep' ? 25 * (p.azBins || 2) : 1) / Math.max(1, workers);
}
