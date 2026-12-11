// Magnetone engine core: magnetic tape recorded particle population by particle population.
//
// The tape is cut into cells along its length (one per audio sample: tape speed / sample rate long) and into
// layers through the coating. Each cell-layer holds Stoner–Wohlfarth single-domain particles: a log-normal
// switching field hk and an easy-axis tilt (stratified into angle bins). A particle switches when the head field
// reaches its astroid, |I|·S(θ, x, y) ≥ hk, and takes the sign of the field along its easy axis.
//
// Within one stratum (cell, layer, angle bin) every particle sees the same field, so the stratum's state as a
// function of hk is a Preisach staircase. We keep it as a stack of (reach, sign): a new step pops entries with
// reach ≤ its own, then pushes (merging with an equal-signed top). With the hk CDF this gives the exact
// infinite-population magnetisation at O(1) amortised cost per step; finite-particle noise is then drawn from
// its exact variance (plus clumping and modulation terms), so noise scales with track width and particle density.
//
// Recording field: Karlqvist (deep-gap head), audio + AC bias, evaluated only at the bias turning points
// (Stoner–Wohlfarth particles are rate-independent). Playback by reciprocity: Karlqvist sensitivity per layer
// (gap, spacing and depth loss), finite head length (head bump), azimuth, then the playback equaliser.

import { ALIGNMENT } from './align.js';
export const FS = 48000;

// ---------------------------------------------------------------- particle types
// hk: median switching field relative to ferric oxide; mr: remanence relative to ferric oxide;
// len/diam: particle size in µm; packing: volume fraction of the coating that is particle.
export const PARTICLES = {
  ferric: { name: 'γ-Fe₂O₃ ferric oxide', short: 'ferric', hk: 1.0, sigHk: 0.30, sigTh: 20, mr: 1.0, len: 0.30, diam: 0.05, packing: 0.35 },
  ferricFine: { name: 'Fine-grain ferric oxide (cassette)', short: 'fine ferric', hk: 1.05, sigHk: 0.28, sigTh: 18, mr: 1.0, len: 0.22, diam: 0.032, packing: 0.40 },
  ferricHO: { name: 'High-output ferric oxide', short: 'high-output ferric', hk: 1.12, sigHk: 0.26, sigTh: 17, mr: 1.25, len: 0.25, diam: 0.04, packing: 0.40 },
  chrome: { name: 'CrO₂ chromium dioxide', short: 'chrome', hk: 1.6, sigHk: 0.22, sigTh: 15, mr: 1.15, len: 0.30, diam: 0.035, packing: 0.40 },
  metal: { name: 'Metal particle (iron alloy)', short: 'metal', hk: 3.0, sigHk: 0.25, sigTh: 15, mr: 2.3, len: 0.18, diam: 0.025, packing: 0.40 },
};

// ---------------------------------------------------------------- formats (generic; no machine names)
// Lengths in metres, speeds in m/s. emph: tape equalisation. std = IEC/NAB time constants (t1 high, t2 low);
// shelf = a camera-style pre-emphasis shelf. headLen 0 means a plain low-end roll-off at lowCut instead.
const IPS = 0.0254;
export const FORMATS = [
  {
    id: 'reel15', name: 'Studio reel, 15 ips', group: 'Reel to reel',
    tapeW: 6.35e-3, trackZ: [1.6e-3, -1.6e-3], faceGap: 2e-3,
    base: 37e-6, hubR: 0.05, reelR: 0.13, defectsPerM: 0.02, gErase: 30e-6,
    blurb: '¼-inch tape, two tracks, running at 38 cm a second past wide-gap studio heads. The reference sound.',
    V: 15 * IPS, track: 2.0e-3, thick: 12e-6, gRec: 5e-6, dRec: 0.2e-6, gPb: 3e-6, dPb: 0.3e-6, headLen: 9.5e-3,
    fBias: 150e3, particle: 'ferricHO', emph: { type: 'std', t1: 35e-6, t2: 0 }, emphAlt: { type: 'std', t1: 50e-6, t2: 3180e-6 },
    emphNames: ['IEC 35 µs', 'NAB 50 + 3180 µs'], maxEqDb: 18, wrms: 0.04, channels: 2, validated: true,
  },
  {
    id: 'reel75', name: 'Home reel, 7½ ips', group: 'Reel to reel',
    tapeW: 6.35e-3, trackZ: [2.4e-3, 0.8e-3], faceGap: 2e-3,
    base: 25e-6, hubR: 0.03, reelR: 0.085, defectsPerM: 0.05, gErase: 25e-6,
    blurb: '¼-inch tape, four tracks (two each way) at 19 cm a second. Warm, quiet, a little less top.',
    V: 7.5 * IPS, track: 1.0e-3, thick: 9e-6, gRec: 5e-6, dRec: 0.25e-6, gPb: 2e-6, dPb: 0.4e-6, headLen: 7e-3,
    fBias: 100e3, particle: 'ferric', emph: { type: 'std', t1: 50e-6, t2: 3180e-6 }, maxEqDb: 18, wrms: 0.08, channels: 2,
  },
  {
    id: 'reel375', name: 'Home reel, 3¾ ips', group: 'Reel to reel',
    tapeW: 6.35e-3, trackZ: [2.4e-3, 0.8e-3], faceGap: 2e-3,
    base: 25e-6, hubR: 0.03, reelR: 0.085, defectsPerM: 0.05, gErase: 25e-6,
    blurb: 'The same tape at half the speed: twice as much on a reel, wavelengths half as long, highs roll off early.',
    V: 3.75 * IPS, track: 1.0e-3, thick: 9e-6, gRec: 5e-6, dRec: 0.25e-6, gPb: 2e-6, dPb: 0.4e-6, headLen: 7e-3,
    fBias: 100e3, particle: 'ferric', emph: { type: 'std', t1: 90e-6, t2: 3180e-6 }, maxEqDb: 18, wrms: 0.15, channels: 2,
  },
  {
    id: 'cass1', name: 'Cassette, Type I', group: 'Cassette',
    tapeW: 3.81e-3, trackZ: [1.4e-3, 0.5e-3], faceGap: 4e-3,
    base: 12e-6, hubR: 0.011, reelR: 0.026, defectsPerM: 0.3, gErase: 15e-6,
    blurb: 'Ferric oxide in a cassette shell: 0.6 mm tracks at 4.76 cm a second. Hiss, soft highs, easy saturation.',
    V: 0.0476, track: 0.6e-3, thick: 5e-6, gRec: 2e-6, dRec: 0.15e-6, gPb: 1e-6, dPb: 0.15e-6, headLen: 1.2e-3,
    fBias: 105e3, particle: 'ferricFine', emph: { type: 'std', t1: 120e-6, t2: 3180e-6 }, maxEqDb: 18, wrms: 0.12, channels: 2, validated: true,
  },
  {
    id: 'cass2', name: 'Cassette, Type II', group: 'Cassette',
    tapeW: 3.81e-3, trackZ: [1.4e-3, 0.5e-3], faceGap: 4e-3,
    base: 12e-6, hubR: 0.011, reelR: 0.026, defectsPerM: 0.3, gErase: 15e-6,
    blurb: 'Chromium dioxide: higher coercivity, more bias, 70 µs playback EQ, so less hiss and brighter highs.',
    V: 0.0476, track: 0.6e-3, thick: 4.5e-6, gRec: 2e-6, dRec: 0.15e-6, gPb: 1e-6, dPb: 0.15e-6, headLen: 1.2e-3,
    fBias: 105e3, particle: 'chrome', emph: { type: 'std', t1: 70e-6, t2: 3180e-6 }, maxEqDb: 18, wrms: 0.12, channels: 2,
  },
  {
    id: 'cass4', name: 'Cassette, Type IV', group: 'Cassette',
    tapeW: 3.81e-3, trackZ: [1.4e-3, 0.5e-3], faceGap: 4e-3,
    base: 12e-6, hubR: 0.011, reelR: 0.026, defectsPerM: 0.3, gErase: 15e-6,
    blurb: 'Metal particle: very high coercivity and remanence. Needs a lot of bias; the most headroom a cassette has.',
    V: 0.0476, track: 0.6e-3, thick: 3.5e-6, gRec: 2e-6, dRec: 0.15e-6, gPb: 1e-6, dPb: 0.15e-6, headLen: 1.2e-3,
    fBias: 105e3, particle: 'metal', emph: { type: 'std', t1: 70e-6, t2: 3180e-6 }, maxEqDb: 18, wrms: 0.12, channels: 2,
  },
  {
    id: 'super8', name: 'Super 8 sound stripe', group: 'Film',
    tapeW: 8e-3, trackZ: [3.5e-3], faceGap: 3e-3,
    base: 130e-6, hubR: 0.02, reelR: 0.06, defectsPerM: 0.5, gErase: 15e-6,
    blurb: 'A 0.8 mm magnetic stripe on the edge of the film, at 7.6 cm a second, with the camera’s automatic level.',
    V: 0.0761, track: 0.8e-3, thick: 8e-6, gRec: 2e-6, dRec: 0.3e-6, gPb: 1.2e-6, dPb: 1.0e-6, headLen: 0, lowCut: 40,
    fBias: 60e3, zone: 12e-6, particle: 'ferric', emph: { type: 'shelf', tau: 120e-6, ratio: 10 }, maxEqDb: 18, wrms: 0.25,
    channels: 1, agc: true, super8Flutter: true, validated: true, eqMode: 'playback',
  },
  {
    id: 'dictation', name: 'Dictation microcassette', group: 'Dictation',
    tapeW: 3.81e-3, trackZ: [1.0e-3], faceGap: 2.5e-3,
    base: 6e-6, hubR: 0.005, reelR: 0.012, defectsPerM: 0.5, gErase: 10e-6,
    blurb: 'A tiny mono track crawling at 2.4 cm a second, made for speech: narrow band, wobbly, noisy, with automatic level.',
    V: 0.024, track: 0.5e-3, thick: 4e-6, gRec: 1.5e-6, dRec: 0.5e-6, gPb: 1.5e-6, dPb: 0.6e-6, headLen: 1.0e-3,
    fBias: 60e3, particle: 'ferric', emph: { type: 'std', t1: 120e-6, t2: 0 }, maxEqDb: 12, wrms: 0.4, channels: 1, agc: true,
  },
];
export const formatById = id => FORMATS.find(f => f.id === id);

