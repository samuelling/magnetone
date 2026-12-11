// The tape computer's screen: 64 × 16 characters from 1 KB of video memory, each a 6 × 12 dot cell — a 5 × 7 letter, or a
// 2 × 3 block of graphics dots (codes 128–191). The memory keeps 7 bits for letters: bit 6 is made from bits 5 and 7, so
// codes 0–31 show as @A–Z… and lower case shows as upper case. A bluish-white phosphor, a little bloom, scan lines.
// The letter shapes are drawn fresh for this machine.

export const GLYPHS = {
  ' ': '', '!': '4,4,4,4,4,0,4', '"': 'a,a,a', '#': 'a,a,1f,a,1f,a,a', '$': '4,f,14,e,5,1e,4', '%': '18,19,2,4,8,13,3',
  '&': 'c,12,14,8,15,12,d', "'": '4,4,8', '(': '2,4,8,8,8,4,2', ')': '8,4,2,2,2,4,8', '*': '0,4,15,e,15,4,0',
  '+': '0,4,4,1f,4,4,0', ',': '0,0,0,0,c,4,8', '-': '0,0,0,1f', '.': '0,0,0,0,0,c,c', '/': '0,1,2,4,8,10,0',
  '0': 'e,11,13,15,19,11,e', '1': '4,c,4,4,4,4,e', '2': 'e,11,1,2,4,8,1f', '3': '1f,2,4,2,1,11,e', '4': '2,6,a,12,1f,2,2',
  '5': '1f,10,1e,1,1,11,e', '6': '6,8,10,1e,11,11,e', '7': '1f,1,2,4,8,8,8', '8': 'e,11,11,e,11,11,e', '9': 'e,11,11,f,1,2,c',
  ':': '0,c,c,0,c,c,0', ';': '0,c,c,0,c,4,8', '<': '2,4,8,10,8,4,2', '=': '0,0,1f,0,1f', '>': '8,4,2,1,2,4,8', '?': 'e,11,1,2,4,0,4',
  '@': 'e,11,1,d,15,15,e', A: 'e,11,11,1f,11,11,11', B: '1e,11,11,1e,11,11,1e', C: 'e,11,10,10,10,11,e', D: '1c,12,11,11,11,12,1c',
  E: '1f,10,10,1e,10,10,1f', F: '1f,10,10,1e,10,10,10', G: 'e,11,10,17,11,11,f', H: '11,11,11,1f,11,11,11', I: 'e,4,4,4,4,4,e',
  J: '7,2,2,2,2,12,c', K: '11,12,14,18,14,12,11', L: '10,10,10,10,10,10,1f', M: '11,1b,15,15,11,11,11', N: '11,11,19,15,13,11,11',
  O: 'e,11,11,11,11,11,e', P: '1e,11,11,1e,10,10,10', Q: 'e,11,11,11,15,12,d', R: '1e,11,11,1e,14,12,11', S: 'f,10,10,e,1,1,1e',
  T: '1f,4,4,4,4,4,4', U: '11,11,11,11,11,11,e', V: '11,11,11,11,11,a,4', W: '11,11,11,15,15,15,a', X: '11,11,a,4,a,11,11',
  Y: '11,11,a,4,4,4,4', Z: '1f,1,2,4,8,10,1f',
  '[': '4,e,15,4,4,4,4', '\\': '4,4,4,4,15,e,4', ']': '0,4,8,1f,8,4,0', '^': '0,4,2,1f,2,4,0', '_': '0,0,0,0,0,0,1f',
};
// 64 glyphs, codes 0x20–0x5F, 12 rows each (letters sit in rows 1–7)
const FONT = new Uint8Array(64 * 12);
for (let c = 0x20; c < 0x60; c++) {
  const rows = (GLYPHS[String.fromCharCode(c)] || '').split(',').filter(Boolean).map(h => parseInt(h, 16));
  rows.forEach((r, k) => { FONT[(c - 0x20) * 12 + 1 + k] = r; });
}
export const W = 384, H = 192;

export class Screen {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    this.off = document.createElement('canvas'); this.off.width = W; this.off.height = H;
    this.og = this.off.getContext('2d'); this.img = this.og.createImageData(W, H);
    this.mode32 = false; this.cursor = -1; this.blink = 0; this.power = 1;
    canvas.width = 768; canvas.height = 576;
  }
  // which glyph a byte of video memory shows
  static shows(v) { const b6 = !(v & 0xA0) ? 0x40 : 0; return (v & 0xBF) | b6; }
  draw(mem, base = 0x3C00, t = performance.now()) {
    const d = this.img.data, pr = 222, pg = 236, pb = 255;
    const on = (x, y) => { const k = (y * W + x) * 4; d[k] = pr; d[k + 1] = pg; d[k + 2] = pb; d[k + 3] = 255; };
    d.fill(0); for (let k = 3; k < d.length; k += 4) d[k] = 255;
    const step = this.mode32 ? 2 : 1, cw = this.mode32 ? 12 : 6;
    const curOn = this.cursor >= 0 && Math.floor(t / 260) % 2 === 0;
    for (let row = 0; row < 16; row++) for (let col = 0; col < 64; col += step) {
      let v = Screen.shows(mem[base + row * 64 + col]);
      if (curOn && row * 64 + col === this.cursor) v = 0x5F;
      const x0 = (col / step) * cw, y0 = row * 12;
      if (v & 0x80) {
        for (let b = 0; b < 6; b++) if (v & (1 << b)) {
          const bx = x0 + (b & 1) * (cw / 2), by = y0 + (b >> 1) * 4;
          for (let y = 0; y < 4; y++) for (let x = 0; x < cw / 2; x++) on(bx + x, by + y);
        }
      } else {
        const gl = (v & 0x7F) - 0x20; if (gl < 0 || gl >= 64) continue;
        for (let y = 0; y < 12; y++) { const r = FONT[gl * 12 + y]; if (!r) continue; for (let x = 0; x < 5; x++) if (r & (0x10 >> x)) { if (this.mode32) { on(x0 + 2 * x, y0 + y); on(x0 + 2 * x + 1, y0 + y); } else on(x0 + x, y0 + y); } }
      }
    }
    this.og.putImageData(this.img, 0, 0);
    const g = this.g, cw2 = this.cv.width, ch2 = this.cv.height;
    g.save();
    g.fillStyle = '#05070a'; g.fillRect(0, 0, cw2, ch2);
    g.imageSmoothingEnabled = true; g.globalAlpha = this.power;
    // bloom, then the sharp dots
    // the picture sits inside a black margin, as on a CRT, so the rounded glass never clips the corner characters
    const mx = cw2 * 0.06, my = ch2 * 0.07, iw = cw2 - 2 * mx, ih = ch2 - 2 * my;
    g.filter = 'blur(6px)'; g.globalAlpha = 0.55 * this.power; g.drawImage(this.off, mx, my, iw, ih);
    g.filter = 'blur(1.2px)'; g.globalAlpha = this.power; g.drawImage(this.off, mx, my, iw, ih);
    g.filter = 'none';
    // scan lines
    g.globalAlpha = 0.28; g.fillStyle = '#000';
    for (let y = 0; y < ch2; y += 3) g.fillRect(0, y + 2, cw2, 1);
    g.restore();
  }
}
