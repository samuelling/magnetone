import * as T from '../js/tape-core.js';
for (const id of ['cass1', 'reel15', 'super8']) for (const [L, B] of [[8, 8], [6, 6], [4, 6]]) {
  const p = T.defaultParams(T.formatById(id), { layers: L, bins: B });
  const m = T.buildModel(p);
  const n = 24000, x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = 0.5 * Math.sin(2 * Math.PI * 440 * i / T.FS);
  const a = T.headCurrent(x, p);
  const t0 = performance.now(); T.recordCells(m, p, a, 0, n, 0, n, 1); const dt = (performance.now() - t0) / 1000;
  console.log(id, `${L}x${B}`, 'steps/cell', m.M, 'particles/cell', m.perCell.toExponential(2), `${(dt / 0.5).toFixed(2)} s per audio s`);
}