// Every knob of the model in one flat object (SI units, angles in degrees). The advanced workshop edits these.
export function defaultParams(fmt, over = {}) {
  const P = PARTICLES[over.particle || fmt.particle];
  const p = {
    format: fmt.id, particle: over.particle || fmt.particle,
    V: fmt.V, track: fmt.track, thick: fmt.thick, gRec: fmt.gRec, dRec: fmt.dRec, gPb: fmt.gPb, dPb: fmt.dPb,
    headLen: fmt.headLen, lowCut: fmt.lowCut || 40, fBias: fmt.fBias, zone: fmt.zone || 0,
    hkMed: P.hk, sigHk: P.sigHk, sigTh: P.sigTh, mr: P.mr, pLen: P.len, pDiam: P.diam, packing: P.packing,
    clump: 2, modNoise: 3, eqMode: fmt.eqMode || 'record', layers: 8, bins: 8,
    emph: { ...fmt.emph }, maxEqDb: fmt.maxEqDb, azimuthMin: 0, wrms: fmt.wrms, agc: !!fmt.agc, super8Flutter: !!fmt.super8Flutter,
    bias: 3.0, drive: 0.25, trimDb: 0, trimF: 12000, levelDb: 0, jitter: true, noise: true, transport: true, biasPair: true,
    channels: fmt.channels, seed: 1,
    // tape life: erase head, base film (print-through), reel geometry, defects, thermal stability of the smallest particles
    gErase: fmt.gErase || 20e-6, eraseLevel: 8, base: fmt.base || 25e-6, hubR: fmt.hubR || 0.03, reelR: fmt.reelR || 0.08,
    defectsPerM: fmt.defectsPerM ?? 0.1, dustPerM: fmt.defectsPerM ?? 0.1, betaMed: 70, betaSig: 0.45, printK: 0.95,
  };
  const al = ALIGNMENT[fmt.id];
  if (al && !over.particle) Object.assign(p, { bias: al.bias, trimDb: al.trimDb, trimF: al.trimF, drive: al.drive, outGain: al.outGain });
  p.outGain = p.outGain || 1;
  return Object.assign(p, over);
}

// ---------------------------------------------------------------- numerics
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function gaussian(rand) {
  let spare = null;
  return () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u, v, s;
    do { u = rand() * 2 - 1; v = rand() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s); spare = v * m; return u * m;
  };
}
// erfc with relative error < 1.2e-7 (Numerical Recipes erfcc), so far tails stay accurate
function erfc(x) {
  const z = Math.abs(x), t = 1 / (1 + 0.5 * z);
  const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 +
    t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
  return x >= 0 ? r : 2 - r;
}
export const normCdf = z => 0.5 * erfc(-z / Math.SQRT2);
export function normPpf(p) { // Acklam
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.3577518672690, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) { const q = Math.sqrt(-2 * Math.log(1 - p)); return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
const sinc = x => (Math.abs(x) < 1e-12 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)); // numpy convention
export const nextPow2 = n => { let m = 1; while (m < n) m <<= 1; return m; };

const twiddleCache = new Map();
function twiddles(n) {
  let t = twiddleCache.get(n);
  if (!t) {
    const c = new Float64Array(n / 2), s = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = Math.sin(2 * Math.PI * i / n); }
    t = { c, s }; twiddleCache.set(n, t);
  }
  return t;
}
// in-place complex radix-2 FFT; inverse is unnormalised
export function fft(re, im, inverse = false) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  const { c, s } = twiddles(n), sg = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0; k < half; k++) {
        const wr = c[k * stride], wi = sg * s[k * stride];
        const a = i + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
}

export function karlqvist(x, y, g) {
  const hx = (Math.atan((x + g / 2) / y) - Math.atan((x - g / 2) / y)) / Math.PI;
  const hy = -Math.log(((x + g / 2) ** 2 + y * y) / ((x - g / 2) ** 2 + y * y)) / (2 * Math.PI);
  return [hx, hy];
}

