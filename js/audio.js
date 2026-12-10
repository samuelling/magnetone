// Sound in and out: decoding, the microphone (on only while recording), demo sounds, WAV export, A/B playback.
import { FS } from './tape-core.js';

let ctx = null;
export function audioCtx() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: FS, latencyHint: 'playback' });
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// decode any file the browser can, resampled to 48 kHz, as Float32Array channels (at most 2)
export async function decodeFile(file) {
  const buf = await audioCtx().decodeAudioData(await file.arrayBuffer());
  return resample(buf);
}
async function resample(buf) {
  const chans = Math.min(2, buf.numberOfChannels);
  if (buf.sampleRate === FS) return Array.from({ length: chans }, (_, c) => Float32Array.from(buf.getChannelData(c)));
  const off = new OfflineAudioContext(chans, Math.ceil(buf.duration * FS), FS);
  const src = off.createBufferSource(); src.buffer = buf; src.connect(off.destination); src.start();
  const r = await off.startRendering();
  return Array.from({ length: chans }, (_, c) => Float32Array.from(r.getChannelData(c)));
}

// Microphone: opened when recording starts, every track stopped when it ends (or the page is hidden).
export class MicRecorder {
  async start(onLevel) {
    const c = audioCtx();
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    this.src = c.createMediaStreamSource(this.stream);
    const code = `class Cap extends AudioWorkletProcessor { process(i) { const ch = i[0]; if (ch && ch.length) this.port.postMessage(ch.map(a => a.slice())); return true; } } registerProcessor('cap', Cap);`;
    if (!MicRecorder.loaded) { await c.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))); MicRecorder.loaded = true; }
    this.node = new AudioWorkletNode(c, 'cap');
    this.chunks = [[], []]; this.length = 0;
    this.node.port.onmessage = e => {
      const chs = e.data; this.chunks[0].push(chs[0]); this.chunks[1].push(chs[1] || chs[0]); this.length += chs[0].length;
      if (onLevel) { let pk = 0; for (const v of chs[0]) pk = Math.max(pk, Math.abs(v)); onLevel(pk, this.length / c.sampleRate); }
    };
    this.src.connect(this.node);
    this.hide = () => { if (document.hidden) this.stop(); };
    document.addEventListener('visibilitychange', this.hide);
    this.rate = c.sampleRate;
  }
  stop() {
    if (!this.stream) return null;
    this.stream.getTracks().forEach(t => t.stop());
    this.src.disconnect(); this.node.disconnect(); this.node.port.onmessage = null;
    document.removeEventListener('visibilitychange', this.hide);
    this.stream = null;
    const join = list => { const out = new Float32Array(this.length); let o = 0; for (const a of list) { out.set(a, o); o += a.length; } return out; };
    return [join(this.chunks[0]), join(this.chunks[1])];
  }
  get active() { return !!this.stream; }
}

