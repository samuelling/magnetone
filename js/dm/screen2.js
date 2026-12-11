// The disk computer's screen: 40 × 24 characters in 7 × 8 dot cells (normal, inverse or flashing), or graphics: low
// resolution, 40 × 48 blocks in sixteen colours, and high resolution, 280 × 192 dots in six. Either graphics mode can
// keep four lines of text along the bottom. The high-resolution colours are kept per dot here; the real machine's
// colours depended on which column a dot fell in, which is not modelled.
import { GLYPHS } from '../machine/screen.js';

const EXTRA = { '[': '1f,18,18,18,18,18,1f', '\\': '0,10,8,4,2,1,0', ']': '1f,3,3,3,3,3,1f', '^': '4,a,11', '_': '0,0,0,0,0,0,1f', '`': '8,4,2', '{': '6,8,8,10,8,8,6', '|': '4,4,4,4,4,4,4', '}': 'c,2,2,1,2,2,c', '~': '0,0,8,15,2' };
const FONT = new Uint8Array(96 * 8);
for (let c = 0x20; c < 0x80; c++) {
  const ch = String.fromCharCode(c >= 0x61 && c <= 0x7A ? c - 32 : c), src = EXTRA[ch] !== undefined ? EXTRA[ch] : (GLYPHS[ch] || '');
  src.split(',').filter(s => s !== '').map(h => parseInt(h, 16)).forEach((r, k) => { FONT[(c - 0x20) * 8 + k] = r; });
}
export const LORES = [[0, 0, 0], [221, 0, 51], [0, 0, 153], [221, 34, 221], [0, 119, 34], [85, 85, 85], [34, 34, 255], [102, 170, 255], [136, 85, 0], [255, 102, 0], [170, 170, 170], [255, 153, 136], [17, 221, 0], [255, 255, 0], [68, 255, 153], [255, 255, 255]];
export const HIRES = [[0, 0, 0], [17, 221, 0], [221, 34, 221], [255, 255, 255], [0, 0, 0], [255, 102, 0], [34, 34, 255], [255, 255, 255]];
export const W = 280, H = 192;