// ---------------------------------------------------------------- the model's fixed tables
export function buildModel(p) {
  const L = p.layers | 0, B = p.bins | 0, LB = L * B, DX = p.V / FS;
  const ys = new Float64Array(L), th = new Float64Array(B), cosb = new Float64Array(B), sinb = new Float64Array(B);
  for (let l = 0; l < L; l++) ys[l] = p.dRec + (l + 0.5) / L * p.thick;
  for (let b = 0; b < B; b++) { th[b] = normPpf((b + 0.5) / B) * p.sigTh * Math.PI / 180; cosb[b] = Math.cos(th[b]); sinb[b] = Math.sin(th[b]); }
  const step = 0.5 / p.fBias;
  const zone = p.zone || Math.max(12e-6, 2.5 * (p.gRec / 2 + p.dRec + p.thick));
  const M = Math.ceil(2 * zone / p.V / step) + 1;
  const G = 4096, xmin = -zone - 3 * p.V * step, xmax = zone + 3 * p.V * step, dxg = (xmax - xmin) / (G - 1);
  // lnS: log of the astroid reach per unit head current, along the tape, for each layer and angle bin
  const lnS = new Float32Array(LB * G), SG = new Int8Array(LB * G);
  for (let l = 0; l < L; l++) for (let gi = 0; gi < G; gi++) {
    const [hx, hy] = karlqvist(xmin + gi * dxg, ys[l], p.gRec);
    for (let b = 0; b < B; b++) {
      const along = hx * cosb[b] + hy * sinb[b], perp = -hx * sinb[b] + hy * cosb[b];
      const o = (l * B + b) * G + gi;
      lnS[o] = Math.log(Math.max(1e-30, (Math.abs(along) ** (2 / 3) + Math.abs(perp) ** (2 / 3)) ** 1.5));
      SG[o] = along >= 0 ? 1 : -1;
    }
  }
  // suffix maximum of lnS towards the leading side, to stop the backward walk once nothing ahead can matter
  const lnSmax = new Float32Array(LB * G);
  for (let lb = 0; lb < LB; lb++) { let mx = -Infinity; for (let gi = G - 1; gi >= 0; gi--) { const o = lb * G + gi; mx = Math.max(mx, lnS[o], gi + 1 < G ? lnS[o + 1] : -Infinity); lnSmax[o] = mx; } }
  // switching-field CDF of the log-normal hk, tabulated on z = ln(r / hk_med) / σ
  const FZ = 8, FN = 4096, Ftab = new Float64Array(FN + 2);
  for (let i = 0; i <= FN + 1; i++) Ftab[i] = normCdf(-FZ + 2 * FZ * i / FN);
  // erase head: its largest reach on each stratum (an AC erase leaves what it reaches demagnetised)
  const lnRerase = new Float64Array(LB), ge = p.gErase || 20e-6;
  for (let l = 0; l < L; l++) for (let b = 0; b < B; b++) {
    let mx = 0;
    for (let i = 0; i <= 600; i++) {
      const [hx, hy] = karlqvist(-2 * ge + 4 * ge * i / 600, ys[l], ge);
      const along = hx * cosb[b] + hy * sinb[b], perp = -hx * sinb[b] + hy * cosb[b];
      mx = Math.max(mx, (Math.abs(along) ** (2 / 3) + Math.abs(perp) ** (2 / 3)) ** 1.5);
    }
    lnRerase[l * B + b] = Math.log((p.eraseLevel || 8) * mx);
  }
  // particles per stratum (cell × layer × angle bin), from particle size and packing
  const vol = Math.PI / 4 * (p.pDiam * 1e-6) ** 2 * (p.pLen * 1e-6);
  const perCellLayer = p.packing / vol * p.track * DX * p.thick / L;
  const nStrat = perCellLayer / B;
  return { L, B, LB, DX, ys, th, cosb, sinb, step, zone, M, G, xmin, dxg, lnS, lnSmax, SG, nStrat, perCell: perCellLayer * L,
    Ftab, FZ, FN, lnHk: Math.log(p.hkMed), sigHk: p.sigHk, lnRerase,
    gpb: layerResponse(p, { L, ys }, 1000).reduce((a, v) => a + v, 0) };
}

// The record head's field over a flaw: the same tables, rebuilt with every layer an extra distance d from the gap
// (weaker and broader, so the shortest wavelengths and the bias near the surface suffer most). Same grid as the model.
export function fieldTableAt(p, m, d) {
  const { L, B, LB, G, xmin, dxg, cosb, sinb, ys } = m;
  const lnS = new Float32Array(LB * G), SG = new Int8Array(LB * G), lnSmax = new Float32Array(LB * G);
  for (let l = 0; l < L; l++) for (let gi = 0; gi < G; gi++) {
    const [hx, hy] = karlqvist(xmin + gi * dxg, ys[l] + d, p.gRec);
    for (let b = 0; b < B; b++) {
      const along = hx * cosb[b] + hy * sinb[b], perp = -hx * sinb[b] + hy * cosb[b], o = (l * B + b) * G + gi;
      lnS[o] = Math.log(Math.max(1e-30, (Math.abs(along) ** (2 / 3) + Math.abs(perp) ** (2 / 3)) ** 1.5));
      SG[o] = along >= 0 ? 1 : -1;
    }
  }
  for (let lb = 0; lb < LB; lb++) { let mx = -Infinity; for (let gi = G - 1; gi >= 0; gi--) { const o = lb * G + gi; mx = Math.max(mx, lnS[o], gi + 1 < G ? lnS[o + 1] : -Infinity); lnSmax[o] = mx; } }
  return { lnS, lnSmax, SG };
}
// cached at spacings 1.4× apart from 0.05 µm; a cell's field is interpolated (in log spacing) between the two around it
function flawLevel(p, m, q) {
  const cache = m.flawCache || (m.flawCache = new Map());
  let t = cache.get(q);
  if (t) { cache.delete(q); cache.set(q, t); return t; }
  t = fieldTableAt(p, m, 0.05e-6 * 1.4 ** q);
  cache.set(q, t); if (cache.size > 12) cache.delete(cache.keys().next().value);
  return t;
}
function flawTables(p, m, d) {
  const u = Math.max(0, Math.log(d / 0.05e-6) / Math.log(1.4)), q = Math.floor(u);
  return { a: flawLevel(p, m, q), b: flawLevel(p, m, q + 1), w: u - q };
}

