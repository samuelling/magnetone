// A real cassette recorder on the computer's audio input. What comes in is whatever the recorder's earphone socket gives:
// any level, either polarity, hum under it and hiss over it. The 1977 computer's cassette input did three things to that
// before its latch saw it, and this does the same: a band-pass (400 Hz to 6 kHz, two poles each side) to lose the hum and most of the hiss, a full-wave rectifier so polarity does not
// matter, and (here, in place of the volume knob) a slow follower of the pulse height so the trigger level is a fraction
// of whatever the tape is giving.
import { FS } from './cassette.js';

export class Conditioner {
  // win: how far back the pulse height is looked for. 5 ms always holds at least two clock pulses at 500 baud, so the
  // trigger level follows the tape down into a dropout and back up within a bit or two.
  constructor({ fs = FS, gate = 0.012, win = 0.003 } = {}) {
    this.h = Math.exp(-2 * Math.PI * 400 / fs); this.h2 = 0; this.prev2 = 0; this.gate = gate; this.W = Math.round(win * fs);
    // a gentle low-pass at 6 kHz: a pulse has little above that, hiss has plenty (two one-pole stages)
    this.al = Math.exp(-2 * Math.PI * 6000 / fs); this.l1 = 0; this.l2 = 0;
    this.hp = 0; this.prev = 0; this.t = 0; this.qv = []; this.qt = []; this.env = 0; this.peak = 0; this.clipped = false; this.last = null;
  }
  // x: a block straight from the input (−1…1). Returns the rectified signal scaled so pulses stand about 1 high;
  // silence (below the gate) comes out as 0 so hiss before the leader is not mistaken for pulses.
  run(x) {
    const y = new Float32Array(x.length), raw = new Float32Array(x.length), qv = this.qv, qt = this.qt; let pk = 0, clip = false;
    for (let i = 0; i < x.length; i++) {
      const v = x[i]; if (v > 0.985 || v < -0.985) clip = true;
      this.l1 = (1 - this.al) * v + this.al * this.l1; this.l2 = (1 - this.al) * this.l1 + this.al * this.l2;
      this.hp = this.h * (this.hp + this.l2 - this.prev); this.prev = this.l2;
      this.h2 = this.h * (this.h2 + this.hp - this.prev2); this.prev2 = this.hp; raw[i] = this.h2;
      const a = Math.abs(this.h2), t = this.t++; if (a > pk) pk = a;
      // the largest |x| in the last W samples (a running maximum kept as a falling queue)
      while (qv.length && qv[qv.length - 1] <= a) { qv.pop(); qt.pop(); }
      qv.push(a); qt.push(t); while (qt[0] <= t - this.W) { qv.shift(); qt.shift(); }
      const m = qv[0]; this.env += (m - this.env) * (m > this.env ? 0.5 : 0.02);
      y[i] = this.env > this.gate ? Math.min(2, a / this.env) : 0;
    }
    this.peak = pk; this.clipped = clip; this.last = raw;
    return y;
  }
}

