// Magnetone disk engine: a 5¼-inch single-density floppy, particle by particle.
//
// The coating is not oriented (a disk has to read the same all the way round), so the particles' easy axes point every
// way in the plane of the disk. There is no bias: the head's current flips between two saturating values, and each
// particle keeps the direction of the last field strong enough to switch it as it leaves the gap. So a track is a ring of
// cells × layers × axis angles, and a write is a list of places where the current reversed. As on the tape, a place on the
// disk is read back through its history from the newest pass to the oldest: what the new field did not reach (deep
// layers, hard particles) still holds the old data. Read-back is by reciprocity through the same head, then the drive's
// own chain: a low-pass filter, a peak detector, and an FM data separator.
import { karlqvist, normCdf, hash32, mulberry32, gaussian } from './tape-core.js';

export const NCELL = 400000, REV_S = 0.2, CELL_S = REV_S / NCELL;   // cells around a track; 300 rpm; 0.5 µs a cell
export const HALF = 8;                                               // cells in half a bit cell (4 µs)
export const TRACKS = 35, SECTORS = 10, SECSIZE = 256, CHUNK = 4000, NCHUNK = NCELL / CHUNK;
export const R0 = 0.05715, PITCH = 0.0254 / 48;                      // track 0 radius; 48 tracks to the inch
// A track's geometry. Other disk formats carry their own in the parameters: rOf (radius of each track, m), ncOf (cells
// round each track) and cellS (seconds a cell; the spindle speed follows from the two).
export const trackGeom = (t, p = null) => {
  if (p && p.rOf) { const r = p.rOf[t], ncell = p.ncOf[t], cellS = p.cellS; return { r, ncell, cellS, v: 2 * Math.PI * r / (ncell * cellS), dx: 2 * Math.PI * r / ncell }; }
  const r = R0 - t * PITCH; return { r, ncell: NCELL, cellS: CELL_S, v: 2 * Math.PI * r / REV_S, dx: 2 * Math.PI * r / NCELL };
};

// Lengths in metres; fields in units of 40 kA/m (as the tape engine and the magnets).
export function diskParams(over = {}) {
  return {
    thick: 2.5e-6, gap: 2.0e-6, spacing: 0.3e-6, trackW: 0.33e-3,     // coating, head gap, head-to-coating spacing, track width
    hkMed: 0.6, sigHk: 0.3,                                           // γ-Fe₂O₃ at about 300 Oe, log-normal spread
    iw: 3, rise: 0.3e-6,                                              // write field in the gap; current rise time (s)
    pLen: 0.5, pDiam: 0.08, packing: 0.35, clump: 2,                  // particle size (µm), volume fraction
    layers: 3, bins: 6, subs: 2, depthMax: 3, noise: true,            // strata, positions per cell, passes read back through
    elecNoise: 0.012, lpHz: 350e3, thr: 0.22,                         // read amplifier noise (rms), filter corner, pulse threshold
    ...over,
  };
}

// the current after a reversal, pol·(1 − 2e^(−d/τ)), as steps: full from 4.6 τ, then 0.95, 0.8, 0.55, 0.2 back to its zero at 0.69 τ
const RISE_AT = [4.6, 3.0, 1.9, 1.2, 0.693], RISE_LV = [1, 0.95, 0.8, 0.55, 0.2];
const hashU = (a, b, c) => (hash32(a, b, c) + 0.5) / 4294967296;
const gaussH = (a, b, c) => Math.sqrt(-2 * Math.log(hashU(a, b, c))) * Math.cos(2 * Math.PI * hashU(a, b, c ^ 0x5bd1e995));
function astroidS(along, h2) { const p2 = Math.max(0, h2 - along * along), x = Math.cbrt(along * along) + Math.cbrt(p2); return x * Math.sqrt(x); }