// ---------------------------------------------------------------- demo sounds (synthesised here, nothing downloaded)
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
export function demoSound(kind) {
  const L = new Float32Array(FS * (kind === 'band' ? 12 : 8)), R = new Float32Array(L.length), n = L.length;
  const r = rng(5);
  if (kind === 'tone') { for (let i = 0; i < n; i++) L[i] = R[i] = 0.158 * Math.sin(2 * Math.PI * 1000 * i / FS); return [L, R]; }
  if (kind === 'silence') return [L, R];
  if (kind === 'sweep') {
    let ph = 0;
    for (let i = 0; i < n; i++) { const t = i / n, f = 20 * 1000 ** t; ph += 2 * Math.PI * f / FS; L[i] = R[i] = 0.1 * Math.sin(ph) * Math.min(1, i / 2000, (n - i) / 2000); }
    return [L, R];
  }
  if (kind === 'keys') {   // electric-piano chords (two-operator FM), with a bell top line
    const chords = [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [52, 55, 59, 64]];
    const hz = m => 440 * 2 ** ((m - 69) / 12);
    const note = (t0, m, dur, vel, pan) => {
      const f = hz(m), s = Math.floor(t0 * FS), e = Math.min(n, s + Math.floor(dur * FS));
      for (let i = s; i < e; i++) {
        const t = (i - s) / FS, env = Math.exp(-t * 2.2) * Math.min(1, t * 400), ienv = Math.exp(-t * 6);
        const v = vel * env * Math.sin(2 * Math.PI * f * t + 1.6 * ienv * Math.sin(2 * Math.PI * f * t));
        L[i] += v * (1 - pan); R[i] += v * pan;
      }
    };
    chords.forEach((c, k) => c.forEach((m, j) => note(k * 2, m, 2.2, 0.07, 0.3 + 0.13 * j)));
    [76, 74, 72, 71, 72, 74, 79, 76].forEach((m, k) => note(k, m + 12, 0.9, 0.05, 0.6));
    return [L, R];
  }
  // 'band': drums, bass and chords at 96 bpm, 4 bars ×… (12 s)
  const beat = 60 / 96, hz = m => 440 * 2 ** ((m - 69) / 12);
  const add = (i, v, pan = 0.5) => { if (i >= 0 && i < n) { L[i] += v * (1 - pan) * 2 * 0.5; R[i] += v * pan * 2 * 0.5; } };
  const kick = t0 => { const s = Math.floor(t0 * FS); let ph = 0; for (let i = 0; i < 0.35 * FS; i++) { const t = i / FS, f = 45 + 110 * Math.exp(-t * 30); ph += 2 * Math.PI * f / FS; add(s + i, 0.6 * Math.exp(-t * 9) * Math.sin(ph)); } };
  const snare = t0 => { const s = Math.floor(t0 * FS); let lp = 0; for (let i = 0; i < 0.25 * FS; i++) { const t = i / FS, nz = r() * 2 - 1; lp = 0.6 * lp + 0.4 * nz; add(s + i, 0.28 * Math.exp(-t * 18) * (nz - lp) + 0.18 * Math.exp(-t * 25) * Math.sin(2 * Math.PI * 190 * t), 0.45); } };
  const hat = (t0, open) => { const s = Math.floor(t0 * FS); let x1 = 0; for (let i = 0; i < (open ? 0.3 : 0.06) * FS; i++) { const t = i / FS, nz = r() * 2 - 1, hp = nz - x1; x1 = nz; add(s + i, 0.09 * Math.exp(-t * (open ? 10 : 70)) * hp, 0.65); } };
  const bassLine = [33, 33, 36, 31, 29, 29, 31, 28];
  const bass = (t0, m, dur) => { const s = Math.floor(t0 * FS), f = hz(m); let ph = 0, lp = 0; for (let i = 0; i < dur * FS; i++) { const t = i / FS; ph = (ph + f / FS) % 1; const saw = 2 * ph - 1; const cut = 0.04 + 0.25 * Math.exp(-t * 8); lp += cut * (saw - lp); add(s + i, 0.32 * lp * Math.min(1, t * 300) * Math.min(1, (dur - t) * 60), 0.5); } };
  const pad = (t0, ms, dur) => { const s = Math.floor(t0 * FS); for (const m of ms) { const f = hz(m); for (let i = 0; i < dur * FS; i++) { const t = i / FS, env = Math.min(1, t * 8) * Math.min(1, (dur - t) * 4); const v = 0.03 * env * (Math.sin(2 * Math.PI * f * t) + 0.5 * Math.sin(2 * Math.PI * 2 * f * t + 0.3) + 0.25 * Math.sin(2 * Math.PI * 3.01 * f * t)); add(s + i, v, 0.25 + 0.5 * ((m % 5) / 5)); } } };
  const chords = [[57, 60, 64], [55, 59, 62], [53, 57, 60], [52, 55, 59]];
  const bars = Math.floor(n / FS / (4 * beat));
  for (let b = 0; b < bars; b++) {
    const t = b * 4 * beat;
    for (let k = 0; k < 4; k++) { if (k % 2 === 0) kick(t + k * beat); else snare(t + k * beat); }
    kick(t + 2.5 * beat);
    for (let k = 0; k < 8; k++) hat(t + k * beat / 2, k === 7);
    bass(t, bassLine[(2 * b) % 8], 2 * beat * 0.95); bass(t + 2 * beat, bassLine[(2 * b + 1) % 8], 2 * beat * 0.95);
    pad(t, chords[b % 4], 4 * beat);
  }
  return [L, R];
}

