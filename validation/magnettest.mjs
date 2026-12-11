// The closed-form block field against a brute-force sum of point dipoles, near and far.
import * as G from '../js/magnet.js';
const MU0 = 4e-7 * Math.PI;
const b = { sx: 10e-3, sy: 6e-3, sz: 4e-3, Br: 1.2, cx: 0, cy: 0, cz: 2e-3 };
function dipoles(x, y, z, N = 40) {
  const M = b.Br / MU0, dV = (b.sx * b.sy * b.sz) / N ** 3, out = [0, 0, 0];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) for (let k = 0; k < N; k++) {
    const px = b.cx - b.sx / 2 + (i + 0.5) * b.sx / N, py = b.cy - b.sy / 2 + (j + 0.5) * b.sy / N, pz = b.cz - b.sz / 2 + (k + 0.5) * b.sz / N;
    const rx = x - px, ry = y - py, rz = z - pz, r2 = rx * rx + ry * ry + rz * rz, r = Math.sqrt(r2), m = M * dV, mr = m * rz / r;
    const f = 1 / (4 * Math.PI * r2 * r);
    out[0] += f * (3 * mr * rx / r - 0); out[1] += f * (3 * mr * ry / r); out[2] += f * (3 * mr * rz / r - m);
  }
  return out;
}
for (const [x, y, z] of [[0, 0, -2e-3], [4e-3, 1e-3, -1.5e-3], [7e-3, -5e-3, -3e-3], [0, 0, -20e-3], [15e-3, 8e-3, 10e-3]]) {
  const a = G.magnetH([b], x, y, z), d = dipoles(x, y, z);
  console.log(`(${[x, y, z].map(v => (v * 1e3).toFixed(1)).join(', ')}) mm  exact ${a.map(v => (v / 1e3).toFixed(2)).join(' ')}  dipoles ${d.map(v => (v / 1e3).toFixed(2)).join(' ')} kA/m`);
}