// ---------------------------------------------------------------- the model's tables
// The head's field along the track on a grid that is fine near the gap and coarse far from it (u = u0·sinh(k / KPER)),
// as the reach of the astroid for each layer and axis angle, in units of the switching field, write current included.
const MODELS = new Map();
export function diskModel(p, extra = 0) {
  const key = [p.thick, p.gap, p.spacing, p.hkMed, p.sigHk, p.iw, p.layers, p.bins, extra].join('|');
  if (MODELS.has(key)) return MODELS.get(key);
  const L = p.layers | 0, B = p.bins | 0, LB = L * B, U = 16e-6, u0 = 1e-6, KPER = 12;
  const half = Math.ceil(Math.asinh(U / u0) * KPER), G = 2 * half + 1;
  const us = new Float64Array(G); for (let k = 0; k < G; k++) us[k] = u0 * Math.sinh((k - half) / KPER);
  const ys = new Float64Array(L); for (let l = 0; l < L; l++) ys[l] = p.spacing + (l + 0.5) / L * p.thick;
  const cosb = new Float64Array(B), sinb = new Float64Array(B);
  for (let b = 0; b < B; b++) { const ph = (b + 0.5) / B * Math.PI; cosb[b] = Math.cos(ph); sinb[b] = Math.sin(ph); }
  const S = new Float32Array(LB * G), SG = new Int8Array(LB * G), Smax = new Float32Array(LB * G), kStart = new Int32Array(LB);
  const top = p.hkMed * Math.exp(3 * p.sigHk), floor = p.hkMed * Math.exp(-3 * p.sigHk);
  let kMin = G;
  for (let l = 0; l < L; l++) for (let b = 0; b < B; b++) {
    const o = (l * B + b) * G;
    for (let k = 0; k < G; k++) {
      const [hx, hy] = karlqvist(us[k], ys[l] + extra, p.gap), along = hx * cosb[b];
      S[o + k] = p.iw * astroidS(along, hx * hx + hy * hy); SG[o + k] = along >= 0 ? 1 : -1;
    }
    let mx = 0; for (let k = G - 1; k >= 0; k--) { mx = Math.max(mx, S[o + k]); Smax[o + k] = mx; }
    let ks = 0; while (ks < G && S[o + ks] < floor) ks++;
    kStart[l * B + b] = ks; kMin = Math.min(kMin, ks);
  }
  // switching-field distribution: log-normal, cut at ±3σ, tabulated on z
  const FN = 1024, Ftab = new Float64Array(FN + 2), c0 = normCdf(-3), c1 = normCdf(3);
  for (let i = 0; i <= FN + 1; i++) Ftab[i] = Math.min(1, Math.max(0, (normCdf(-3 + 6 * i / FN) - c0) / (c1 - c0)));
  // range maxima of the reach (sparse table), so a stretch of steady current is one look-up
  let LV = 1; while ((1 << LV) < G) LV++;
  const SP = new Float32Array(LV * LB * G);
  SP.set(S);
  for (let v = 1; v < LV; v++) { const w = 1 << (v - 1), a = (v - 1) * LB * G, bq = v * LB * G; for (let lb = 0; lb < LB; lb++) for (let k = 0; k < G; k++) { const o = lb * G + k, k2 = Math.min(G - 1, k + w); SP[bq + o] = Math.max(SP[a + o], SP[a + lb * G + k2]); } }
  const m = { L, B, LB, G, us, ys, cosb, sinb, S, SG, Smax, SP, LBG: LB * G, kStart, kMin, top, floor, FN, Ftab, lnHk: Math.log(p.hkMed), sig: p.sigHk, U, half, KPER, u0 };
  MODELS.set(key, m); if (MODELS.size > 16) MODELS.delete(MODELS.keys().next().value);
  return m;
}