// ---------------------------------------------------------------- recording
// a: head current (audio-rate) for global samples aStart … aStart+a.length-1; samples outside [0, nTotal) read 0.
// Records cells j0 … j0+count-1 and returns their magnetisation along the tape, per layer (Float32Array count×L).
// Optional vis: decimated copy for drawing.
// The forward stack (pop reaches ≤ the new one, push, merge equal signs) is equivalent to reading the passage
// backwards: a particle ends in the sign of the LAST step whose reach covers its hk. Walking the steps from the
// trailing edge back, each new running maximum of the reach fixes the particles between the old and new maximum;
// once the maximum passes the top of the hk distribution, every particle is fixed and the walk stops.
export function recordCells(m, p, a, aStart, nTotal, j0, count, seed = 1) {
  const { L, B, LB, M, G, xmin, dxg, lnS, lnSmax, SG, cosb, Ftab, FZ, FN, lnHk, sigHk } = m;
  const out = new Float32Array(count * L);
  const rand = mulberry32(seed * 2654435761 + j0), gauss = gaussian(rand);
  const V = p.V, F = p.fBias, twoF = 2 * F, bias = p.bias, zoneT = m.zone / V;
  const nEff = m.nStrat / Math.max(1, p.clump), mod = p.modNoise, alen = a.length;
  const cos2 = cosb.map(c => c * c);
  const lnI = new Float64Array(M), lnIpre = new Float64Array(M), sgI = new Int8Array(M), gix = new Int32Array(M), gfx = new Float64Array(M);
  const zs = FN / (2 * FZ), lnTop = lnHk + (FZ - 0.01) * sigHk;   // reach beyond which every particle has switched
  const mmB = new Float64Array(LB), vB = new Float64Array(LB);
  // Sub-cells: one, or a pair half a bias wavelength apart. The residual bias pattern left on the tape (wavelength
  // V/fBias, far too short for the playback head) changes sign over half a bias wavelength, so the pair's average
  // removes it instead of letting the one-point-per-cell sampling alias it into the audio band.
  const subs = p.biasPair === false ? [0] : [0, 0.5 / F], ns = subs.length;
  for (let c = 0; c < count; c++) {
    const j = j0 + c;
    const tc0 = j / FS + (p.jitter ? (rand() - 0.5) / FS : 0) - (ns > 1 ? 0.25 / F : 0);
    mmB.fill(0); vB.fill(0);
    for (let si = 0; si < ns; si++) {
      const tc = tc0 + subs[si];
      const kFirst = Math.ceil(twoF * (tc - zoneT) - 0.5);
      for (let s = 0; s < M; s++) {
        const k = kFirst + s, tk = (0.25 + 0.5 * k) / F;
        const gpos = tk * FS; let au = 0;
        if (gpos >= 0 && gpos <= nTotal - 1) {
          const i0 = Math.floor(gpos), fr = gpos - i0, li = i0 - aStart;
          const v0 = li >= 0 && li < alen ? a[li] : 0, v1 = li + 1 >= 0 && li + 1 < alen ? a[li + 1] : 0;
          au = v0 + fr * (v1 - v0);
        }
        const I = au + ((k & 1) ? -bias : bias);
        lnI[s] = I === 0 ? -Infinity : Math.log(Math.abs(I)); sgI[s] = I >= 0 ? 1 : -1;
        const gp = (V * (tc - tk) - xmin) / dxg;
        let gi = Math.floor(gp); if (gi < 0) gi = 0; else if (gi > G - 2) gi = G - 2;
        gix[s] = gi; gfx[s] = gp - gi;
        lnIpre[s] = s > 0 ? Math.max(lnIpre[s - 1], lnI[s]) : lnI[s];
      }
      for (let lb = 0; lb < LB; lb++) {
        const row = lb * G;
        let rmax = -Infinity, Fprev = 0, mm = 0;
        for (let s = M - 1; s >= 0; s--) {
          const o = row + gix[s], l0 = lnS[o], gf = gfx[s];
          const lnr = lnI[s] + l0 + gf * (lnS[o + 1] - l0);
          if (lnr <= rmax) { if (lnIpre[s] + lnSmax[o] <= rmax) break; continue; }
          const z = (lnr - lnHk) / sigHk;
          let Fi;
          if (z <= -FZ) Fi = 0; else if (z >= FZ) Fi = 1;
          else { const u = (z + FZ) * zs, iu = u | 0; Fi = Ftab[iu] + (u - iu) * (Ftab[iu + 1] - Ftab[iu]); }
          mm += sgI[s] * SG[o + (gf < 0.5 ? 0 : 1)] * (Fi - Fprev);
          Fprev = Fi; rmax = lnr;
          if (lnr >= lnTop) break;
        }
        mmB[lb] += mm / ns;
        vB[lb] += ((1 - mm * mm) + mod * mm * mm) / ns;
      }
    }
    for (let l = 0; l < L; l++) {
      let mx = 0, vx = 0;
      for (let b = 0; b < B; b++) { mx += cosb[b] * mmB[l * B + b]; vx += cos2[b] * vB[l * B + b]; }
      let v = mx / B;
      if (p.noise) v += Math.sqrt(vx / nEff) / B * gauss();
      out[c * L + l] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------- playback (reciprocity) and equalisers
// Zero-phase response of each layer as read by the playback head, times the playback loss EQ.
export function layerResponse(p, m, f) {
  const fk = f < 1e-3 ? 1e-3 : f, k = 2 * Math.PI * fk / p.V;
  let head = sinc(p.gPb * fk / p.V);
  if (p.headLen > 0) head -= sinc(p.headLen * fk / p.V);   // pole-end "wide gap": long wavelengths read zero
  else head = Math.abs(head) * (fk / p.lowCut) ** 2 / Math.sqrt(1 + (fk / p.lowCut) ** 4);
  const az = p.azimuthMin ? Math.abs(sinc(p.track * Math.tan(p.azimuthMin / 60 * Math.PI / 180) * fk / p.V)) : 1;
  // loss make-up: 'record' (a real deck: playback corrects only its own head gap; thickness and recording losses are
  // made up by the record EQ, so they cost headroom, not noise) or 'playback' (the prototype: the playback EQ makes up
  // spacing, gap and thickness loss, which also lifts the deep layers' noise)
  const nominal = p.eqMode === 'playback'
    ? Math.exp(-k * p.dPb) * Math.abs(sinc(p.gPb * fk / p.V)) * (1 - Math.exp(-k * p.thick)) / (k * p.thick)
    : Math.max(0, sinc(p.gPb * fk / p.V)) || 1e-9;
  const eq = Math.min(1 / nominal, 10 ** (p.maxEqDb / 20));
  const res = new Float64Array(m.L);
  for (let l = 0; l < m.L; l++) res[l] = Math.exp(-k * (m.ys[l] - p.dRec + p.dPb)) * head * az * eq * p.mr / m.L;
  return res;
}
// Linear-phase FIR per layer (length n, delay n/2), returned as spectra at size nfft for overlap-add.
export function layerFilterSpectra(p, m, n, nfft) {
  const out = [];
  const H = []; for (let i = 0; i <= n / 2; i++) H.push(layerResponse(p, m, i * FS / n));
  for (let l = 0; l < m.L; l++) {
    const re = new Float64Array(n), im = new Float64Array(n);
    for (let i = 0; i <= n / 2; i++) { re[i] = H[i][l]; if (i > 0 && i < n / 2) re[n - i] = H[i][l]; }
    fft(re, im, true);
    const h = new Float64Array(nfft), hi = new Float64Array(nfft);
    for (let i = 0; i < n; i++) {
      const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / n);
      h[i] = re[(i - n / 2 + n) % n] / n * w;
    }
    fft(h, hi, false);
    out.push({ re: h, im: hi });
  }
  return out;
}
// Overlap-add one recorded chunk through the layer filters. Returns length count + n - 1, delayed by n/2.
export function playChunk(Mx, L, count, spectra, nfft) {
  const yr = new Float64Array(nfft), yi = new Float64Array(nfft);
  const xr = new Float64Array(nfft), xi = new Float64Array(nfft);
  for (let l = 0; l < L; l++) {
    xr.fill(0); xi.fill(0);
    for (let c = 0; c < count; c++) xr[c] = Mx[c * L + l];
    fft(xr, xi, false);
    const { re, im } = spectra[l];
    for (let i = 0; i < nfft; i++) { yr[i] += xr[i] * re[i] - xi[i] * im[i]; yi[i] += xr[i] * im[i] + xi[i] * re[i]; }
  }
  fft(yr, yi, true);
  const out = new Float32Array(nfft); for (let i = 0; i < nfft; i++) out[i] = yr[i] / nfft;
  return out;
}
// Whole-signal zero-phase playback (as the Python prototype): for short measurement signals.
export function playbackWhole(p, m, Mx, n) {
  const N = nextPow2(n + 4096), L = m.L;
  const yr = new Float64Array(N), yi = new Float64Array(N), xr = new Float64Array(N), xi = new Float64Array(N);
  const H = []; for (let i = 0; i <= N / 2; i++) H.push(layerResponse(p, m, i * FS / N));
  for (let l = 0; l < L; l++) {
    xr.fill(0); xi.fill(0);
    for (let c = 0; c < n; c++) xr[c] = Mx[c * L + l];
    fft(xr, xi, false);
    for (let i = 0; i < N; i++) { const h = H[i <= N / 2 ? i : N - i][l]; yr[i] += xr[i] * h; yi[i] += xi[i] * h; }
  }
  yr[0] = 0; yi[0] = 0;
  fft(yr, yi, true);
  const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = yr[i] / N;
  return y;
}

// First-order sections by the bilinear transform: H(s) = (b1 s + b0) / (a1 s + a0)
function bilinear1(b1, b0, a1, a0) {
  const K = 2 * FS, d = a1 * K + a0;
  return { b: [(b1 * K + b0) / d, (b0 - b1 * K) / d], a: (a0 - a1 * K) / d };
}
function run1(x, s) { const y = new Float32Array(x.length); let x1 = 0, y1 = 0; for (let i = 0; i < x.length; i++) { const v = s.b[0] * x[i] + s.b[1] * x1 - s.a * y1; x1 = x[i]; y1 = v; y[i] = v; } return y; }
// Record emphasis and its exact inverse on playback.
//  std: the tape flux follows the standard curve: HF rolled off at t1 (playback boosts it back, which lifts the
//  tape's hiss: the 120 µs vs 70 µs difference), LF lifted below t2 (capped at +20 dB).
//  shelf: camera pre-emphasis, (1 + sτ)/(1 + sτ/ratio) on record.
export function emphasisSections(e, inverse) {
  const secs = [];
  if (e.type === 'shelf') secs.push(inverse ? bilinear1(e.tau / e.ratio, 1, e.tau, 1) : bilinear1(e.tau, 1, e.tau / e.ratio, 1));
  if (e.type === 'std') {
    if (e.t1) { const R = 30; secs.push(inverse ? bilinear1(e.t1, 1, e.t1 / R, 1) : bilinear1(e.t1 / R, 1, e.t1, 1)); }
    if (e.t2) { const RL = 10; secs.push(inverse ? bilinear1(e.t2, 1 / RL, e.t2, 1) : bilinear1(e.t2, 1, e.t2, 1 / RL)); }
  }
  return secs;
}
export function applyEmphasis(x, e, inverse) { let y = x; for (const s of emphasisSections(e, inverse)) y = run1(y, s); return y === x ? Float32Array.from(x) : y; }
export function emphasisGain(e, f, inverse) {
  const w = 2 * Math.PI * f; let g = 1;
  if (e.type === 'shelf') g *= Math.hypot(1, w * e.tau) / Math.hypot(1, w * e.tau / e.ratio);
  if (e.type === 'std') {
    if (e.t1) g *= Math.hypot(1, w * e.t1 / 30) / Math.hypot(1, w * e.t1);
    if (e.t2) g *= Math.hypot(1, w * e.t2) / Math.hypot(0.1, w * e.t2);
  }
  return inverse ? 1 / g : g;
}
// Record amplifier's treble alignment: a peaking boost (RBJ), set during alignment.
export function applyPeak(x, f0, dB, Q = 0.5) {
  if (!dB) return x;
  const A = 10 ** (dB / 40), w = 2 * Math.PI * Math.min(f0, 0.45 * FS) / FS, al = Math.sin(w) / (2 * Q), cw = Math.cos(w);
  const a0 = 1 + al / A, b0 = (1 + al * A) / a0, b1 = -2 * cw / a0, b2 = (1 - al * A) / a0, a1 = -2 * cw / a0, a2 = (1 - al / A) / a0;
  const y = new Float32Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}
// Automatic level (camera / dictation): slow gain that pumps
export function agc(x, target = 0.25, attack = 0.010, release = 1.5, maxgain = 20) {
  let env = 1e-4, g = 1; const out = new Float32Array(x.length);
  const a = Math.exp(-1 / (attack * FS)), r = Math.exp(-1 / (release * FS)), k = 1 / (0.05 * FS);
  for (let i = 0; i < x.length; i++) {
    const v = Math.abs(x[i]);
    env = v > env ? a * env + (1 - a) * v : r * env + (1 - r) * v;
    const gt = Math.min(maxgain, target / Math.max(env, 1e-5));
    g += (gt - g) * k; out[i] = x[i] * g;
  }
  return out;
}
// Transport: wow and flutter as a speed deviation, applied by resampling (cubic).
export function transport(x, p, seed = 1) {
  const n = x.length, rand = mulberry32(seed + 77), gauss = gaussian(rand);
  const dv = new Float64Array(n);
  // random part: low-passed noise (~2–20 Hz)
  let lp1 = 0, lp2 = 0; const c1 = Math.exp(-2 * Math.PI * 20 / FS), c2 = Math.exp(-2 * Math.PI * 2 / FS);
  const rnd = new Float64Array(n); let rs = 0;
  for (let i = 0; i < n; i++) { lp1 = c1 * lp1 + (1 - c1) * gauss(); lp2 = c2 * lp2 + (1 - c2) * lp1; rnd[i] = lp1 - lp2; rs += rnd[i] * rnd[i]; }
  rs = Math.sqrt(rs / Math.max(1, n)) || 1;
  const ph1 = rand() * 6.28, ph2 = rand() * 6.28;
  if (p.super8Flutter) {
    for (let i = 0; i < n; i++) { const t = i / FS; dv[i] = 0.0022 * Math.sin(2 * Math.PI * 0.7 * t + 1.3) + 0.0007 * Math.sin(2 * Math.PI * 18 * t) + 0.0006 * rnd[i] / rs; }
  } else {
    const w = p.wrms / 100;   // weighted rms → components
    const fw = 0.55, ff = Math.max(4, Math.min(30, p.V / 0.0476 * 6));   // capstan-ish flutter rate
    for (let i = 0; i < n; i++) { const t = i / FS; dv[i] = w * (0.9 * Math.sin(2 * Math.PI * fw * t + ph1) + 0.6 * Math.sin(2 * Math.PI * ff * t + ph2) + 0.5 * rnd[i] / rs); }
  }
  const y = new Float32Array(n); let pos = 0;
  for (let i = 0; i < n; i++) {
    const i0 = Math.floor(pos), f = pos - i0;
    const xm = x[Math.max(0, i0 - 1)] || 0, x0 = x[i0] || 0, x1 = x[Math.min(n - 1, i0 + 1)] || 0, x2 = x[Math.min(n - 1, i0 + 2)] || 0;
    y[i] = x0 + 0.5 * f * (x1 - xm + f * (2 * xm - 5 * x0 + 4 * x1 - x2 + f * (3 * (x0 - x1) + x2 - xm)));
    pos += 1 + dv[i]; if (pos > n - 1) pos = n - 1;
  }
  return y;
}

// ---------------------------------------------------------------- record electronics (input → head current)
export function headCurrent(x, p, opts = {}) {
  let y = Float32Array.from(x);
  if (p.agc && opts.agc !== false) y = agc(y);
  if (opts.emphasis !== false) y = applyEmphasis(y, p.emph, false);
  if (opts.trim !== false) y = applyPeak(y, p.trimF, p.trimDb);
  const g = p.drive * 10 ** (p.levelDb / 20);
  for (let i = 0; i < y.length; i++) y[i] *= g;
  return y;
}

// ---------------------------------------------------------------- short renders and measurements
// Full chain on a short signal (single-threaded; whole-signal playback). Returns tape output before transport.
export function renderShort(p, m, x, opts = {}) {
  const a = opts.raw ? Float32Array.from(x, v => v * p.drive * 10 ** (p.levelDb / 20)) : headCurrent(x, p, opts);
  const Mx = recordCells(m, p, a, 0, a.length, 0, a.length, opts.seed || p.seed);
  let y = playbackWhole(p, m, Mx, a.length);
  if (!opts.raw && opts.emphasis !== false) y = applyEmphasis(y, p.emph, true);
  return y;
}
export function harmonics(y, f0, start, nh = 5) {
  // Hann-windowed DFT at each harmonic, amplitude-normalised (as numpy rfft on the segment, without scalloping)
  const seg = y.subarray(start), n = seg.length;
  const w = new Float64Array(n); let sw = 0;
  for (let i = 0; i < n; i++) { w[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)); sw += w[i]; }
  const amp = [];
  for (let k = 1; k <= nh; k++) {
    const f = f0 * k / FS;   // cycles per sample (exact; equals numpy's bin when the tone sits on one)
    if (f >= 0.5) { amp.push(0); continue; }
    let re = 0, im = 0;
    for (let i = 0; i < n; i++) { const v = seg[i] * w[i], ph = 2 * Math.PI * f * i; re += v * Math.cos(ph); im -= v * Math.sin(ph); }
    amp.push(Math.hypot(re, im) / (sw / 2));
  }
  const thd = Math.sqrt(amp.slice(1).reduce((s, v) => s + v * v, 0)) / amp[0];
  return { amp: amp[0], harm: amp, thd };
}
export function toneTest(p, m, f0, amp, opts = {}) {
  const dur = opts.dur || 0.06, n = Math.round(dur * FS);
  const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = amp * Math.sin(2 * Math.PI * f0 * i / FS);
  const y = renderShort(p, m, x, opts);
  return harmonics(y, f0, Math.round((opts.skip || 0.02) * FS));
}
// output noise (rms) from recording silence with bias on, plus its spectrum (dB per band)
export function noiseTest(p, m, opts = {}) {
  const n = Math.round((opts.dur || 0.5) * FS), x = new Float32Array(n);
  const y = renderShort({ ...p, agc: false }, m, x, opts);
  const s = y.subarray(Math.round(0.05 * FS), n - Math.round(0.05 * FS));
  let e = 0; for (const v of s) e += v * v;
  return { rms: Math.sqrt(e / s.length), y: s };
}

// ---------------------------------------------------------------- measurement helpers used by alignment
export function aWeight(f) {
  const f2 = f * f, ra = (12194 ** 2 * f2 * f2) / ((f2 + 20.6 ** 2) * Math.sqrt((f2 + 107.7 ** 2) * (f2 + 737.9 ** 2)) * (f2 + 12194 ** 2));
  return ra * 10 ** (2.0 / 20);
}
// rms of a signal over 20 Hz–20 kHz, unweighted and A-weighted, plus a smoothed spectrum (dB, per 1/6 octave)
export function bandRms(y) {
  const N = nextPow2(y.length), re = new Float64Array(N), im = new Float64Array(N);
  for (let i = 0; i < y.length; i++) re[i] = y[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (y.length - 1)));
  fft(re, im);
  const norm = 1 / (y.length * 0.375);   // Hann power normalisation
  let pu = 0, pa = 0; const spec = [];
  const bands = []; for (let f = 20; f <= 20000; f *= 2 ** (1 / 6)) bands.push(f);
  const bp = new Float64Array(bands.length), bc = new Float64Array(bands.length);
  for (let i = 1; i < N / 2; i++) {
    const f = i * FS / N; if (f < 20 || f > 20000) continue;
    const pw = 2 * (re[i] * re[i] + im[i] * im[i]) * norm / y.length;
    pu += pw; pa += pw * aWeight(f) ** 2;
    const bi = Math.min(bands.length - 1, Math.max(0, Math.round(Math.log2(f / 20) * 6)));
    bp[bi] += pw; bc[bi]++;
  }
  for (let i = 0; i < bands.length; i++) spec.push([bands[i], bc[i] ? 10 * Math.log10(bp[i] / bc[i] * (N / FS)) : null]);
  return { rms: Math.sqrt(pu), rmsA: Math.sqrt(pa), spec };
}
// Find the input amplitude (at the record input, before emphasis) for a given THD at f0 by bisection in log amplitude
export function findMOL(p, m, thd = 0.03, f0 = 1000) {
  let lo = 0.01, hi = 8;
  for (let it = 0; it < 18; it++) {
    const mid = Math.sqrt(lo * hi);
    const r = toneTest({ ...p, agc: false, noise: false, jitter: false }, m, f0, mid);
    if (r.thd > thd) hi = mid; else lo = mid;
  }
  return Math.sqrt(lo * hi);
}
// Small-signal response of the whole chain at f, relative to the input (dB)
export function responseDb(p, m, f, amp) {
  const r = toneTest({ ...p, agc: false, noise: false, jitter: false }, m, f, amp, { dur: f < 200 ? 0.2 : 0.06, skip: f < 200 ? 0.08 : 0.02 });
  return 20 * Math.log10(r.amp / amp);
}
// Alignment, as a technician does it. Bias by the overbias method: raise bias past the peak of the 1 kHz output
// until that output has fallen by overDb. Then set the record EQ's treble boost so fT comes back level with 1 kHz.
export function align(p, opts = {}) {
  const overDb = opts.overDb ?? 3, fT = opts.fT || 10000, amp = opts.amp || 0.05, fA = opts.fA || 10000;
  const q = { ...p, trimDb: 0, agc: false, noise: false, jitter: false };
  const m = buildModel(q);
  const out = b => responseDb({ ...q, bias: b }, m, fA, amp);
  const curve = []; let best = -1e9, bBest = 1;
  for (let b = 0.4; b <= 16; b *= 1.08) { const v = out(b); curve.push([b, v]); if (v > best) { best = v; bBest = b; } }
  let lo = bBest, hi = bBest * 4;
  for (let it = 0; it < 22; it++) { const mid = (lo + hi) / 2; if (out(mid) > best - overDb) lo = mid; else hi = mid; }
  q.bias = (lo + hi) / 2;
  const at = t => responseDb({ ...q, trimDb: t }, m, fT, amp) - responseDb({ ...q, trimDb: t }, m, 1000, amp);
  let tLo = -6, tHi = opts.maxTrim ?? 36;
  if (at(tHi) < 0) tLo = tHi; else for (let it = 0; it < 18; it++) { const mid = (tLo + tHi) / 2; if (at(mid) < 0) tLo = mid; else tHi = mid; }
  return { bias: q.bias, trimDb: (tLo + tHi) / 2, curve, peakBias: bBest };
}


