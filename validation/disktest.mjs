// The disk drive, headless: a disk laid down from sectors, read through the particle engine and the drive's read chain,
// files saved and loaded by the DOS, a format, and magnets.
import * as D from '../js/disk-core.js';
import { Disk, Drive } from '../js/machine/floppy.js';
import { Dos, DriveIO, buildImage } from '../js/machine/dos.js';
export const pool = { n: 1, run(msg) { return Promise.resolve({ e: D.renderE(msg.p, msg.t, msg.passes, msg.i0, msg.count, msg.seed, msg.flaws) }); } };
export function rig() { let T = 0; const clock = { now: () => T, sleep: s => { T += s; return Promise.resolve(); } }; const drive = new Drive({ pool, clock }); return { clock, drive, dos: new Dos(new DriveIO(drive)) }; }
if (import.meta.url === `file://${process.argv[1]}`) {
  const what = process.argv[2] || 'files', { clock, drive, dos } = rig();
  const prog = Uint8Array.from({ length: 2900 }, (_, i) => (i * 37 + 11) & 255);
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  if (what === 'files') {
    const ram = await buildImage('TESTDISK', [['HANGMAN/BAS', prog]]);
    const disk = Disk.fromSectors('test', (t, s) => ram.sector(t, s)); disk.tracks.forEach(tr => { tr.flaws = []; });
    drive.insert(disk);
    let t0 = Date.now(); const d = await dos.dir();
    console.log(`DIR: ${d.files.filter(f => !f.sys).map(f => `${f.name} ${f.size}`).join(', ')}; ${d.free} granules free; disk "${d.name}" ${d.date}  [${((Date.now() - t0) / 1000).toFixed(1)} s to compute, ${clock.now().toFixed(2)} s of drive time]`);
    t0 = Date.now(); let c0 = clock.now(); const got = await dos.load('HANGMAN/BAS');
    console.log(`LOAD: ${got.length} bytes, ${same(got, prog) ? 'identical' : 'DIFFERENT'}  [${((Date.now() - t0) / 1000).toFixed(1)} s to compute, ${(clock.now() - c0).toFixed(2)} s of drive time]`);
    const two = Uint8Array.from({ length: 700 }, (_, i) => (i * 5) & 255);
    t0 = Date.now(); c0 = clock.now(); const r = await dos.save('SECOND/DAT', two);
    console.log(`SAVE: ${r.sectors} sectors, ${r.free} granules free  [${((Date.now() - t0) / 1000).toFixed(1)} s, ${(clock.now() - c0).toFixed(2)} s of drive time]`);
    const back = await dos.load('SECOND/DAT'), again = await dos.load('HANGMAN/BAS');
    console.log(`reload: SECOND ${same(back, two) ? 'identical' : 'DIFFERENT'}, HANGMAN ${same(again, prog) ? 'identical' : 'DIFFERENT'}`);
    await dos.save('HANGMAN/BAS', two); console.log('overwrite HANGMAN with other data:', same(await dos.load('HANGMAN/BAS'), two) ? 'identical' : 'DIFFERENT');
    await dos.kill('SECOND/DAT'); const d2 = await dos.dir(); console.log('after KILL:', d2.files.filter(f => !f.sys).map(f => f.name).join(', '), d2.free, 'free');
    try { await dos.load('NOPE'); } catch (e) { console.log('missing file:', e.message); }
  }
}
if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === 'magnet') {
  const { drive } = rig(), tracks = [0, 12, 24, 34];
  const cases = [['fridge', 0, 'fridge magnet on the jacket'], ['fridge', 2e-3, 'fridge magnet 2 mm off'], ['screwdriver', 0, 'magnetised screwdriver on the jacket'], ['neodisc', 0, 'small neodymium on the jacket'], ['neodisc', 10e-3, 'small neodymium 10 mm off'], ['neodisc', 25e-3, 'small neodymium 25 mm off'], ['speaker', 0, 'speaker magnet on the jacket'], ['speaker', 30e-3, 'speaker magnet 30 mm off']];
  for (const [kind, dist, label] of cases) {
    const disk = Disk.fromSectors('m', (t, s) => Uint8Array.from({ length: 256 }, (_, i) => (i * 7 + t + s) & 255)); disk.tracks.forEach(tr => { tr.flaws = []; });
    drive.insert(disk);
    const r = disk.addMagnet(kind, 0.047, 0.6, dist); let bad = 0, tot = 0;
    for (const t of tracks) { await drive.turn(t, true); for (const v of disk.tracks[t].status) { tot++; if (v !== 1) bad++; } }
    console.log(`${label.padEnd(38)} peak field at the coating ${(r.peak * 40).toFixed(1)} kA/m, reaches ${r.tracks} tracks; unreadable sectors on tracks ${tracks.join(', ')}: ${bad} of ${tot}`);
  }
}
// a brand-new disk formatted by the drive itself (every track written, then read back), flaws and all, then used
if (import.meta.url === `file://${process.argv[1]}` && process.argv[2] === 'format') {
  const { clock, drive, dos } = rig(), disk = new Disk({ label: 'new' });
  drive.insert(disk);
  try { await dos.dir(); } catch (e) { console.log('DIR on a disk never written:', e.message); }
  let t0 = Date.now(), line = '';
  const r = await dos.format('FRESH', (ph, t, ok) => { if (ph === 'V') line += ok ? '.' : 'X'; });
  console.log(`FORMAT: verify ${line}  ${r.free} granules free, locked out: [${r.locked.join(', ')}]  [${((Date.now() - t0) / 1000).toFixed(0)} s to compute, ${clock.now().toFixed(1)} s of drive time]`);
  console.log('flaws on this disk:', disk.tracks.reduce((a, tr) => a + tr.flaws.length, 0));
  const prog = Uint8Array.from({ length: 5000 }, (_, i) => (i * 37 + 11) & 255), same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  await dos.save('BIG/BAS', prog); const back = await dos.load('BIG/BAS'), d = await dos.dir();
  console.log(`SAVE then LOAD of 5000 bytes: ${same(back, prog) ? 'identical' : 'DIFFERENT'}; ${d.files.filter(f => !f.sys).map(f => f.name).join(', ')}; ${d.free} granules free`);
  disk.writeProtect = true; try { await dos.save('NO/BAS', prog); } catch (e) { console.log('write-protected:', e.message); }
}
