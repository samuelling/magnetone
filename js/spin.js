// Reference physics for the particle model, run in the workshop.
//
// 1. Spin dynamics. One single-domain particle integrated with the Landau–Lifshitz–Gilbert equation (uniaxial anisotropy,
//    Gilbert damping, optional thermal field): the time-resolved picture that the engine's switching rule (the
//    Stoner–Wohlfarth astroid) is the slow limit of. A particle's moment precesses in about a tenth of a nanosecond; a place
//    on a cassette spends about a quarter of a millisecond passing the head, so integrating this through a real recording
//    would take about 10⁹ steps per particle per sample. It is used here to check the rule, not to record.
// 2. Discrete particles. A few thousand individual particles (own switching field, axis in 3-D, neighbours' field, energy
//    barrier) taken forward through the bias passage one turning point at a time, in the slow limit of LLG: the moment sits
//    in its energy minimum and flips when the minimum vanishes, or, with thermal activation on, by hopping the barrier
//    (Néel–Brown). Compared with the engine's exact population formula.
import { mulberry32, gaussian, karlqvist, buildModel, steadyResponse, FS } from './tape-core.js';

// units: field in units of the anisotropy field Hk; time in 1/(γ μ0 Hk)
export const TIME_UNIT_S = 1 / (1.76e11 * 4e-7 * Math.PI * 40e3);   // Hk = 40 kA/m: about 0.11 ns

export const astroid = psi => (Math.cos(psi) ** (2 / 3) + Math.sin(psi) ** (2 / 3)) ** -1.5;

// one run: m starts along +x (the easy axis); the field, at angle psi from −x, ramps up, holds, switches off; the moment
// then relaxes. Returns true if it ends in the −x well.
export function llgRun({ psi, h, alpha, ramp, hold, beta = 0, dt = 0.05, seed = 1 }) {
  const g = beta > 0 ? gaussian(mulberry32(seed)) : null, sth = beta > 0 ? Math.sqrt(alpha / (beta * dt)) : 0;
  const hx0 = -Math.cos(psi), hy0 = Math.sin(psi), c = 1 / (1 + alpha * alpha);
  let mx = Math.cos(0.01), my = Math.sin(0.01), mz = 0;
  const relax = Math.min(400, 12 / alpha), total = ramp + hold + relax, n = Math.ceil(total / dt);
  const f = (x, y, z, ax, ay, az) => {
    const ex = x + ax, ey = ay, ez = az;                       // anisotropy field (m·ê)ê plus the applied (and thermal) field
    const tx = y * ez - z * ey, ty = z * ex - x * ez, tz = x * ey - y * ex;          // m × h
    const ux = y * tz - z * ty, uy = z * tx - x * tz, uz = x * ty - y * tx;          // m × (m × h)
    return [-c * (tx + alpha * ux), -c * (ty + alpha * uy), -c * (tz + alpha * uz)];
  };
  for (let i = 0; i < n; i++) {
    const t = i * dt, amp = t < ramp ? h * t / ramp : t < ramp + hold ? h : 0;
    let ax = amp * hx0, ay = amp * hy0, az = 0;
    if (g) { ax += sth * g(); ay += sth * g(); az += sth * g(); }
    const [k1x, k1y, k1z] = f(mx, my, mz, ax, ay, az);
    const [k2x, k2y, k2z] = f(mx + dt * k1x, my + dt * k1y, mz + dt * k1z, ax, ay, az);
    mx += 0.5 * dt * (k1x + k2x); my += 0.5 * dt * (k1y + k2y); mz += 0.5 * dt * (k1z + k2z);
    const r = 1 / Math.hypot(mx, my, mz); mx *= r; my *= r; mz *= r;
  }
  return mx < 0;
}
// smallest field that switches the particle (bisection); with a thermal field, the field at which half of `runs` switch
export function switchingField(o) {
  let lo = 0, hi = 1.3; const runs = o.beta > 0 ? (o.runs || 24) : 1;
  for (let it = 0; it < (o.iters || 12); it++) {
    const mid = 0.5 * (lo + hi); let k = 0;
    for (let r = 0; r < runs; r++) if (llgRun({ ...o, h: mid, seed: 1 + r + 977 * it })) k++;
    if (2 * k >= runs) hi = mid; else lo = mid;
  }
  return 0.5 * (lo + hi);
}
// the switching rule: astroid against LLG for a slow ramp and for a fast pulse with light damping
export function spinRule() {
  const angles = [2, 8, 15, 22.5, 30, 37.5, 45, 52.5, 60, 67.5, 75, 82, 88];
  const line = []; for (let a = 0.5; a <= 89.5; a += 1) line.push([a, astroid(a * Math.PI / 180)]);
  const slow = angles.map(a => [a, switchingField({ psi: a * Math.PI / 180, alpha: 0.5, ramp: 300, hold: 40 })]);
  const fast = angles.map(a => [a, switchingField({ psi: a * Math.PI / 180, alpha: 0.05, ramp: 1, hold: 60 })]);
  return { line, slow, fast, unitNs: TIME_UNIT_S * 1e9 };
}
// Néel–Brown: the field that switches half the particles within time t, for an energy barrier KV/kT = beta
export const sharrock = (t, beta, h0, f0 = 1e9, n = 1.5) => { const x = Math.log(Math.max(1.0001, f0 * t / Math.LN2)) / beta; return x >= 1 ? 0 : h0 * (1 - x ** (1 / n)); };
export function spinTime(p) {
  const beta = p.betaMed || 70, psi = 15 * Math.PI / 180, h0 = astroid(psi), curve = [];
  for (let lt = -9.5; lt <= 9; lt += 0.25) curve.push([lt, sharrock(10 ** lt, beta, h0)]);
  const pts = [];
  for (const hold of [20, 200, 1500]) pts.push([Math.log10(hold * TIME_UNIT_S), switchingField({ psi, alpha: 0.3, ramp: 5, hold, beta, runs: 20, iters: 8 })]);
  return { curve, pts, h0, beta, marks: [[Math.log10(0.5 / p.fBias), 'half a bias cycle'], [Math.log10(86400), 'a day'], [Math.log10(3.15e8), '10 years']] };
}