// ---------------------------------------------------------------- the persistent tape
// A tape is its history of passes, oldest first:
//   { kind: 'rec', cell0, n, a, aStart, bias, fBias, phase, id }  record head: head current a (pass-local samples)
//   { kind: 'erase', cell0, n, id }                                erase head: demagnetises what it reaches
//   { kind: 'bulk', id }                                           bulk eraser: everything
// cell0 is the tape cell under the head at the pass's first sample. A particle's state is set by the LAST step, over the
// whole history, whose reach covers it: so each stratum is walked backwards through the newest pass, then the one before
// it, keeping one running maximum. Particles no pass ever reached keep the factory (bulk-erased) state. An erase head that
// saturates the coating ends the walk, so a fresh take costs about one pass; recording without erasing does not, and the
// old take survives where the new bias did not reach (deep layers, high switching fields).
// Noise and the position within each cell are fixed properties of each place on the tape (hashed from cell and tape seed):
// the binomial part is redrawn when a pass rewrites the cell, the density (modulation) part never changes.
export function hash32(a, b, c) {
  let h = Math.imul(a ^ 0x9E3779B9, 0x85EBCA6B) ^ Math.imul((b + 0x632BE5AB) | 0, 0xC2B2AE35) ^ Math.imul((c + 0x27D4EB2F) | 0, 0x165667B1);
  h ^= h >>> 16; h = Math.imul(h, 0x7FEB352D); h ^= h >>> 15; h = Math.imul(h, 0x846CA68B); h ^= h >>> 16;
  return h >>> 0;
}
const hashU = (a, b, c) => (hash32(a, b, c) + 0.5) / 4294967296;
const gaussH = (a, b, c) => Math.sqrt(-2 * Math.log(hashU(a, b, c))) * Math.cos(2 * Math.PI * hashU(a, b, c ^ 0x5bd1e995));