// ---------------------------------------------------------------- WAV (24-bit PCM)
export function wavBlob(chs, rate = FS) {
  const n = chs[0].length, C = chs.length, bytes = 3, data = n * C * bytes, buf = new ArrayBuffer(44 + data), v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + data, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, C, true); v.setUint32(24, rate, true); v.setUint32(28, rate * C * bytes, true); v.setUint16(32, C * bytes, true); v.setUint16(34, 24, true);
  str(36, 'data'); v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) {
    let s = Math.round(Math.max(-1, Math.min(1, chs[c][i])) * 8388607);
    v.setUint8(o, s & 255); v.setUint8(o + 1, (s >> 8) & 255); v.setUint8(o + 2, (s >> 16) & 255); o += 3;
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ---------------------------------------------------------------- A/B player: both versions run together, one is heard
export class ABPlayer {
  constructor() { this.which = 'tape'; this.playing = false; this.onend = null; }
  set(original, tape) {
    this.stop();
    const c = audioCtx();
    const mk = chs => { const b = c.createBuffer(chs.length, chs[0].length, FS); chs.forEach((d, i) => b.copyToChannel(d, i)); return b; };
    this.bufA = mk(original); this.bufB = mk(tape);
  }
  play(from = 0) {
    if (!this.bufA) return;
    this.stop();
    const c = audioCtx();
    this.gA = c.createGain(); this.gB = c.createGain();
    this.gA.gain.value = this.which === 'original' ? 1 : 0; this.gB.gain.value = this.which === 'tape' ? 1 : 0;
    this.sA = c.createBufferSource(); this.sB = c.createBufferSource();
    this.sA.buffer = this.bufA; this.sB.buffer = this.bufB;
    // both versions meet on one bus, which the VU meters read
    this.bus = c.createGain(); this.bus.connect(c.destination);
    const sp = c.createChannelSplitter(2); this.bus.connect(sp);
    this.an = [c.createAnalyser(), c.createAnalyser()]; this.an.forEach((an, i) => { an.fftSize = 2048; sp.connect(an, i); });
    this.sA.connect(this.gA).connect(this.bus); this.sB.connect(this.gB).connect(this.bus);
    const t = c.currentTime + 0.05;
    this.sA.start(t, from); this.sB.start(t, from);
    this.t0 = t - from; this.playing = true;
    this.sB.onended = () => { if (this.playing) { this.playing = false; if (this.onend) this.onend(); } };
  }
  stop() { if (this.playing) { this.playing = false; try { this.sA.stop(); this.sB.stop(); } catch (e) { } } }
  toggle(which) {
    this.which = which;
    if (!this.playing) return;
    const c = audioCtx(), t = c.currentTime;
    this.gA.gain.setTargetAtTime(which === 'original' ? 1 : 0, t, 0.008);
    this.gB.gain.setTargetAtTime(which === 'tape' ? 1 : 0, t, 0.008);
  }
  // rms per channel over the last ~40 ms
  levels() {
    if (!this.playing || !this.an) return [0, 0];
    return this.an.map(an => { const d = new Float32Array(an.fftSize); an.getFloatTimeDomainData(d); let s = 0; for (const v of d) s += v * v; return Math.sqrt(s / d.length); });
  }
  get position() { return this.playing ? audioCtx().currentTime - this.t0 : 0; }
  get duration() { return this.bufA ? this.bufA.duration : 0; }
}
