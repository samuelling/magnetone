// The 1977 home computer's own tape format, and its cassette port.
//
// "Pulse" recording: every bit cell starts with a clock pulse; a 1 has a second pulse halfway through the cell, a 0 does not.
// 500 bits a second (250 on the first, smaller ROM). A pulse is the port driven high, then low, then back to the middle.
// A file is a leader of 256 zero bytes, the sync byte A5, then the data. A BASIC program follows the sync byte with D3 D3 D3,
// a one-letter name, then the program exactly as it sits in memory (tokenised lines with their links), ending 00 00 00.
//
// The port reads back through a comparator that sets a latch when the tape signal goes above a threshold, and any write to
// the port clears the latch. The ROM's reader waits for the latch (a clock pulse), waits about half a cell, clears it, waits
// until a little past where a data pulse should be, and reads it. So a missed pulse (volume too low) or an extra one from
// ringing, hum or noise (volume too high) loses sync for the rest of the file — as it did.

export const FS = 48000;
export const CPU_HZ = 1774080;
export const PROG_START = 0x42E9;          // where a BASIC program sits in memory (16K machine, no disk)
const PULSE_S = 128e-6;                    // each half of a pulse

// ------------------------------------------------------------------ bytes ⇄ pulses
export function cellSeconds(baud = 500) { return 1 / baud; }

// the port levels over time (+1, -1, 0) for a byte stream, MSB first
export function encodeBytes(bytes, { baud = 500, lead = 0.25, tail = 0.4 } = {}) {
  const cell = 1 / baud, half = cell / 2;
  const n = Math.ceil((lead + bytes.length * 8 * cell + tail) * FS), y = new Float32Array(n);
  const pulse = t0 => {
    const a = Math.round(t0 * FS), b = Math.round((t0 + PULSE_S) * FS), c = Math.round((t0 + 2 * PULSE_S) * FS);
    for (let i = a; i < b && i < n; i++) y[i] = 1;
    for (let i = b; i < c && i < n; i++) y[i] = -1;
  };
  let t = lead;
  for (const v of bytes) for (let k = 7; k >= 0; k--) { pulse(t); if ((v >> k) & 1) pulse(t + half); t += cell; }
  return outputStage(y);
}
// the port's resistor ladder and the cable into the recorder: edges softened, no DC
export function outputStage(y) {
  const z = new Float32Array(y.length), a = Math.exp(-2 * Math.PI * 12000 / FS), h = Math.exp(-2 * Math.PI * 30 / FS);
  let lp = 0, hp = 0, prev = 0;
  for (let i = 0; i < y.length; i++) { lp = (1 - a) * y[i] + a * lp; hp = h * (hp + lp - prev); prev = lp; z[i] = hp; }
  return z;
}

// a BASIC program's bytes in memory (from PROG_START), as a cassette file
export function basicFile(name, mem) {
  const out = new Uint8Array(256 + 1 + 4 + mem.length);
  out[256] = 0xA5; out.set([0xD3, 0xD3, 0xD3, (name || 'A').charCodeAt(0) & 0x7f], 257); out.set(mem, 261);
  return out;
}

// ------------------------------------------------------------------ the port, reading
// latch: set when the signal passes the comparator threshold on its way up; cleared by the program.
export class Comparator {
  constructor(thr = 0.35) { this.thr = thr; this.latch = 0; this.prev = 0; }
  feed(x) { if (x > this.thr && this.prev <= this.thr) this.latch = 1; this.prev = x; }
}

// The ROM's reader, timed in seconds: after a clock pulse sets the latch, wait W1 and clear, read the latch at W2.
// (Loop counts in the ROM come to roughly 0.47 ms and 1.34 ms after the clock pulse at 500 baud.)
export class PulseReader {
  constructor({ baud = 500, thr = 0.35 } = {}) {
    const s = 500 / baud;
    this.w1 = 0.47e-3 * s; this.w2 = 1.34e-3 * s;
    this.cmp = new Comparator(thr);
    this.state = 'clock'; this.t = 0; this.tClock = 0; this.sync = false; this.shift = 0; this.nbits = 0;
    this.bytes = []; this.onByte = null; this.dt = 1 / FS;
  }
  // x: the signal at the port (after the recorder's volume control), one sample at FS
  feed(x) {
    const c = this.cmp; c.feed(x); this.t += this.dt;
    if (this.state === 'clock') {
      if (c.latch) { this.state = 'w1'; this.tClock = this.t; }
    } else if (this.state === 'w1') {
      if (this.t - this.tClock >= this.w1) { c.latch = 0; this.state = 'w2'; }
    } else if (this.t - this.tClock >= this.w2) {
      const bit = c.latch; c.latch = 0; this.state = 'clock';
      this.shift = ((this.shift << 1) | bit) & 0xff;
      if (!this.sync) { if (this.shift === 0xA5) { this.sync = true; this.nbits = 0; if (this.onSync) this.onSync(); } }
      else if (++this.nbits === 8) { this.nbits = 0; this.bytes.push(this.shift); if (this.onByte) this.onByte(this.shift); }
    }
  }
}

// the recorder's earphone output: hum and the little amplifier, then the volume control (0–10, the knob's numbers)
export class Recorder {
  constructor({ hum = 0.004, clip = 1.6 } = {}) { this.hum = hum; this.clip = clip; this.ph = 0; this.hp = 0; this.lp = 0; this.prev = 0; }
  gain(vol) { return 0.16 * 10 ** (vol / 5); }   // about 4 dB a step: 0 is near silence, 10 is loud
  out(x, vol) {
    this.ph += 2 * Math.PI * 60 / FS; if (this.ph > 2 * Math.PI) this.ph -= 2 * Math.PI;
    let v = x + this.hum * (Math.sin(this.ph) + 0.5 * Math.sin(2 * this.ph + 0.7));
    // a small speaker amplifier's bandwidth: about 150 Hz to 7 kHz
    const a = Math.exp(-2 * Math.PI * 7000 / FS), h = Math.exp(-2 * Math.PI * 150 / FS);
    this.lp = (1 - a) * v + a * this.lp; this.hp = h * (this.hp + this.lp - this.prev); this.prev = this.lp;
    v = this.hp * this.gain(vol);
    return this.clip * Math.tanh(v / this.clip);
  }
}

// read a whole recording (Float32Array at FS) — for tests and for the "load into the lab" decoder
export function readAll(y, { vol = 5, baud = 500, thr = 0.35, hum = 0.004 } = {}) {
  const rec = new Recorder({ hum }), r = new PulseReader({ baud, thr });
  for (let i = 0; i < y.length; i++) r.feed(rec.out(y[i], vol));
  return { sync: r.sync, bytes: r.bytes };
}

// .cas files: the bytes as they come off tape (leader, A5, data)
export function casToBytes(buf) {
  const b = new Uint8Array(buf); let i = 0;
  while (i < b.length && b[i] === 0) i++;
  if (b[i] !== 0xA5) throw new Error('Not a 500-baud cassette image (no A5 sync byte after the leader).');
  const out = new Uint8Array(256 + b.length - i); out.set(b.subarray(i), 256); return out;
}