export function recordTape(m, p, passes, j0, count, tapeSeed = 1) {
  const { L, B, LB, M, G, xmin, dxg, lnS, lnSmax, SG, cosb, sinb, Ftab, FZ, FN, lnHk, sigHk, lnRerase } = m;
  const out = new Float32Array(count * L);
  const V = p.V, zoneT = m.zone / V, zoneCells = Math.ceil(zoneT * FS) + 3;
  const nEff = m.nStrat / Math.max(1, p.clump), mod = p.modNoise;
  const cos2 = cosb.map(c => c * c);
  const lnI = new Float64Array(M), lnIpre = new Float64Array(M), sgI = new Int8Array(M), gix = new Int32Array(M), gfx = new Float64Array(M);
  const zs = FN / (2 * FZ), lnTop = lnHk + (FZ - 0.01) * sigHk;
  const Fz = lnr => { const z = (lnr - lnHk) / sigHk; if (z <= -FZ) return 0; if (z >= FZ) return 1; const u = (z + FZ) * zs, iu = u | 0; return Ftab[iu] + (u - iu) * (Ftab[iu + 1] - Ftab[iu]); };
  const rmax = new Float64Array(LB), Fp = new Float64Array(LB), mm = new Float64Array(LB), done = new Uint8Array(LB), wt = new Float64Array(LB);

  const mB = new Float64Array(LB), vA = new Float64Array(LB);
  const ns = p.biasPair === false ? 1 : 2, hFloor = Math.exp(lnHk - 6.5 * sigHk);
  for (let c = 0; c < count; c++) {
    const j = j0 + c;
    const jit = p.jitter ? hashU(j, tapeSeed, 17) - 0.5 : 0;
    mB.fill(0); vA.fill(0);
    let key = 0;
    for (let si = 0; si < ns; si++) {
      rmax.fill(-Infinity); Fp.fill(0); mm.fill(0); done.fill(0); wt.fill(1);
      let remaining = LB;
      for (let pi = passes.length - 1; pi >= 0 && remaining > 0; pi--) {
        const ps = passes[pi];
        if (ps.kind === 'bulk') { remaining = 0; if (!key) key = ps.id; break; }
        if (j < ps.cell0 - zoneCells || j >= ps.cell0 + ps.n + zoneCells) continue;
        if (ps.kind === 'magnet') {
          // a magnet set down near the reel (or waved past): at each position along its path the static field reaches each
          // particle through its astroid and leaves it pointing along the field's component on its easy axis
          const g = (j / FS) * V / ps.step - ps.gStart;
          if (g < 0 || g >= ps.nl - 1) continue;
          const i0 = g | 0, fr = g - i0;
          for (let k = ps.K - 1; k >= 0 && remaining > 0; k--) {
            const o = k * ps.nl + i0;
            const hl = ps.hl[o] + fr * (ps.hl[o + 1] - ps.hl[o]), hd = ps.hd[o] + fr * (ps.hd[o + 1] - ps.hd[o]), ht = ps.ht[o] + fr * (ps.ht[o + 1] - ps.ht[o]);
            if (Math.hypot(hl, hd, ht) < hFloor) continue;
            if (!key) key = ps.id;
            for (let lb = 0; lb < LB; lb++) {
              if (done[lb]) continue;
              const b = lb % B, al = hl * cosb[b] + hd * sinb[b], pin = -hl * sinb[b] + hd * cosb[b], pe = Math.sqrt(pin * pin + ht * ht);
              const aa = Math.abs(al), S = ((aa > 0 ? Math.exp(Math.log(aa) * 2 / 3) : 0) + (pe > 0 ? Math.exp(Math.log(pe) * 2 / 3) : 0)) ** 1.5;
              if (S <= 0) continue;
              const lnr = Math.log(S);
              if (lnr <= rmax[lb]) continue;
              const Fi = Fz(lnr);
              mm[lb] += wt[lb] * (al >= 0 ? 1 : -1) * (Fi - Fp[lb]); Fp[lb] = Fi; rmax[lb] = lnr;
              if (lnr >= lnTop) { done[lb] = 1; remaining--; }
            }
          }
          continue;
        }
        if (ps.kind === 'shelf') {
          // a stretch on the shelf: a random fraction phi of the particles not yet claimed by a newer pass forgot their state and
          // lined up with the neighbouring wraps' field; the rest carry on back to whatever recorded them
          if (j < ps.cell0 || j >= ps.cell0 + ps.n) continue;
          const fi = j - ps.cell0 - ps.fStart, mp = fi >= 0 && fi < ps.f.length ? ps.f[fi] / m.gpb : 0;
          for (let lb = 0; lb < LB; lb++) { if (done[lb]) continue; mm[lb] += wt[lb] * ps.phi * mp * (1 - Fp[lb]); wt[lb] *= 1 - ps.phi; }
          continue;
        }
        if (ps.kind === 'erase') {
          if (j < ps.cell0 || j >= ps.cell0 + ps.n) continue;
          if (!key) key = ps.id;
          const off = ps.level ? Math.log(ps.level / (p.eraseLevel || 8)) : 0;   // this pass's erase head strength
          for (let lb = 0; lb < LB; lb++) {
            if (done[lb]) continue;
            const lnR = lnRerase[lb] + off;
            if (lnR > rmax[lb]) { Fp[lb] = Fz(lnR); rmax[lb] = lnR; if (lnR >= lnTop) { done[lb] = 1; remaining--; } }
          }
          continue;
        }
        // a record pass: the bias runs while the pass runs, so cells at its ends see a partial passage (punch in/out)
        const F = ps.fBias, twoF = 2 * F, tEnd = ps.n / FS, alen = ps.a.length;
        const tc = (j - ps.cell0 + jit) / FS - (ns > 1 ? 0.25 / F : 0) + si * 0.5 / F;
        const kFirst = Math.ceil(twoF * (tc - zoneT - ps.phase) - 0.5);
        let any = false;
        for (let s = 0; s < M; s++) {
          const k = kFirst + s, tk = (0.25 + 0.5 * k) / F + ps.phase;
          if (tk < 0 || tk > tEnd) { lnI[s] = -Infinity; sgI[s] = 1; }
          else {
            const gpos = tk * FS; let au = 0;
            if (gpos <= ps.n - 1) {
              const i0 = Math.floor(gpos), fr = gpos - i0, li = i0 - ps.aStart;
              const v0 = li >= 0 && li < alen ? ps.a[li] : 0, v1 = li + 1 >= 0 && li + 1 < alen ? ps.a[li + 1] : 0;
              au = v0 + fr * (v1 - v0);
            }
            const I = au + ((k & 1) ? -ps.bias : ps.bias);
            lnI[s] = I === 0 ? -Infinity : Math.log(Math.abs(I)); sgI[s] = I >= 0 ? 1 : -1;
            any = true;
          }
          const gp = (V * (tc - tk) - xmin) / dxg;
          let gi = Math.floor(gp); if (gi < 0) gi = 0; else if (gi > G - 2) gi = G - 2;
          gix[s] = gi; gfx[s] = gp - gi;
          lnIpre[s] = s > 0 ? Math.max(lnIpre[s - 1], lnI[s]) : lnI[s];
        }
        if (!any) continue;
        if (!key) key = ps.id;
        // a flaw under the record head during this pass: the tape rides up over it and settles back (a half-sine lift), and
        // these particles see the head's field as it is at that greater distance
        let dj = 0;
        if (ps.drops) for (const dr of ps.drops) if (j >= dr.c0 && j < dr.c1) dj = Math.max(dj, dr.d * Math.sin(Math.PI * (j - dr.c0 + 0.5) / (dr.c1 - dr.c0)));
        const ft = dj > 0.02e-6 ? flawTables(p, m, dj) : null;
        const tA = ft ? ft.a.lnS : lnS, tB = ft ? ft.b.lnS : lnS, wq = ft ? ft.w : 0;
        const mA = ft ? ft.a.lnSmax : lnSmax, mB2 = ft ? ft.b.lnSmax : lnSmax, tSG = ft ? (wq < 0.5 ? ft.a.SG : ft.b.SG) : SG;
        for (let lb = 0; lb < LB; lb++) {
          if (done[lb]) continue;
          const row = lb * G, w = wt[lb];
          let r = rmax[lb], F0 = Fp[lb], m0 = mm[lb];
          for (let s = M - 1; s >= 0; s--) {
            const o = row + gix[s], gf = gfx[s];
            const l0 = tA[o] + wq * (tB[o] - tA[o]), l1 = tA[o + 1] + wq * (tB[o + 1] - tA[o + 1]);
            const lnr = lnI[s] + l0 + gf * (l1 - l0);
            if (lnr <= r) { if (lnIpre[s] + Math.max(mA[o], mB2[o]) <= r) break; continue; }
            const Fi = Fz(lnr);
            m0 += w * sgI[s] * tSG[o + (gf < 0.5 ? 0 : 1)] * (Fi - F0);
            F0 = Fi; r = lnr;
            if (lnr >= lnTop) { done[lb] = 1; remaining--; break; }
          }
          rmax[lb] = r; Fp[lb] = F0; mm[lb] = m0;
        }
      }
      for (let lb = 0; lb < LB; lb++) { mB[lb] += mm[lb] / ns; vA[lb] += (1 - mm[lb] * mm[lb]) / ns; }
    }
    for (let l = 0; l < L; l++) {
      let mx = 0, va = 0, vb = 0;
      for (let b = 0; b < B; b++) { const lb = l * B + b; mx += cosb[b] * mB[lb]; va += cos2[b] * vA[lb]; vb += cos2[b] * mod * mB[lb] * mB[lb]; }
      let v = mx / B;
      if (p.noise) v += (Math.sqrt(va / nEff) * gaussH(j, l + 101 * key, tapeSeed) + Math.sqrt(vb / nEff) * gaussH(j, l, tapeSeed ^ 0x2545F491)) / B;
      out[c * L + l] = v;
    }
  }
  return out;
}