export class Screen2 {
  constructor(canvas = null) {
    this.text = new Uint8Array(960).fill(32); this.attr = new Uint8Array(960); this.lo = new Uint8Array(40 * 48); this.hi = new Uint8Array(W * H);
    this.mode = 'text'; this.mixed = true; this.ch = 0; this.cv = 0; this.style = 0; this.cursorOn = false; this.green = false; this.power = 1;
    if (canvas) { this.canvas = canvas; this.g = canvas.getContext('2d'); canvas.width = 840; canvas.height = 630; this.off = document.createElement('canvas'); this.off.width = W; this.off.height = H; this.og = this.off.getContext('2d'); this.img = this.og.createImageData(W, H); }
  }
  get top() { return this.mode !== 'text' && this.mixed ? 20 : 0; }
  home() { for (let i = this.top * 40; i < 960; i++) { this.text[i] = 32; this.attr[i] = 0; } this.ch = 0; this.cv = this.top; }
  scroll() { const t = this.top * 40; this.text.copyWithin(t, t + 40, 960); this.attr.copyWithin(t, t + 40, 960); this.text.fill(32, 920); this.attr.fill(0, 920); }
  newline() { this.ch = 0; if (++this.cv > 23) { this.cv = 23; this.scroll(); } }
  put(c) {
    if (c === 13) { this.newline(); return; }
    if (c === 8) { if (this.ch > 0) this.ch--; else if (this.cv > this.top) { this.cv--; this.ch = 39; } return; }
    if (c === 10) { if (++this.cv > 23) { this.cv = 23; this.scroll(); } return; }
    if (c < 32) return;
    if (this.cv < this.top) this.cv = this.top;
    const o = this.cv * 40 + this.ch; this.text[o] = c & 127; this.attr[o] = this.style;
    if (++this.ch > 39) this.newline();
  }
  clearEol() { for (let x = this.ch; x < 40; x++) { this.text[this.cv * 40 + x] = 32; this.attr[this.cv * 40 + x] = 0; } }
  clearEos() { this.clearEol(); for (let i = (this.cv + 1) * 40; i < 960; i++) { this.text[i] = 32; this.attr[i] = 0; } }
  setMode(mode, mixed = true) { this.mode = mode; this.mixed = mixed; if (mode === 'gr') this.lo.fill(0); if (mode === 'hgr') this.hi.fill(0); if (mode !== 'text' && mixed) { for (let i = 800; i < 960; i++) { this.text[i] = 32; this.attr[i] = 0; } this.ch = 0; this.cv = 20; } }
  plot(x, y, c) { this.lo[y * 40 + x] = c; }
  scrn(x, y) { return this.lo[y * 40 + x]; }
  hplot(x, y, c) { this.hi[y * W + x] = c; }
  hline(x0, y0, x1, y1, c) {
    let dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1, e = dx - dy;
    for (;;) { this.hi[y0 * W + x0] = c; if (x0 === x1 && y0 === y1) break; const e2 = 2 * e; if (e2 > -dy) { e -= dy; x0 += sx; } if (e2 < dx) { e += dx; y0 += sy; } }
  }
  // rows of the screen as text (for tests)
  dump() { const o = []; for (let r = 0; r < 24; r++) o.push(String.fromCharCode(...this.text.subarray(r * 40, r * 40 + 40)).trimEnd()); return o.join('\n'); }
  draw(t = performance.now()) {
    const d = this.img.data, flash = Math.floor(t / 270) % 2 === 0, grn = this.green;
    const px = (k, r, g, b) => { if (grn) { const l = (0.3 * r + 0.59 * g + 0.11 * b) / 255; r = 40 * l; g = 255 * l; b = 90 * l; } d[k] = r; d[k + 1] = g; d[k + 2] = b; d[k + 3] = 255; };
    const gTop = this.mode === 'text' ? 0 : this.mixed ? 160 : 192;
    if (this.mode === 'gr') for (let y = 0; y < gTop; y++) { const row = (y >> 2) * 40; for (let x = 0; x < W; x++) { const c = LORES[this.lo[row + ((x / 7) | 0)]]; px((y * W + x) * 4, c[0], c[1], c[2]); } }
    else if (this.mode === 'hgr') for (let i = 0; i < gTop * W; i++) { const c = HIRES[this.hi[i]]; px(i * 4, c[0], c[1], c[2]); }
    for (let row = gTop >> 3; row < 24; row++) for (let col = 0; col < 40; col++) {
      const o = row * 40 + col, a = this.attr[o]; let inv = a === 1 || (a === 2 && flash);
      if (this.cursorOn && row === this.cv && col === this.ch && flash) inv = !inv;
      const gl = (this.text[o] - 32) * 8;
      for (let y = 0; y < 8; y++) { const r = gl >= 0 ? FONT[gl + y] : 0; for (let x = 0; x < 7; x++) { const on = (x >= 1 && x < 6 && (r & (0x10 >> (x - 1))) !== 0) !== inv, v = on ? 255 : 0; px(((row * 8 + y) * W + col * 7 + x) * 4, v, v, v); } }
    }
    this.og.putImageData(this.img, 0, 0);
    const g = this.g, cw = this.canvas.width, ch = this.canvas.height, mx = cw * 0.06, my = ch * 0.07, iw = cw - 2 * mx, ih = ch - 2 * my;
    g.save(); g.fillStyle = '#050606'; g.fillRect(0, 0, cw, ch); g.imageSmoothingEnabled = true;
    g.filter = 'blur(7px)'; g.globalAlpha = 0.5 * this.power; g.drawImage(this.off, mx, my, iw, ih);
    g.filter = 'blur(1px)'; g.globalAlpha = this.power; g.drawImage(this.off, mx, my, iw, ih); g.filter = 'none';
    g.globalAlpha = 0.25; g.fillStyle = '#000'; for (let y = 0; y < ch; y += 3) g.fillRect(0, y + 2, cw, 1);
    g.restore();
  }
}