// A data separator between the conditioner and the computer's port. The 1977 port had none: a clock pulse lost in a
// dropout made it take the next pulse for a clock, and every bit after that came in shifted. Here the clock is tracked
// like a flywheel (a pulse every bit cell, its period following the tape's speed), a missing clock is put back where it
// should have been, and a data pulse counts if it lands mid-cell and stands at least half as high as the clocks around it. What the
// computer's reader then sees is clean pulses at the tape's own timing, 10 ms late.
export class Separator {
  constructor({ fs = FS, baud = 500, lo = 0.3, delay = 0.01 } = {}) {
    this.P0 = fs / baud; this.lo = lo; this.D = Math.round(delay * fs); this.R = Math.round(2e-4 * fs); this.W = this.R; this.ring = new Float32Array(2 * this.R + 1); this.PW = Math.max(3, Math.round(1.25e-4 * fs));
    this.t = 0; this.pulses = []; this.state = 'hunt'; this.hist = []; this.out = []; this.locked = false; this.misses = 0; this.fills = 0;
  }
  // close the clock window at T: find the clock, then decide the bit between the previous clock and this one
  clock() {
    const P = this.P, T = this.T, w = 0.25 * P, ps = this.pulses;
    let best = null; for (const p of ps) if (Math.abs(p.t - T) < w && p.h > 0.35 * this.href && (!best || p.h > best.h)) best = p;
    let tc, hc;
    if (best) { const err = best.t - T; tc = best.t; hc = best.h; this.T = T + P + 0.35 * err; this.P += 0.04 * err; this.href += 0.2 * (hc - this.href); this.misses = 0; }
    else { tc = T; hc = this.href; this.T = T + P; this.misses++; this.fills++; }
    this.P = Math.min(1.15 * this.P0, Math.max(0.85 * this.P0, this.P));
    const prev = this.prevClock;
    if (prev) {
      const ref = 0.5 * (prev.h + hc); let dp = null;
      const mid = 0.5 * (prev.t + tc); for (const p of ps) if (Math.abs(p.t - mid) < 0.18 * P && (!dp || p.h > dp.h)) dp = p;
      this.out.push(prev.t); if (dp && dp.h > 0.5 * ref) this.out.push(dp.t);
    }
    this.prevClock = { t: tc, h: hc };
    this.pulses = ps.filter(p => p.t > tc + 0.22 * P);
    if (this.misses >= 8) { this.state = 'hunt'; this.hist = []; this.prevClock = null; this.pulses = []; }
  }
  pulse(p) {
    if (this.state === 'lock') { this.pulses.push(p); return; }
    // hunting: a train of strong pulses about one bit cell apart (the leader), however much noise lies between them
    if (p.h < 0.55) return;
    const h = this.hist, span = 9.5 * 1.15 * this.P0; h.push(p); while (h.length && h[0].t < p.t - span) h.shift();
    for (const q of h) {
      const m = p.t - q.t; if (m < 0.85 * this.P0 || m > 1.15 * this.P0) continue;
      let hits = 0, sum = 0, hs = p.h;
      for (let k = 1; k <= 8; k++) { const at = p.t - k * m; const r = h.find(x => Math.abs(x.t - at) < 0.08 * m); if (r) { hits++; sum += r.h; hs += r.h; } }
      if (hits < 7) continue;
      this.state = 'lock'; this.P = m; this.href = hs / (hits + 1); this.prevClock = { t: p.t, h: p.h }; this.T = p.t + m; this.misses = 0; this.pulses = []; this.hist = [];
      return;
    }
  }
  run(y) {
    const out = new Float32Array(y.length);
    for (let i = 0; i < y.length; i++) {
      const t = this.t++, v = y[i];
      // a pulse is a point above the low threshold that is the highest within 0.2 ms either side (so the two lobes of one
      // pulse count once, and a pulse 1 ms later still counts on its own); it is seen R samples late
      const R = this.R, L = 2 * R + 1, ring = this.ring; ring[t % L] = v;
      if (t >= 2 * R) {
        const c = t - R, vc = ring[c % L];
        if (vc > this.lo) { let top = true; for (let k = c - R; k <= t; k++) { const u = ring[k % L]; if (u > vc || (u === vc && k < c)) { top = false; break; } } if (top) this.pulse({ t: c, h: vc }); }
      }
      if (this.state === 'lock' && t > this.T + 0.3 * this.P + this.W + 2) this.clock();
      // write the clean pulses, D samples late
      const tt = t - this.D;
      for (const q of this.out) if (tt >= q && tt < q + this.PW) { out[i] = 1; break; }
      if (this.out.length && this.out[0] + this.PW < tt) this.out = this.out.filter(q => q + this.PW >= tt);
    }
    this.locked = this.state === 'lock';
    return out;
  }
}

// the browser side: the chosen input, with every bit of "voice" processing switched off, as blocks of samples at FS
export class LineIn {
  async start(ctx, deviceId, onBlock) {
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 };
    if (deviceId) audio.deviceId = { exact: deviceId };
    this.stream = typeof window !== 'undefined' && window.__lineStream ? await window.__lineStream(ctx) : await navigator.mediaDevices.getUserMedia({ audio });   // the hook is for tests
    this.src = ctx.createMediaStreamSource(this.stream);
    if (!LineIn.loaded) {
      const code = 'class LineCap extends AudioWorkletProcessor { constructor() { super(); this.b = new Float32Array(2048); this.n = 0; } process(i) { const ch = i[0] && i[0][0]; if (ch) { for (let k = 0; k < ch.length; k++) { this.b[this.n++] = ch[k]; if (this.n === 2048) { this.port.postMessage(this.b.slice()); this.n = 0; } } } return true; } } registerProcessor("linecap", LineCap);';
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); LineIn.loaded = true;
    }
    this.node = new AudioWorkletNode(ctx, 'linecap', { numberOfOutputs: 0 });
    this.node.port.onmessage = e => onBlock(e.data);
    this.src.connect(this.node);
    this.label = (this.stream.getAudioTracks()[0] || {}).label || 'the default input';
  }
  stop() {
    if (!this.stream) return;
    this.stream.getTracks().forEach(t => t.stop());
    try { this.src.disconnect(); this.node.port.onmessage = null; this.node.disconnect(); } catch (e) { /* already gone */ }
    this.stream = null;
  }
}
