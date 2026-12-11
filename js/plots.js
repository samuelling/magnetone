// A small canvas plotter: lines on linear or log axes, with a legend and markers.
const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

export function plot(canvas, { series, xlog = false, xlabel = '', ylabel = '', xmin, xmax, ymin, ymax, marks = [], xticks, note }) {
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const ink = css('--plot-ink') || '#dfffe6', dim = css('--plot-dim') || '#5fae77', grid = css('--plot-grid') || '#123a22';
  const pts = series.flatMap(s => s.data.filter(p => p[1] !== null && isFinite(p[1])));
  if (!pts.length) return;
  const tx = v => (xlog ? Math.log10(v) : v);
  let x0 = xmin ?? Math.min(...pts.map(p => p[0])), x1 = xmax ?? Math.max(...pts.map(p => p[0]));
  let y0 = ymin ?? Math.min(...pts.map(p => p[1])), y1 = ymax ?? Math.max(...pts.map(p => p[1]));
  if (y1 - y0 < 1e-9) { y0 -= 1; y1 += 1; }
  const pad = { l: 46, r: 12, t: 12, b: 34 }, pw = W - pad.l - pad.r, ph = H - pad.t - pad.b;
  const X = v => pad.l + (tx(v) - tx(x0)) / (tx(x1) - tx(x0)) * pw, Y = v => pad.t + (1 - (v - y0) / (y1 - y0)) * ph;
  g.font = '11px "Courier New", Courier, ui-monospace, monospace'; g.lineWidth = 1;
  // grid and ticks
  const yt = niceTicks(y0, y1, 6);
  g.strokeStyle = grid; g.fillStyle = dim; g.textAlign = 'right'; g.textBaseline = 'middle';
  for (const v of yt) { g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(W - pad.r, Y(v)); g.stroke(); g.fillText(fmt(v), pad.l - 6, Y(v)); }
  const xt = xticks || (xlog ? logTicks(x0, x1) : niceTicks(x0, x1, 7));
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (const v of xt) { g.beginPath(); g.moveTo(X(v), pad.t); g.lineTo(X(v), H - pad.b); g.stroke(); g.fillText(fmt(v, xlog), X(v), H - pad.b + 5); }
  g.fillStyle = dim; g.textAlign = 'right'; g.fillText(xlabel, W - pad.r, H - 13);
  g.save(); g.translate(11, pad.t + ph / 2); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(ylabel, 0, 0); g.restore();
  g.save(); g.beginPath(); g.rect(pad.l, pad.t, pw, ph); g.clip();
  marks.forEach((m, mi) => {
    g.strokeStyle = m.color || ink; g.setLineDash([4, 4]); g.beginPath();
    if (m.x !== undefined) { g.moveTo(X(m.x), pad.t); g.lineTo(X(m.x), H - pad.b); }
    if (m.y !== undefined) { g.moveTo(pad.l, Y(m.y)); g.lineTo(W - pad.r, Y(m.y)); }
    g.stroke(); g.setLineDash([]);
    if (m.label) { g.fillStyle = m.color || ink; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(m.label, (m.x !== undefined ? X(m.x) : pad.l) + 4, (m.y !== undefined ? Y(m.y) : pad.t + 20) + 3 + 14 * mi); }
  });
  for (const s of series) {
    g.strokeStyle = s.color; g.lineWidth = s.width || 2; g.beginPath(); let pen = false;
    for (const [x, y] of s.data) { if (y === null || !isFinite(y) || x < x0 || x > x1) { pen = false; continue; } const yy = Math.max(pad.t - 4, Math.min(H - pad.b + 4, Y(y))); pen ? g.lineTo(X(x), yy) : g.moveTo(X(x), yy); pen = true; }
    if (s.line !== false) g.stroke();
    if (s.dot) for (const [x, y] of s.data) { g.fillStyle = s.color; g.beginPath(); g.arc(X(x), Y(y), 2.5, 0, 7); g.fill(); }
  }
  g.restore();
  // legend
  let lx = pad.l + 8; g.textAlign = 'left'; g.textBaseline = 'top';
  for (const s of series) { if (!s.name) continue; g.fillStyle = s.color; g.fillRect(lx, pad.t + 7, 12, 3); g.fillStyle = ink; g.fillText(s.name, lx + 16, pad.t + 2); lx += g.measureText(s.name).width + 32; }
  if (note) { g.fillStyle = dim; g.textAlign = 'right'; g.fillText(note, W - pad.r - 4, pad.t + 2); }
}
function niceTicks(a, b, n) {
  const span = b - a, step0 = span / n, mag = 10 ** Math.floor(Math.log10(step0)), r = step0 / mag;
  const step = (r < 1.5 ? 1 : r < 3 ? 2 : r < 7 ? 5 : 10) * mag, out = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}
function logTicks(a, b) { const out = []; for (let d = 10 ** Math.floor(Math.log10(a)); d <= b; d *= 10) for (const k of [1, 2, 5]) { const v = d * k; if (v >= a && v <= b) out.push(v); } return out; }
function fmt(v, log) { if (log && v >= 1000) return (v / 1000) + 'k'; if (Math.abs(v) >= 100 || Number.isInteger(v)) return String(Math.round(v)); return String(+v.toFixed(2)); }

// Magnetisation heat strip: columns along the tape, rows through the coating (surface on top).
// Draws only the pieces it is given (each recorded chunk as it arrives); clear = start over.
export function stripe(canvas, pieces, L, clear = false) {
  const dpr = window.devicePixelRatio || 1, W = canvas.clientWidth, H = canvas.clientHeight;
  const g = canvas.getContext('2d');
  if (clear || canvas.width !== Math.round(W * dpr)) {
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = css('--tape') || '#3a2418'; g.fillRect(0, 0, W, H);
  }
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rh = H / L;
  for (const s of pieces) {
    const x0 = s.pos * W, w = Math.max(0.5, s.len * W), have = s.vis.length / L;
    const cols = Math.max(1, Math.min(have, Math.round(w * dpr))), cw = w / cols;   // no more columns than pixels
    for (let c = 0; c < cols; c++) {
      const src = Math.floor(c * have / cols);
      for (let l = 0; l < L; l++) {
        const v = Math.max(-1, Math.min(1, s.vis[src * L + l] * 2.2));
        g.fillStyle = v >= 0 ? `rgba(232,110,60,${v})` : `rgba(90,170,230,${-v})`;
        g.fillRect(x0 + c * cw, l * rh, cw + 0.6, rh + 0.6);
      }
    }
  }
}
