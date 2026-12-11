// The disk computer's two disks, headless: a formatted track through the particle engine and the read chain.
import * as D from '../js/disk-core.js';
import * as G from '../js/dm/gcr.js';
import { Disk } from '../js/machine/floppy.js';
export const pool = { n: 1, run(msg) { return Promise.resolve({ e: D.renderE(msg.p, msg.t, msg.passes, msg.i0, msg.count, msg.seed, msg.flaws) }); } };
const rand = D.mulberry32(7);
export async function trial(p, i, eps = 0, opts = {}) {
  const disk = new Disk({ label: 't', p }); disk.tracks.forEach(tr => { tr.flaws = []; });
  const n = p.secOf[i], N = p.ncOf[i], src = s => Uint8Array.from({ length: p.secSize }, (_, k) => (k * 7 + s * 31 + i) & 255);
  const bw = p.kind === '525' ? G.track525(i, src) : G.track35(i, n, src), bits = bw.length;
  const c0 = opts.c0 || 123456; disk.addWrite(i, D.writePass(G.fullTurn(bw, N, eps), c0, eps, 1, c0 + N));
  const t0 = Date.now(); await disk.ensure(pool, i, 0); const ms = Date.now() - t0;
  const W = N + Math.round(N / n * 1.3), win = disk.window(i, 0, W), pulses = D.detectPulses(win, 0, opts.rp || p, rand, []);
  const { nib, pos, long } = G.readBytes(pulses, eps), secs = (p.kind === '525' ? G.find525 : G.find35)(nib, pos);
  const good = new Set(); for (const s of secs) if (s.idOk && s.dataOk && s.data.every((v, k) => v === src(s.sector)[k])) good.add(s.sector);
  let pk = []; for (let k = 1; k < win.length - 1; k++) if (Math.abs(win[k]) > 0.1 && Math.abs(win[k]) >= Math.abs(win[k - 1]) && Math.abs(win[k]) > Math.abs(win[k + 1])) pk.push(Math.abs(win[k]));
  pk.sort((a, b) => a - b); const q = f => pk[Math.floor(f * (pk.length - 1))];
  return { good: good.size, of: n, bits, fits: Math.floor(N / G.BIT), pulses: pulses.length, long, lo: q(0.02), med: q(0.5), hi: q(0.98), ms };
}
if (import.meta.url === `file://${process.argv[1]}` && ['both', '525', '35', undefined].includes(process.argv[2])) {
  const which = process.argv[2] || 'both';
  if (which !== '35') { const p = G.fmt525(); for (const i of [0, 17, 34]) { const r = await trial(p, i, i === 17 ? 0.004 : 0); console.log(`5.25" track ${i}: ${r.good}/${r.of} sectors, ${r.bits} of ${r.fits} bit cells, peaks ${r.lo.toFixed(2)} / ${r.med.toFixed(2)} / ${r.hi.toFixed(2)} (2 %, median, 98 %), ${r.long} long gaps, ${(r.ms / 1000).toFixed(1)} s`); } }
  if (which !== '525') { const p = G.fmt35(); for (const i of [0, 1, 62, 159]) { const r = await trial(p, i, i === 62 ? -0.004 : 0); console.log(`3.5" track ${i >> 1} side ${i & 1} (${G.rpmOf(p, i).toFixed(0)} rpm): ${r.good}/${r.of} sectors, ${r.bits} of ${r.fits} bit cells, peaks ${r.lo.toFixed(2)} / ${r.med.toFixed(2)} / ${r.hi.toFixed(2)}, ${r.long} long gaps, ${(r.ms / 1000).toFixed(1)} s`); } }
}
// files through the drives: node validation/gcrtest.mjs files525 | files35 | format525
import { GDrive, diskFromBlocks, blocksOf } from '../js/dm/gdrive.js';
import { Volume, DriveBlocks, buildVolume } from '../js/dm/volume.js';
export function rig(kind) { let T = 0; const clock = { now: () => T, sleep: s => { T += s; return Promise.resolve(); } }; const drive = new GDrive({ kind, pool, clock }); return { clock, drive, vol: new Volume(new DriveBlocks(drive)) }; }
if (import.meta.url === `file://${process.argv[1]}` && /^files/.test(process.argv[2] || '')) {
  const kind = process.argv[2].slice(5), { clock, drive, vol } = rig(kind), p = drive.p, same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const prog = Uint8Array.from({ length: 3100 }, (_, i) => (i * 37 + 11) & 255), ram = await buildVolume(blocksOf(p), 'GAMES', [['HANGMAN', prog, 0xFC, 0x801]]);
  const disk = diskFromBlocks(p, 'test', b => ram.block(b)); disk.tracks.forEach(tr => { tr.flaws = []; }); drive.insert(disk);
  let t0 = Date.now(); const c = await vol.catalog();
  console.log(`CATALOG /${c.name}: ${c.files.map(f => `${f.name} ${f.typeName} ${f.blocks} blocks ${f.size} bytes ${f.date}`).join('; ')}; ${c.free} of ${c.total} blocks free  [${((Date.now() - t0) / 1000).toFixed(1)} s to compute, ${clock.now().toFixed(2)} s of drive time, head on track ${drive.track}]`);
  t0 = Date.now(); let c0 = clock.now(); const got = await vol.load('HANGMAN');
  console.log(`LOAD: ${got.bytes.length} bytes ${same(got.bytes, prog) ? 'identical' : 'DIFFERENT'}  [${((Date.now() - t0) / 1000).toFixed(1)} s, ${(clock.now() - c0).toFixed(2)} s of drive time]`);
  const two = Uint8Array.from({ length: 700 }, (_, i) => (i * 5) & 255);
  t0 = Date.now(); c0 = clock.now(); const r = await vol.save('SECOND', two, 0x04, 0);
  console.log(`SAVE: ${r.blocks} blocks, ${r.free} free  [${((Date.now() - t0) / 1000).toFixed(1)} s, ${(clock.now() - c0).toFixed(2)} s of drive time]`);
  console.log(`reload: SECOND ${same((await vol.load('SECOND')).bytes, two) ? 'identical' : 'DIFFERENT'}, HANGMAN ${same((await vol.load('HANGMAN')).bytes, prog) ? 'identical' : 'DIFFERENT'}`);
  await vol.save('HANGMAN', two); console.log('overwrite:', same((await vol.load('HANGMAN')).bytes, two) ? 'identical' : 'DIFFERENT');
  await vol.rename('SECOND', 'THIRD'); await vol.lock('THIRD', true); try { await vol.del('THIRD'); } catch (e) { console.log('delete a locked file:', e.message); }
  await vol.lock('THIRD', false); await vol.del('THIRD'); const c2 = await vol.catalog(); console.log('after DELETE:', c2.files.map(f => f.name).join(', '), c2.free, 'free');
  try { await vol.load('NOPE'); } catch (e) { console.log('missing file:', e.message); }
  disk.writeProtect = true; try { await vol.save('X', two); } catch (e) { console.log('write-protected:', e.message); }
}
// a brand-new disk formatted by the drive, then used
if (import.meta.url === `file://${process.argv[1]}` && /^format/.test(process.argv[2] || '')) {
  const kind = process.argv[2].slice(6), { clock, drive, vol } = rig(kind), disk = new Disk({ label: 'new', p: drive.p }); drive.insert(disk);
  try { await vol.catalog(); } catch (e) { console.log('CATALOG on a disk never written:', e.message); }
  const t0 = Date.now(); let line = ''; const r = await vol.format('FRESH', (t, side, ok) => { line += ok ? '.' : 'X'; });
  console.log(`FORMAT: ${line}  ${r.free} blocks free, ${r.bad} bad  [${((Date.now() - t0) / 1000).toFixed(0)} s to compute, ${clock.now().toFixed(1)} s of drive time]; flaws on this disk: ${disk.tracks.reduce((a, tr) => a + tr.flaws.length, 0)}`);
  const prog = Uint8Array.from({ length: 5000 }, (_, i) => (i * 37 + 11) & 255); await vol.save('BIG', prog); const back = await vol.load('BIG'), c = await vol.catalog();
  console.log(`SAVE then LOAD of 5000 bytes: ${back.bytes.every((v, i) => v === prog[i]) ? 'identical' : 'DIFFERENT'}; ${c.files.map(f => f.name).join(', ')}; ${c.free} blocks free`);
}
// magnets against both disks: node validation/gcrtest.mjs magnet
if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === 'magnet') {
  const cases = [['fridge', 0, 'fridge magnet on the cover'], ['screwdriver', 0, 'magnetised screwdriver on the cover'], ['neodisc', 0, 'small neodymium on the cover'], ['neodisc', 5e-3, 'small neodymium 5 mm off'], ['neodisc', 10e-3, 'small neodymium 10 mm off'], ['speaker', 0, 'speaker magnet on the cover'], ['speaker', 20e-3, 'speaker magnet 20 mm off']];
  for (const kind of ['525', '35']) {
    const { drive } = rig(kind), p = drive.p, idxs = kind === '525' ? [8, 17, 26] : [40, 41, 80, 81, 120, 121], rMid = p.rOf[idxs[Math.floor(idxs.length / 2)]];
    for (const [mk, dist, label] of cases) {
      const disk = diskFromBlocks(p, 'm', b => Uint8Array.from({ length: 512 }, (_, i) => (i * 7 + b) & 255)); disk.tracks.forEach(tr => { tr.flaws = []; }); drive.insert(disk);
      const r = disk.addMagnet(mk, rMid, 0.6, dist); let bad = 0, tot = 0;
      for (const i of idxs) { await drive.turn(i, true); for (const v of disk.tracks[i].status) { tot++; if (v !== 1) bad++; } }
      console.log(`${kind === '525' ? '5.25"' : '3.5" '} ${label.padEnd(36)} peak ${(r.peak * 40).toFixed(1).padStart(6)} kA/m at the coating; sectors lost ${bad} of ${tot}`);
    }
  }
}
