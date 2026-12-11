// A permanent magnet near the tape. Its field is computed exactly for uniformly magnetised blocks (as magnetic surface
// charge on the two pole faces, integrated in closed form), and more complicated magnets are sums of blocks. The tape's
// path through that field comes from how it is wound: every wrap of the pack passes under the magnet at its own distance.
const MU0 = 4e-7 * Math.PI;
export const HK_FERRIC = 40e3;   // A/m: the median switching field the model's unit stands for (γ-Fe₂O₃)

// H (A/m) at (x,y,z) from a rectangle [x1,x2]×[y1,y2] at height zc carrying magnetic surface charge sigma (A/m)
function rectH(sigma, x1, x2, y1, y2, zc, x, y, z, out) {
  const w = z - zc;
  let hx = 0, hy = 0, hz = 0;
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const u = x - (i ? x2 : x1), v = y - (j ? y2 : y1), R = Math.sqrt(u * u + v * v + w * w) || 1e-30, s = (i ^ j) ? -1 : 1;
    hx += s * -Math.log(Math.max(1e-30, v + R));
    hy += s * -Math.log(Math.max(1e-30, u + R));
    hz += s * Math.atan2(u * v, w * R);
  }
  const k = sigma / (4 * Math.PI);
  out[0] += k * hx; out[1] += k * hy; out[2] += k * hz;
}
// a block magnetised along ±z: Br (tesla, sign = direction), centre (cx, cy, cz), size (sx, sy, sz), all in metres
export function blockH(b, x, y, z, out) {
  const M = b.Br / MU0, x1 = b.cx - b.sx / 2, x2 = b.cx + b.sx / 2, y1 = b.cy - b.sy / 2, y2 = b.cy + b.sy / 2;
  rectH(M, x1, x2, y1, y2, b.cz + b.sz / 2, x, y, z, out);
  rectH(-M, x1, x2, y1, y2, b.cz - b.sz / 2, x, y, z, out);
}
export function magnetH(blocks, x, y, z) { const out = [0, 0, 0]; for (const b of blocks) blockH(b, x, y, z, out); return out; }

// magnets, as blocks in their own frame (bottom face at z = 0, centred on x = y = 0); sizes in mm, remanence in tesla
const mm = 1e-3;
const blk = (sx, sy, sz, Br, cx = 0, cy = 0) => ({ sx: sx * mm, sy: sy * mm, sz: sz * mm, Br, cx: cx * mm, cy: cy * mm, cz: sz * mm / 2 });
export const MAGNETS = {
  fridge: { name: 'Fridge magnet', note: 'a flexible sheet whose poles alternate in 2 mm stripes, so its field dies within a few millimetres',
    blocks: () => Array.from({ length: 25 }, (_, i) => blk(2, 50, 0.8, i % 2 ? -0.25 : 0.25, -24 + 2 * i, 0)) },
  screwdriver: { name: 'Magnetised screwdriver', note: 'a weakly magnetised steel tip, 4 mm across',
    blocks: () => [blk(4, 4, 30, 0.05)] },
  speaker: { name: 'Speaker magnet', note: 'a ferrite ring 60 mm across, from a loudspeaker',
    blocks: () => [blk(60, 60, 12, 0.38), blk(30, 30, 12, -0.38)] },
  neodisc: { name: 'Small neodymium magnet', note: 'a 10 mm neodymium disc (as a block), 3 mm thick',
    blocks: () => [blk(10, 10, 3, 1.3)] },
  neoblock: { name: 'Big neodymium magnet', note: 'a 20 × 10 × 5 mm neodymium block',
    blocks: () => [blk(20, 10, 5, 1.32)] },
};
export function placed(kind, x, y, z) {
  return MAGNETS[kind].blocks().map(b => ({ ...b, cx: b.cx + x, cy: b.cy + y, cz: b.cz + z }));
}

// Where each stretch of the take sits in the wound pack: radius and angle, for a pack wound with the start of the take
// outermost (rewound) or innermost (tails out). x in metres along the take.
export function packPosition(p, x, rewound) {
  const h = p.thick + p.base + 3e-6;
  if (rewound) { const r = Math.sqrt(Math.max(p.hubR ** 2, p.reelR ** 2 - h * x / Math.PI)); return { r, phi: 2 * Math.PI / h * (p.reelR - r) }; }
  const r = Math.sqrt(p.hubR ** 2 + h * x / Math.PI); return { r, phi: 2 * Math.PI / h * (r - p.hubR) };
}
// The field along the take, every `step` metres of tape, for each position of the magnet along its path, in units of
// the ferric median switching field: longitudinal (along the tape), normal (through the coating) and across the width.
// The magnet rests on the cassette shell or reel flange over the outer part of the pack, `dist` above it.
export function fieldAlongTape(p, geo, kind, dist, track, lengthM, rewound, path = 'place', step = 1e-4) {
  const zFace = geo.tapeW / 2 + geo.faceGap + dist, X0 = p.reelR - 5e-3;
  const K = path === 'wave' ? 24 : 1, n = Math.ceil(lengthM / step) + 1;
  const hl = new Float32Array(K * n), hd = new Float32Array(K * n), ht = new Float32Array(K * n);
  const zt = geo.trackZ[Math.min(track, geo.trackZ.length - 1)];
  let peak = 0;
  for (let k = 0; k < K; k++) {
    const Y0 = K === 1 ? 0 : -0.08 + 0.16 * k / (K - 1);   // waved straight across the face
    const blocks = placed(kind, X0, Y0, zFace);
    for (let i = 0; i < n; i++) {
      const { r, phi } = packPosition(p, i * step, rewound), c = Math.cos(phi), s = Math.sin(phi);
      const [Hx, Hy, Hz] = magnetH(blocks, r * c, r * s, zt);
      const o = k * n + i;
      hl[o] = (-s * Hx + c * Hy) / HK_FERRIC; hd[o] = (c * Hx + s * Hy) / HK_FERRIC; ht[o] = Hz / HK_FERRIC;
      peak = Math.max(peak, Math.hypot(hl[o], hd[o], ht[o]));
    }
  }
  return { K, n, step, hl, hd, ht, peak };
}
