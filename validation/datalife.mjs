// A saved picture through the tape's life: magnets, shelf, wear. What still loads?
import * as T from '../js/tape-core.js';
import * as D from '../js/data.js';
import { Tape } from '../js/tape.js';
const FIR = 8192, NFFT = 32768;
const pool = { n: 1, run(msg) {
  const m = T.buildModel(msg.params), spectra = T.layerFilterSpectra(msg.params, m, FIR, NFFT);
  return Promise.resolve({ y: T.playChunk(T.recordTape(m, msg.params, msg.passes, msg.j0, msg.count, msg.seed), m.L, msg.count, spectra, NFFT), vis: new Float32Array(0), L: m.L });
} };
const fmt = T.formatById(process.argv[2] || 'cass1');
const bytes = Uint8Array.from({ length: 3072 }, (_, i) => (i * 37) & 255), scheme = D.SCHEMES.b1200, fr = D.frame(bytes, 'PIC'), tones = D.modulate(fr.stream, scheme);
const pe = T.defaultParams(fmt, { layers: 4, bins: 4 });
const load = tape => { const out = tape.playback(pe), y = Float32Array.from(out[0], (v, i) => 0.5 * (v + out[out.length - 1][i])); const r = D.readBack(y, { scheme, nBlocks: fr.nBlocks, data: bytes }); return `${r.blocks.filter(b => b === 'ok').length}/${r.blocks.length} blocks ok, ${r.wrong} bytes wrong`; };
for (const [lab, act] of [
  ['fresh', null], ['fridge magnet on the shell', t => t.addMagnet('fridge', 0, 'place')], ['small neodymium, 10 mm off', t => t.addMagnet('neodisc', 0.01, 'place')],
  ['small neodymium on the shell', t => t.addMagnet('neodisc', 0, 'place')], ['speaker magnet waved past', t => t.addMagnet('speaker', 0.005, 'wave')],
  ['40 years in a hot attic', t => t.addShelf(1.26e9, 35, true)], ['played 1000 times', t => { t.wear += 10; t.plays += 1000; }],
]) {
  const tape = new Tape(fmt, pe); tape.seed = 4242;
  tape.addRecord([tones, tones].slice(0, tape.tracks), 0, pe, { erase: true });
  await tape.render(pool, { layers: 4, bins: 4 });
  if (act) { const r = act(tape); if (lab.includes('magnet') || lab.includes('neodymium')) await tape.render(pool, { layers: 4, bins: 4 }); }
  console.log(`${fmt.id} ${lab.padEnd(30)} ${load(tape)}`);
}
