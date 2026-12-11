// The app's own path (Tape class, chunked worker render, playback electronics and transport) with data, in Node.
import * as T from '../js/tape-core.js';
import * as D from '../js/data.js';
import { Tape } from '../js/tape.js';
const FIR = 8192, NFFT = 32768;
const pool = { n: 1, run(msg) {
  const m = T.buildModel(msg.params), spectra = T.layerFilterSpectra(msg.params, m, FIR, NFFT);
  const Mx = T.recordTape(m, msg.params, msg.passes, msg.j0, msg.count, msg.seed);
  return Promise.resolve({ y: T.playChunk(Mx, m.L, msg.count, spectra, NFFT), vis: new Float32Array(0), L: m.L });
} };
const fmt = T.formatById(process.argv[2] || 'cass1'), which = process.argv[3] || 'basic';
const bytes = which === 'basic' ? new TextEncoder().encode(D.basicListing()) : Uint8Array.from({ length: 3072 }, (_, i) => (i * 37) & 255);
const scheme = D.SCHEMES.b1200, fr = D.frame(bytes, 'X'), tones = D.modulate(fr.stream, scheme);
for (const variant of ['full', 'no transport', 'no flaws']) {
  const pe = T.defaultParams(fmt, { layers: 4, bins: 4 });
  if (variant === 'no transport') pe.transport = false;
  const tape = new Tape(fmt, pe);
  if (variant === 'no flaws') { tape.p.defectsPerM = 0; tape.p.dustPerM = 0; }
  tape.addRecord([tones, tones].slice(0, tape.tracks), 0, pe, { erase: true });
  await tape.render(pool, { layers: 4, bins: 4 });
  const out = tape.playback(pe), y = Float32Array.from(out[0], (v, i) => 0.5 * (v + out[out.length - 1][i]));
  let pk = 0, ms = 0; for (const v of y) { pk = Math.max(pk, Math.abs(v)); ms += v * v; }
  const r = D.readBack(y, { scheme, nBlocks: fr.nBlocks, data: bytes });
  console.log(`${variant.padEnd(13)} peak ${pk.toFixed(3)} rms ${Math.sqrt(ms / y.length).toFixed(3)} · blocks ${r.blocks.join(',')} · ${r.wrong} bytes wrong · ${r.framing} framing`);
}