// ---------------------------------------------------------------- discrete particles through the bias passage
// One place on the tape, one layer: N particles through the same bias turning points the engine walks, with a steady field h0
// along the tape (the signal), forwards in time. rule: 'model' (the engine's rule: a + step sets + if its reach ≥ hk − h′,
// a − step sets − if its reach ≥ hk + h′), 'vector' (the neighbours' field h′ added to the applied field as a vector along
// the particle's axis, then the astroid), or 'thermal' (the model rule with Néel–Brown hops over the remaining barrier).
export function particleMC(p, m, { layer, h0, N = 3000, rule = 'model', seed = 7 }) {
  const rand = mulberry32(seed), gauss = gaussian(rand), F = p.fBias, V = p.V, y = m.ys[layer], sig = p.sigTh * Math.PI / 180;
  const sP = Math.max(1e-4, (p.sigInt ?? 0.2) * p.hkMed), dtEff = 0.2 * 0.5 / F, f0 = 1e9;
  const ex = new Float64Array(N), ey = new Float64Array(N), ez = new Float64Array(N), hk = new Float64Array(N), hi = new Float64Array(N), bt = new Float64Array(N), st = new Int8Array(N);
  for (let i = 0; i < N; i++) {
    const th = sig * Math.sqrt(-2 * Math.log(1 - rand())), ph = 2 * Math.PI * rand();
    ex[i] = Math.cos(th); ey[i] = Math.sin(th) * Math.cos(ph); ez[i] = Math.sin(th) * Math.sin(ph);
    hk[i] = p.hkMed * Math.exp(p.sigHk * gauss()); hi[i] = sP * gauss(); bt[i] = (p.betaMed || 70) * Math.exp((p.betaSig || 0.45) * gauss());
  }
  const zoneT = m.zone / V, twoF = 2 * F; let sum = 0;
  for (let si = 0; si < 2; si++) {
    for (let i = 0; i < N; i++) st[i] = rand() < 0.5 ? 1 : -1;
    const tc = 2048 / FS - 0.25 / F + si * 0.5 / F, kFirst = Math.ceil(twoF * (tc - zoneT) - 0.5);
    for (let s = 0; s < m.M; s++) {
      const k = kFirst + s, tk = (0.25 + 0.5 * k) / F, I = (k & 1) ? -p.bias : p.bias;
      const [kx, ky] = karlqvist(V * (tc - tk), y, p.gRec), hx = I * kx + h0, hy = I * ky, h2 = hx * hx + hy * hy;
      for (let i = 0; i < N; i++) {
        let along = hx * ex[i] + hy * ey[i], q2 = h2;
        if (rule === 'vector') { q2 = h2 + 2 * hi[i] * along + hi[i] * hi[i]; along += hi[i]; }
        const perp2 = Math.max(0, q2 - along * along), xx = Math.cbrt(along * along) + Math.cbrt(perp2), S = xx * Math.sqrt(xx), sg = along >= 0 ? 1 : -1;
        if (sg === st[i]) continue;
        const reach = rule === 'vector' ? S : S + sg * hi[i];
        if (rule === 'thermal') {
          const kap = 1 - (Math.log(f0 * dtEff / Math.LN2) / bt[i]) ** (2 / 3), hk0 = hk[i] / Math.max(0.05, kap), x = reach / hk0;
          if (x >= 1 || (x > 0 && rand() < 1 - Math.exp(-f0 * dtEff * Math.exp(-bt[i] * (1 - x) ** 1.5)))) st[i] = sg;
        } else if (reach >= hk[i]) st[i] = sg;
      }
    }
    for (let i = 0; i < N; i++) sum += st[i] * ex[i];
  }
  return sum / (2 * N);
}
// the engine's population formula against the particles, one layer in the middle of the coating
export function particleCheck(p0) {
  const p = { ...p0, depth: 'deep', layers: Math.min(6, p0.layers), bins: Math.max(4, Math.min(8, p0.bins)), azBins: 4, noise: false, jitter: false };
  const m = buildModel(p), layer = Math.min(m.L - 1, 1), hs = [];
  for (let h = -0.5; h <= 0.5001; h += 0.0625) hs.push(+h.toFixed(4));
  const model = hs.map(h => [h, steadyResponse(m, p, h)[layer]]);
  const pn = { ...p, sigInt: 0 }, mn = buildModel(pn), alone = [];
  for (let h = -0.2; h <= 0.2001; h += 0.0125) alone.push([h, steadyResponse(mn, pn, h)[layer]]);
  const mc = rule => hs.map((h, i) => [h, particleMC(p, m, { layer, h0: h, rule, seed: 11 + i })]);
  return { model, alone, mc: mc('model'), vector: mc('vector'), thermal: mc('thermal'), depthUm: m.ys[layer] * 1e6, N: 3000 };
}
