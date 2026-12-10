// Analog studio furniture: a moving-coil VU meter and a pair of spinning reels.

function fit(cv) {
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { g, W, H };
}

// VU meter: the needle deflects in proportion to voltage, so the dB marks crowd together at the bottom of the scale.
// 0 VU sits at 1/1.413 of full travel (+3 VU at the end stop), as on the real meters.
const MARKS = [-20, -10, -7, -5, -3, -2, -1, 0, 1, 2, 3];
const pos = db => Math.min(1.08, 10 ** (db / 20) / 10 ** (3 / 20));
export class VU {
  constructor(canvas, { label = 'VU', sub = '' } = {}) {
    this.cv = canvas; this.label = label; this.sub = sub; this.target = -60; this.p = 0; this.v = 0; this.last = 0; this.peak = 0;
    this.loop = this.loop.bind(this); this.awake = false;
    this.wake(); addEventListener('resize', () => this.wake());
  }
  wake() { if (!this.awake) { this.awake = true; this.last = 0; requestAnimationFrame(this.loop); } }
  set(db) { this.target = db; this.wake(); }
  loop(t) {
    const dt = Math.min(0.05, (t - (this.last || t)) / 1000); this.last = t;
    // second-order needle: about 300 ms to settle, with a little overshoot, like the real movement
    const goal = Math.max(0, pos(this.target)), w = 2 * Math.PI * 2.1, z = 0.78;
    this.v += (w * w * (goal - this.p) - 2 * z * w * this.v) * dt;
    this.p += this.v * dt;
    if (this.p < -0.02) { this.p = -0.02; this.v = 0; }
    if (this.p > 1.1) { this.p = 1.1; this.v = 0; }
    this.peak = this.target > 0.5 ? 1 : Math.max(0, this.peak - dt * 1.5);
    this.draw();
    // sleep once the needle has come to rest (no redraws while the workers are busy)
    if (Math.abs(this.v) < 1e-3 && Math.abs(goal - this.p) < 1e-3 && this.peak === 0) { this.awake = false; return; }
    requestAnimationFrame(this.loop);
  }
  draw() {
    const { g, W, H } = fit(this.cv);
    if (!W) return;
    // face
    const grd = g.createLinearGradient(0, 0, 0, H);
    grd.addColorStop(0, '#fbf1cf'); grd.addColorStop(1, '#ead7a4');
    g.fillStyle = grd; g.fillRect(0, 0, W, H);
    const cx = W / 2, cy = H * 1.18, R = Math.min(W * 0.5, H * 1.02), a0 = -0.8, a1 = 0.8;
    const ang = p => a0 + (a1 - a0) * p;
    g.lineCap = 'round';
    // red arc above 0
    g.strokeStyle = '#c8281e'; g.lineWidth = 5;
    g.beginPath(); g.arc(cx, cy, R * 0.86, -Math.PI / 2 + ang(pos(0)), -Math.PI / 2 + ang(1)); g.stroke();
    g.strokeStyle = '#222'; g.lineWidth = 1.2;
    g.beginPath(); g.arc(cx, cy, R * 0.86 - 3, -Math.PI / 2 + ang(0.03), -Math.PI / 2 + ang(pos(0))); g.stroke();
    g.font = `600 ${Math.max(9, H * 0.085)}px Futura, "Century Gothic", "Avenir Next", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const m of MARKS) {
      const a = -Math.PI / 2 + ang(pos(m)), big = [-20, -10, -5, -3, 0, 3].includes(m);
      const r0 = R * 0.86 - (big ? 12 : 8), r1 = R * 0.86 - 2;
      g.strokeStyle = m > 0 ? '#c8281e' : '#222'; g.lineWidth = big ? 1.8 : 1.1;
      g.beginPath(); g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); g.lineTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)); g.stroke();
      if (big || m === -7) {
        g.fillStyle = m > 0 ? '#c8281e' : '#222';
        const rt = R * 0.86 + 11; g.fillText(m > 0 ? '+' + m : String(m), cx + rt * Math.cos(a), cy + rt * Math.sin(a));
      }
    }
    g.fillStyle = '#222'; g.font = `700 ${Math.max(12, H * 0.16)}px Futura, "Century Gothic", sans-serif`;
    g.fillText(this.label, cx, cy - R * 0.5);
    if (this.sub) { g.font = `500 ${Math.max(8, H * 0.065)}px Futura, "Century Gothic", sans-serif`; g.fillStyle = '#5a4a30'; g.fillText(this.sub, cx, cy - R * 0.36); }
    // needle
    const a = -Math.PI / 2 + ang(this.p);
    g.strokeStyle = '#111'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + R * 0.95 * Math.cos(a), cy + R * 0.95 * Math.sin(a)); g.stroke();
    // pivot cover and the peak lamp
    g.fillStyle = '#1b1b1b'; g.beginPath(); g.ellipse(cx, H, Math.min(W * 0.12, 50), H * 0.1, 0, Math.PI, 0); g.fill();
    g.fillStyle = this.peak > 0.05 ? `rgba(255,60,40,${0.35 + 0.65 * this.peak})` : '#5a1a14';
    g.beginPath(); g.arc(W - 14, 14, 5, 0, 7); g.fill();
    // glass glare
    const gl = g.createLinearGradient(0, 0, W, H); gl.addColorStop(0, 'rgba(255,255,255,.28)'); gl.addColorStop(0.45, 'rgba(255,255,255,0)');
    g.fillStyle = gl; g.fillRect(0, 0, W, H);
  }
}

// Reels: supply on the left, take-up on the right, tape across the heads. pack = 0…1 of the programme wound on.
export class Reels {
  constructor(canvas) {
    this.cv = canvas; this._pack = 0; this.angL = 0; this.angR = 0; this._run = false; this.last = 0; this.loop = this.loop.bind(this); this.awake = false;
    this.wake(); addEventListener('resize', () => this.wake());
  }
  get running() { return this._run; }
  set running(v) { this._run = v; this.wake(); }
  get pack() { return this._pack; }
  set pack(v) { this._pack = v; this.wake(); }
  wake() { if (!this.awake) { this.awake = true; this.last = 0; requestAnimationFrame(this.loop); } }
  loop(t) {
    const dt = Math.min(0.05, (t - (this.last || t)) / 1000); this.last = t;
    if (this.running) {
      const { rL, rR } = this.radii(), v = 1.0;   // constant tape speed: the smaller pack spins faster
      this.angL += v * dt / rL * 40; this.angR += v * dt / rR * 40;
    }
    if (!this._run || t - (this.drawn || 0) > 33) { this.draw(); this.drawn = t; }   // 30 frames a second is plenty for reels
    if (!this._run) { this.awake = false; return; }
    requestAnimationFrame(this.loop);
  }
  radii() { const hub = 0.36, full = 0.95, f = Math.max(0, Math.min(1, this.pack)); return { rL: Math.sqrt(hub * hub + (full * full - hub * hub) * (1 - f)), rR: Math.sqrt(hub * hub + (full * full - hub * hub) * f), hub }; }
  draw() {
    const { g, W, H } = fit(this.cv);
    if (!W) return;
    g.clearRect(0, 0, W, H);
    const R = Math.min(H * 0.46, W * 0.2), y = H * 0.5, xL = W * 0.22, xR = W * 0.78, { rL, rR, hub } = this.radii();
    // tape path: from the pack edges down around the guides, across the head block
    const hy = H * 0.86, gL = W * 0.36, gR = W * 0.64;
    g.strokeStyle = '#4a2c1a'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(xL - rL * R, y); g.lineTo(xL - rL * R * 0.2, hy); g.lineTo(gR + (xR - gR) * 0.85, hy); g.lineTo(xR + rR * R, y); g.stroke();
    // head block
    g.fillStyle = '#2a2a2a'; g.fillRect(W * 0.43, hy - 16, W * 0.14, 14);
    const heads = ['ERASE', 'REC', 'PLAY']; g.font = '600 8px Futura, "Century Gothic", sans-serif'; g.textAlign = 'center';
    heads.forEach((h, i) => { const x = W * (0.455 + i * 0.045); g.fillStyle = '#b9b9b4'; g.fillRect(x - 7, hy - 12, 14, 9); g.fillStyle = this.running && h !== 'ERASE' ? '#ff9c3a' : '#5c5c58'; g.fillText(h, x, hy - 20); });
    for (const [x, r, ang] of [[xL, rL, this.angL], [xR, rR, this.angR]]) {
      // oxide pack
      g.fillStyle = '#3b2416'; g.beginPath(); g.arc(x, y, r * R, 0, 7); g.fill();
      g.strokeStyle = 'rgba(255,220,180,.06)'; for (let k = hub; k < r; k += 0.05) { g.beginPath(); g.arc(x, y, k * R, 0, 7); g.stroke(); }
      // metal flange with three windows
      g.save(); g.translate(x, y); g.rotate(ang);
      const fl = g.createRadialGradient(0, 0, R * 0.2, 0, 0, R);
      fl.addColorStop(0, 'rgba(210,210,205,.92)'); fl.addColorStop(1, 'rgba(150,150,145,.92)');
      g.fillStyle = fl; g.beginPath(); g.arc(0, 0, R, 0, 7);
      for (let i = 0; i < 3; i++) { const a = i * 2 * Math.PI / 3; g.moveTo(Math.cos(a) * R * 0.88, Math.sin(a) * R * 0.88); g.arc(0, 0, R * 0.88, a, a + 1.25); g.arc(0, 0, R * 0.42, a + 1.25, a, true); g.closePath(); }
      g.fill('evenodd');
      g.fillStyle = '#d8d8d2'; g.beginPath(); g.arc(0, 0, R * 0.2, 0, 7); g.fill();
      g.fillStyle = '#333'; for (let i = 0; i < 3; i++) { const a = i * 2 * Math.PI / 3 + 0.6; g.fillRect(Math.cos(a) * R * 0.1 - 2, Math.sin(a) * R * 0.1 - 2, 4, 4); }
      g.restore();
    }
  }
}
