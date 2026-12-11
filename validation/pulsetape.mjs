// The tape computer's 500-baud pulses through a particle-modelled cassette, read back at each setting of the volume knob.
import * as T from '../js/tape-core.js';
import { Tape } from '../js/tape.js';
import * as C from '../js/machine/cassette.js';
import { machine, type } from './basictest.mjs';
import fs from 'fs';
const FIR = 8192, NFFT = 32768;
const pool = { n: 1, run(msg) {
  const m = T.buildModel(msg.params), spectra = T.layerFilterSpectra(msg.params, m, FIR, NFFT);
  const Mx = T.recordTape(m, msg.params, msg.passes, msg.j0, msg.count, msg.seed);
  return Promise.resolve({ y: T.playChunk(Mx, m.L, msg.count, spectra, NFFT), vis: new Float32Array(0), L: m.L });
} };
const b = machine();
for (const l of fs.readFileSync(new URL('../programs/hangman.bas', import.meta.url), 'utf8').trim().split('\n')) type(b, l + '\r');
const img = b.image(), file = C.basicFile('H', img);
const LV = +(process.argv[2] || 0.5), SIM = +(process.argv[3] || 4), SECS = +(process.argv[4] || 0);
let bytes = file; if (SECS) bytes = file.slice(0, 261 + Math.round(SECS * 62.5));
const wave = C.encodeBytes(bytes);
console.log(`program ${img.length} bytes, file ${file.length}, ${(wave.length / C.FS).toFixed(1)} s of pulses (testing ${(bytes.length)} bytes)`);
// straight, no tape
const direct = C.readAll(Float32Array.from(wave, v => v * 0.5), { vol: 5 });
console.log('no tape, vol 5:', direct.sync, direct.bytes.length, 'bytes', cmp(direct.bytes));
const fmt = T.formatById('cass1'), pe = T.defaultParams(fmt, { layers: SIM, bins: SIM, agc: false, defectsPerM: +(process.argv[5] ?? 0.03), dustPerM: +(process.argv[5] ?? 0.03) });
const tape = new Tape(fmt, pe);
const x = Float32Array.from(wave, v => v * LV);
tape.addRecord([x, x], 0, pe, { erase: true });
const t0 = Date.now(); await tape.render(pool, { layers: SIM, bins: SIM });
console.log(`render ${(Date.now() - t0) / 1000} s`);
const out = tape.playback(pe), y = Float32Array.from(out[0], (v, i) => 0.5 * (v + out[1][i]));
let pk = 0; for (const v of y) pk = Math.max(pk, v); let nk = 0; for (const v of y) nk = Math.min(nk, v);
console.log(`playback peak +${pk.toFixed(3)} / ${nk.toFixed(3)}`);
fs.writeFileSync('/tmp/pulse_play.f32', Buffer.from(y.buffer));
for (let vol = 1; vol <= 10; vol += 0.5) { const r = C.readAll(y, { vol }); console.log(`vol ${vol.toFixed(1)}: sync ${r.sync} ${r.bytes.length} bytes ${cmp(r.bytes)}`); }
function cmp(got) { const want = bytes.subarray(257); let bad = 0, first = -1; for (let i = 0; i < want.length; i++) if (got[i] !== want[i]) { bad++; if (first < 0) first = i; } return bad ? `${bad} wrong (first at ${first})` : 'all correct'; }