// ---------------------------------------------------------------- magnetisation of a run of cells
// passes, oldest first, in the frame of these cells (positions in cells, not wrapped):
//   { kind: 'w', c0, c1, rev: Float64Array (ascending), s0, settled, id, lift }   a write: the current is s0 from c0, and reverses at each rev
//   { kind: 'mag', x0, da, ht, hn, hr, id }                                     a magnet set down: field along, through and across the track
//   { kind: 'bulk', id }                                                        bulk erased (or never written)
// Returns the magnetisation along the track, count × L.
export function renderM(p, t, passes, i0, count, seed, flaws = null) {
  const m0 = diskModel(p), { L, B, LB, G, us, cosb, sinb, kMin, top, FN, Ftab, lnHk, sig } = m0, g = trackGeom(t, p), NC = g.ncell;
  const usc = new Float64Array(G); for (let k = 0; k < G; k++) usc[k] = us[k] / g.dx;
  const Uc = usc[G - 1], ns = Math.max(1, p.subs | 0), tc = p.rise / g.cellS, out = new Float32Array(count * L);
  const vol = Math.PI / 4 * (p.pDiam * 1e-6) ** 2 * (p.pLen * 1e-6), nEff = p.packing / vol * p.trackW * g.dx * p.thick / L / B / Math.max(1, p.clump);
  const R = new Float64Array(LB), Fp = new Float64Array(LB), mm = new Float64Array(LB), done = new Uint8Array(LB), mB = new Float64Array(LB), vA = new Float64Array(LB);
  const zs = FN / 6, segA = new Int32Array(512), segB = new Int32Array(512), segI = new Float64Array(512);
  const kHalf = m0.half, kPer = m0.KPER, uScale = g.dx / m0.u0, kOf = uc => { const x = uc * uScale; return kHalf + kPer * Math.log(x + Math.sqrt(x * x + 1)); };
  const cdf = r => { const z = (Math.log(r) - lnHk) / sig; if (z <= -3) return 0; if (z >= 3) return 1; const u = (z + 3) * zs, iu = u | 0; return Ftab[iu] + (u - iu) * (Ftab[iu + 1] - Ftab[iu]); };
  for (let c = 0; c < count; c++) {
    const j = i0 + c, jm = ((j % NC) + NC) % NC;
    mB.fill(0); vA.fill(0);
    let key = 0, lift = 0;
    // a flaw in the coating here: the disk rides off the head (a half-sine lift across the flaw)
    if (flaws) for (const fl of flaws) if (j >= fl.c0 && j < fl.c1) lift = Math.max(lift, fl.d * Math.sin(Math.PI * (j - fl.c0 + 0.5) / (fl.c1 - fl.c0)));
    const mt = lift > 0.1e-6 ? diskModel(p, Math.min(3e-6, Math.round(lift / 0.25e-6) * 0.25e-6)) : m0;
    for (let si = 0; si < ns; si++) {
      const xp = j + (si + 0.5) / ns - 0.5;
      R.fill(0); Fp.fill(0); mm.fill(0); done.fill(0);
      let remaining = LB, depth = 0, lastId = -1;
      for (let pi = passes.length - 1; pi >= 0 && remaining > 0; pi--) {
        const ps = passes[pi];
        if (ps.kind === 'bulk') { if (!key) key = ps.id; break; }
        if (ps.kind === 'mag') {
          const q = (xp - ps.x0) / ps.da, a0 = Math.floor(q), fr = q - a0;
          if (a0 < 0 || a0 >= ps.ht.length - 1) continue;
          const ht = ps.ht[a0] + fr * (ps.ht[a0 + 1] - ps.ht[a0]), hn = ps.hn[a0] + fr * (ps.hn[a0 + 1] - ps.hn[a0]), hr = ps.hr[a0] + fr * (ps.hr[a0 + 1] - ps.hr[a0]), h2 = ht * ht + hn * hn + hr * hr;
          if (h2 < m0.floor * m0.floor * 0.25) continue;
          if (!key) key = ps.id;
          for (let lb = 0; lb < LB; lb++) {
            if (done[lb]) continue;
            const b = lb % B, along = ht * cosb[b] + hr * sinb[b], r = astroidS(along, h2);
            if (r <= R[lb]) continue;
            const F = cdf(r); mm[lb] += (along >= 0 ? 1 : -1) * (F - Fp[lb]); Fp[lb] = F; R[lb] = r;
            if (r >= top) { done[lb] = 1; remaining--; }
          }
          continue;
        }
        if (xp - Uc >= ps.c1 || xp + Uc <= ps.c0) continue;
        if (ps.id !== lastId) { if (depth >= p.depthMax) break; depth++; lastId = ps.id; }
        if (!key) key = ps.id;
        const SG = mt.SG, Smax = mt.Smax, kStart = mt.kStart, SP = mt.SP, LBG = mt.LBG;
        // The current as the gap moved back from far ahead of this place: stretches of steady current, newest first.
        // After each reversal the current swings through zero and rises (four steps of the exponential); the dying part of
        // the old polarity is left out, since the full-strength stretch before it reaches at least as far with the same sign.
        const rev = ps.rev, c0 = ps.c0, c1 = ps.c1, s0 = ps.s0;
        const xHi = Math.min(c1, xp - usc[Math.min(kMin, mt.kMin)]), xLo = Math.max(c0, xp - Uc);
        if (xHi <= xLo) continue;
        let lo = 0, hi = rev.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (rev[mid] < xHi) lo = mid + 1; else hi = mid; }
        let nseg = 0, upper = xHi;
        for (let idx = lo - 1; idx >= -1 && upper > xLo; idx--) {
          const at = idx >= 0 ? rev[idx] : c0, pol = idx < 0 ? s0 : ((idx & 1) ? s0 : -s0), soft = idx >= 0 || !ps.settled;
          for (let q = soft ? 0 : 4; q < 5; q++) {
            const a = soft ? at + RISE_AT[q] * tc : at, b = q === 0 || !soft ? upper : Math.min(upper, at + RISE_AT[q - 1] * tc);
            if (b <= a || b <= xLo) continue;
            // gap positions (a, b] ↔ grid indices: u = xp − xg, k = half + KPER·asinh(u·dx / u0)
            const ka = Math.ceil(kOf(xp - b)), kb = Math.floor(kOf(xp - Math.max(a, xLo)) - 1e-9);
            if (kb < ka) continue;
            segA[nseg] = ka < 0 ? 0 : ka; segB[nseg] = kb > G - 1 ? G - 1 : kb; segI[nseg] = pol * (soft ? RISE_LV[q] : 1); nseg++;
          }
          upper = at;
        }
        for (let lb = 0; lb < LB; lb++) {
          if (done[lb]) continue;
          const o = lb * G, ks = kStart[lb], sg = SG[o];
          let r0 = R[lb], F0 = Fp[lb], mv = mm[lb];
          for (let q = 0; q < nseg; q++) {
            const kb = segB[q]; if (kb < ks) continue;
            const ka = segA[q] < ks ? ks : segA[q];
            if (Smax[o + ka] <= r0) break;
            const len = kb - ka + 1, lv = 31 - Math.clz32(len), bq = lv * LBG + o, v1 = SP[bq + ka], v2 = SP[bq + kb - (1 << lv) + 1], I = segI[q];
            const r = (v1 > v2 ? v1 : v2) * (I < 0 ? -I : I);
            if (r <= r0) continue;
            const F = cdf(r); mv += (I < 0 ? -sg : sg) * (F - F0); F0 = F; r0 = r;
            if (r >= top) { done[lb] = 1; remaining--; break; }
          }
          R[lb] = r0; Fp[lb] = F0; mm[lb] = mv;
        }
      }
      for (let lb = 0; lb < LB; lb++) { mB[lb] += mm[lb] / ns; vA[lb] += (1 - mm[lb] * mm[lb]) / ns; }
    }
    for (let l = 0; l < L; l++) {
      let mx = 0, va = 0;
      for (let b = 0; b < B; b++) { const lb = l * B + b; mx += cosb[b] * mB[lb]; va += cosb[b] * cosb[b] * vA[lb]; }
      let v = mx / B;
      if (p.noise) v += Math.sqrt(va / nEff) * gaussH(jm, l + 101 * key, seed) / B;
      out[c * L + l] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------- what the head reads
// The read head's voltage is the rate of change of the flux it collects, which by reciprocity is each layer's
// magnetisation weighted by the head's own field shape. One number per cell, for cells i0 … i0+count−1.
export const E_CAL = 0.875;
export function renderE(p, t, passes, i0, count, seed, flaws = null) {
  const m = diskModel(p), { L, ys } = m, g = trackGeom(t, p), K = Math.ceil(10e-6 / g.dx);
  const M = renderM(p, t, passes, i0 - K, count + 2 * K, seed, flaws);
  const kern = new Float64Array(L * (2 * K + 1));
  for (let l = 0; l < L; l++) for (let d = -K; d <= K; d++) kern[l * (2 * K + 1) + d + K] = -(karlqvist((d + 0.5) * g.dx, ys[l], p.gap)[0] - karlqvist((d - 0.5) * g.dx, ys[l], p.gap)[0]);
  const e = new Float32Array(count), scale = (p.eCal || E_CAL) * (g.v / (p.vRef || trackGeom(0).v)) / L * 3;
  for (let n = 0; n < count; n++) {
    let s = 0;
    for (let l = 0; l < L; l++) { const ko = l * (2 * K + 1), mo = (n + K) * L + l; for (let d = -K; d <= K; d++) s += M[mo + d * L] * kern[ko + d + K]; }
    e[n] = s * scale;
  }
  return e;
}
// brightness (rms) and how busy the signal is (zero crossings), in bins of a quarter chunk: the picture of the surface
export function mapBins(e) {
  const nb = Math.ceil(e.length / 1000), out = new Float32Array(nb * 2);
  for (let b = 0; b < nb; b++) {
    let s = 0, z = 0, n = 0, prev = 0;
    for (let i = b * 1000; i < Math.min(e.length, (b + 1) * 1000); i++) { const v = e[i]; s += v * v; if (Math.abs(v) > 0.08) { if (prev && (v > 0) !== (prev > 0)) z++; prev = v; } n++; }
    out[2 * b] = Math.sqrt(s / Math.max(1, n)); out[2 * b + 1] = z / Math.max(1, n) * HALF * 2;   // crossings per bit cell: 1 for zeros, 2 for ones
  }
  return out;
}

// ---------------------------------------------------------------- the drive's read chain
// win: head voltage for consecutive cells starting at cell `start`. lifts: [{ c0, c1, f }] flaws passing under the head (the
// signal there is scaled by f). Returns the positions (in cells) at which the drive's detector fires a pulse.
export function detectPulses(win, start, p, rand, lifts = []) {
  const n = win.length, gz = gaussian(rand), y = new Float32Array(n);
  // amplifier noise, then a second-order low-pass
  const w0 = 2 * Math.PI * p.lpHz * (p.cellS || CELL_S), kq = Math.tan(w0 / 2), nrm = 1 / (1 + Math.SQRT2 * kq + kq * kq);
  const b0 = kq * kq * nrm, b1 = 2 * b0, a1 = 2 * (kq * kq - 1) * nrm, a2 = (1 - Math.SQRT2 * kq + kq * kq) * nrm;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, li = 0;
  const ls = lifts.slice().sort((a, b) => a.c0 - b.c0);
  for (let i = 0; i < n; i++) {
    let x = win[i];
    if (ls.length) { const c = start + i; while (li < ls.length && ls[li].c1 <= c) li++; if (li < ls.length && c >= ls[li].c0) x *= ls[li].f; }
    x += p.elecNoise * gz();
    const v = b0 * x + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = v; y[i] = v;
  }
  // peaks above the threshold, at least 1.5 µs apart (the drive's time-domain filter); the larger of two close ones wins
  const out = [], amp = [], thr = p.thr, minSep = 3;
  for (let i = 1; i < n - 1; i++) {
    const v = y[i], a = v < 0 ? -v : v;
    if (a < thr) continue;
    const pa = Math.abs(y[i - 1]), na = Math.abs(y[i + 1]);
    if (a < pa || a <= na || (y[i - 1] > 0) !== (v > 0)) continue;
    const den = pa - 2 * a + na, pos = start + i + (den < 0 ? 0.5 * (pa - na) / den : 0);
    if (out.length && pos - out[out.length - 1] < minSep) { if (a > amp[amp.length - 1]) { out[out.length - 1] = pos; amp[amp.length - 1] = a; } continue; }
    out.push(pos); amp.push(a);
  }
  return Float64Array.from(out);
}
// The data separator: pulses to half-bit cells. eps is how much faster than nominal the disk is turning. Returns the raw
// stream (1 = a pulse in that half cell) and where on the disk each raw bit was read.
export function separate(pulses, eps = 0) {
  const raw = [], pos = [];
  let P = HALF * (1 + eps), last = pulses.length ? pulses[0] : 0;
  if (pulses.length) { raw.push(1); pos.push(last); }
  for (let i = 1; i < pulses.length; i++) {
    const d = pulses[i] - last; let n = Math.round(d / P); if (n < 1) n = 1;
    if (n > 40) n = 40;                       // a long silence: enough empty cells to lose any pattern
    for (let k = 1; k < n; k++) { raw.push(0); pos.push(last + d * k / n); }
    raw.push(1); pos.push(pulses[i]);
    if (n <= 2) { P += 0.04 * (d / n - P); const lo = HALF * 0.94, hi = HALF * 1.06; if (P < lo) P = lo; else if (P > hi) P = hi; }
    last = pulses[i];
  }
  return { raw: Uint8Array.from(raw), pos: Float64Array.from(pos) };
}

// ---------------------------------------------------------------- FM, address marks, CRC
export function crc16(bytes, c = 0xFFFF) {
  for (let i = 0; i < bytes.length; i++) { c ^= bytes[i] << 8; for (let k = 0; k < 8; k++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xFFFF : (c << 1) & 0xFFFF; }
  return c;
}
// bytes to raw half cells: a clock bit, then the data bit. Address marks are written with clock bits missing (C7; the index mark D7).
export function fmEncode(bytes, clocks) {
  const raw = new Uint8Array(bytes.length * 16);
  for (let i = 0; i < bytes.length; i++) { const d = bytes[i], c = clocks ? clocks[i] : 0xFF; for (let b = 0; b < 8; b++) { raw[i * 16 + 2 * b] = (c >> (7 - b)) & 1; raw[i * 16 + 2 * b + 1] = (d >> (7 - b)) & 1; } }
  return raw;
}
export const MARK = { 0xF57E: 0xFE, 0xF56F: 0xFB, 0xF56E: 0xFA, 0xF56B: 0xF9, 0xF56A: 0xF8 };
const rawByte = (raw, i) => { let v = 0; for (let b = 0; b < 8; b++) v = (v << 1) | raw[i + 2 * b + 1]; return v; };
// every ID field in a raw stream, and the data field behind each
export function findSectors(raw, pos, from = 0) {
  const out = []; let sh = 0;
  for (let i = from; i < raw.length; i++) {
    sh = ((sh << 1) | raw[i]) & 0xFFFF;
    if (sh !== 0xF57E || i + 1 + 6 * 16 > raw.length) continue;
    const id = [0xFE]; for (let k = 0; k < 6; k++) id.push(rawByte(raw, i + 1 + 16 * k));
    const s = { track: id[1], side: id[2], sector: id[3], len: id[4], idOk: crc16(id) === 0, idBit: i - 15, idEnd: i + 6 * 16, idEndPos: pos[i + 6 * 16], idPos: pos[i - 15], dam: 0, data: null, dataOk: false, endPos: pos[i + 6 * 16] };
    // the data mark must follow within 30 bytes
    let sh2 = 0;
    for (let q = s.idEnd + 1; q < Math.min(raw.length, s.idEnd + 30 * 16); q++) {
      sh2 = ((sh2 << 1) | raw[q]) & 0xFFFF;
      const mk = MARK[sh2];
      if (!mk || mk === 0xFE) continue;
      const nb = (128 << (s.len & 3)) + 2;
      if (q + 1 + nb * 16 > raw.length) break;
      const d = new Uint8Array(nb + 1); d[0] = mk; for (let k = 0; k < nb; k++) d[k + 1] = rawByte(raw, q + 1 + 16 * k);
      s.dam = mk; s.data = d.slice(1, nb - 1); s.dataOk = crc16(d) === 0; s.endPos = pos[q + nb * 16]; s.dataEnd = q + nb * 16;
      break;
    }
    out.push(s);
    i = s.idEnd;
  }
  return out;
}

// ---------------------------------------------------------------- what a format writes: a whole track
// 10 sectors of 256 bytes: sync, ID mark, track, side, sector, length, CRC, gap, sync, data mark, data, CRC, gap.
export function trackImage(t, sectorData = null, dam = 0xFB, fill = 0xE5) {
  const b = [], c = [];
  const put = (v, n = 1, ck = 0xFF) => { for (let i = 0; i < n; i++) { b.push(v); c.push(ck); } };
  put(0xFF, 10);
  for (let s = 0; s < SECTORS; s++) {
    put(0x00, 6); const id = [0xFE, t, 0, s, 1], cr = crc16(id);
    put(0xFE, 1, 0xC7); put(t); put(0); put(s); put(1); put(cr >> 8); put(cr & 255);
    put(0xFF, 11); put(0x00, 6);
    const d = sectorData && sectorData(s), body = new Uint8Array(SECSIZE + 1); body[0] = dam; if (d) body.set(d, 1); else body.fill(fill, 1);
    const cd = crc16(body);
    put(dam, 1, 0xC7); for (let i = 1; i <= SECSIZE; i++) put(body[i]); put(cd >> 8); put(cd & 255);
    put(0xFF, 16);
  }
  return { bytes: Uint8Array.from(b), clocks: Uint8Array.from(c) };
}
// what a sector write lays down after the ID field's gap: sync, data mark, data, CRC, one more byte
export function sectorImage(data, dam = 0xFB) {
  const body = new Uint8Array(SECSIZE + 1); body[0] = dam; body.set(data.subarray(0, SECSIZE), 1);
  const cd = crc16(body), b = [0, 0, 0, 0, 0, 0, ...body, cd >> 8, cd & 255, 0xFF], c = b.map((_, i) => (i === 6 ? 0xC7 : 0xFF));
  return { bytes: Uint8Array.from(b), clocks: Uint8Array.from(c) };
}
// raw half cells to the places the current reverses, written from cell c0 while the disk turns (1 + eps) × nominal
export function writePass(raw, c0, eps, s0, limit = Infinity) {
  const step = HALF * (1 + eps), rev = [];
  for (let h = 0; h < raw.length; h++) { const x = c0 + h * step; if (x >= limit) break; if (raw[h]) rev.push(x); }
  return { kind: 'w', c0, c1: Math.min(limit, c0 + raw.length * step), rev: Float64Array.from(rev), s0 };
}
export { mulberry32 };