// ---------------------------------------------------------------- tape life: storage, wear, dropouts
// Print-through and self-erasure on the shelf. The smallest particles are thermally unstable: the fraction whose energy
// barrier (KV/kT, log-normal across particles) is crossed within storage time t (attempt rate 1e9 /s) slowly forget their
// recorded state and align with the field from the neighbouring wraps. That field reaches through the base film:
// (1 − e^(−k·coating)) · e^(−k·base), a band-pass peaking near λ ≈ 2π·base. Warmer storage lowers every barrier.
export function thermalFraction(p, seconds, tempC = 20) {
  if (!seconds) return 0;
  const lnft = Math.log(1e9 * seconds), beta = p.betaMed * 293 / (273 + tempC);
  return normCdf((Math.log(lnft) - Math.log(beta)) / p.betaSig);
}
function onePole(x, fc, high) {
  const a = Math.exp(-2 * Math.PI * fc / FS), y = new Float32Array(x.length); let s = 0;
  for (let i = 0; i < x.length; i++) { s = a * s + (1 - a) * x[i]; y[i] = high ? x[i] - s : s; }
  return y;
}
// The field of the neighbouring wraps at each place on the tape, expressed as the read-out it would leave if every particle
// followed it: band-pass through the base (one high-pass pole at the coating, two low-pass poles at the base), one wrap of
// the reel away on either side, the louder side depending on how the tape was wound. rewound: start of the take outermost.
export function printField(y, p, rewound = true) {
  const n = y.length, fH = p.V / (2 * Math.PI * p.thick), fL = p.V / (2 * Math.PI * p.base);
  let b = onePole(y, fH, true); b = onePole(onePole(b, fL, false), fL, false);
  const kp = Math.log(1 + p.thick / p.base) / p.thick, geo = (1 - Math.exp(-kp * p.thick)) * Math.exp(-kp * p.base);
  const g = p.printK * geo * 4, h = p.thick + p.base + 3e-6, out = new Float32Array(n);
  const pre = rewound ? 1 : 0.6, post = rewound ? 0.6 : 1;
  const at = t => { const i0 = Math.floor(t); if (i0 < 0 || i0 >= n - 1) return 0; const f = t - i0; return b[i0] + f * (b[i0 + 1] - b[i0]); };
  for (let i = 0; i < n; i++) {
    const x = i / FS * p.V;
    const r = rewound ? Math.sqrt(Math.max(p.hubR ** 2, p.reelR ** 2 - h * x / Math.PI)) : Math.sqrt(p.hubR ** 2 + h * x / Math.PI);
    const d = 2 * Math.PI * r / p.V * FS;
    out[i] = g * (pre * at(i + d) + post * at(i - d));
  }
  return out;
}
// Quick look without the tape history: the read-out after shelf time, applied directly.
export function shelf(y, p, storage, rewound = true) {
  let phi = 0; for (const s of storage) phi = 1 - (1 - phi) * (1 - thermalFraction(p, s.seconds, s.tempC));
  if (phi <= 0) return y;
  const f = printField(y, p, rewound), out = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) out[i] = y[i] * (1 - phi) + phi * f[i];
  return out;
}
// Defects fixed on the tape (and more of them with wear): bits of debris or shed oxide lift the tape off the head, a
// spacing loss e^(−k·d) for as long as the defect takes to pass. Positions come from the tape seed, so every playback
// hits the same ones.
export function defects(p, lengthM, wear, seed) {
  // the tape's own flaws, then the ones wear will add: drawn once at the densest wear we allow, each with a threshold,
  // so more plays add defects without moving the ones already there
  const MAXW = 50, list = [];
  for (const [rate, worn, sd] of [[p.defectsPerM, false, 3], [p.defectsPerM * MAXW, true, 11]]) {
    const rand = mulberry32(seed * 7 + sd), gauss = gaussian(rand);
    let x = 0;
    while (rate > 0) {
      x += -Math.log(1 - rand()) / rate;
      if (x >= lengthM) break;
      const u = rand(), len = 0.0006 * Math.exp(0.8 * gauss()), d = 0.8e-6 * Math.exp(0.7 * gauss());
      if (!worn || u * MAXW < wear) list.push({ x, len, d: d * (1 + 0.3 * Math.min(wear, MAXW)) });
    }
  }
  return list;
}
// Dust that happens to pass the record head during one take (gone again afterwards): only that take is affected.
export function dust(p, lengthM, seed) {
  const rand = mulberry32(seed * 13 + 5), gauss = gaussian(rand), list = [];
  let x = 0;
  while (p.dustPerM > 0) {
    x += -Math.log(1 - rand()) / p.dustPerM;
    if (x >= lengthM) break;
    list.push({ x, len: 0.0004 * Math.exp(0.7 * gauss()), d: 0.6e-6 * Math.exp(0.7 * gauss()) });
  }
  return list;
}
export function dropouts(y, p, list) {
  if (!list.length) return y;
  const out = Float32Array.from(y), n = y.length;
  for (const dft of list) {
    const c = Math.round(dft.x / p.V * FS), half = Math.max(8, Math.round(dft.len / p.V * FS / 2)), pad = 512;
    const s0 = c - half - pad, N = nextPow2(2 * (half + pad));
    if (s0 + N < 0 || s0 >= n) continue;
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let i = 0; i < N; i++) { const k = s0 + i; re[i] = k >= 0 && k < n ? y[k] : 0; }
    fft(re, im);
    for (let i = 0; i < N; i++) { const f = (i <= N / 2 ? i : N - i) * FS / N, g = Math.exp(-2 * Math.PI * f / p.V * dft.d); re[i] *= g; im[i] *= g; }
    fft(re, im, true);
    for (let i = 0; i < N; i++) {
      const k = s0 + i; if (k < 0 || k >= n) continue;
      const u = Math.abs(i - (half + pad)) / half, w = u < 1 ? 1 : u < 1 + pad / half ? 0.5 + 0.5 * Math.cos(Math.PI * (u - 1) * half / pad) : 0;
      out[k] = out[k] * (1 - w) + (re[i] / N) * w;
    }
  }
  return out;
}
