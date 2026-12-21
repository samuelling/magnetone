// Machine code from the tape computer's BASIC, headless: the same USR plumbing as the page (js/machine/machine.js),
// with the cassette port's level changes collected so the music can be checked note by note.
import fs from 'fs';
import { Basic } from '../js/machine/basic.js';
import { Z80 } from '../vendor/z80.js';
export const CPU = 1774080;
export function rig() {
  const mem = new Uint8Array(65536); mem.fill(0x20, 0x3C00, 0x4000);
  const outs = [];
  const hal = { tStateCount: 0, readMemory: a => (a >= 0x3C00 && a < 0x8000 ? mem[a] : a < 0x3000 ? 0 : 0xFF), writeMemory(a, v) { if (a >= 0x3C00 && a < 0x8000) mem[a] = v; }, contendMemory() {}, contendPort() {}, readPort: () => 0x7F, writePort(p, v) { if ((p & 0xff) === 0xFF) outs.push([hal.tStateCount, v & 3]); } };
  const z = new Z80(hal); const U = { arg: 0, val: 0 };
  const step = () => { const r = z.regs; if (r.pc === 0x0A7F) { r.hl = U.arg & 0xffff; r.pc = mem[r.sp] | (mem[r.sp + 1] << 8); r.sp += 2; return true; } if (r.pc === 0x0A9A) { U.val = (r.hl << 16) >> 16; return false; } if (r.pc === 0) { U.val = U.arg; return false; } z.step(); return true; };
  const b = new Basic({ mem, mode32() {}, relay() {}, usr(addr, arg) { z.reset(); z.regs.pc = addr; mem[0x41FE] = 0; mem[0x41FF] = 0; z.regs.sp = 0x41FE; U.arg = arg; let go = true, t0 = hal.tStateCount; while (go && hal.tStateCount - t0 < 50e6) go = step(); return U.val; } });
  b.boot(); b.key(13); for (let i = 0; i < 20; i++) b.tick(100);
  return { b, mem, outs, hal };
}
export function load(b, file) { for (const l of fs.readFileSync(file, 'utf8').trim().split(/\r?\n/)) { const m = /^(\d+)\s?(.*)$/.exec(l); if (m) b.storeLine(+m[1], m[2]); } }
// the tones in a stretch of port output: each run of full cycles at one period, as [Hz, seconds]
export function tones(outs) {
  const ups = outs.filter(([, v], i) => v === 1 && (i === 0 || outs[i - 1][1] !== 1)).map(([t]) => t), out = [];
  for (let i = 1; i < ups.length; i++) {
    const p = ups[i] - ups[i - 1], last = out[out.length - 1];
    if (last && Math.abs(last.p - p) <= 2) { last.n++; last.dur += p; } else out.push({ p, n: 1, dur: p });
  }
  return out.filter(o => o.n > 3).map(o => [Math.round(CPU / o.p), +(o.dur / CPU).toFixed(2)]);
}
