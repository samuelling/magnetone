// The tape computer: screen, keyboard, its BASIC (or a ROM you supply, run on an emulated Z80), and the cassette recorder
// beside it, whose cassettes are particle tapes like every other tape in Magnetone.
import * as T from '../tape-core.js';
import { Tape } from '../tape.js';
import * as C from './cassette.js';
import { Basic } from './basic.js';
import { Screen } from './screen.js';
import { audioCtx, wavBlob } from '../audio.js';
import * as DK from '../disk-core.js';
import { Disk, Drive } from './floppy.js';
import { Dos, DriveIO, RamIO, buildImage } from './dos.js';
import { MAGNETS } from '../magnet.js';
import { Conditioner, Separator, LineIn } from './linein.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const FMT = T.formatById('cass1');
const SIM = { layers: 4, bins: 4 };     // cassettes for the computer are written at draft depth, to keep them quick
const REC_LEVEL = 0.5;                  // the port's swing into the recorder's input
const STMTS_PER_S = 1500;               // about the speed of the 1978 interpreter
const MAX_TAPE_S = 15 * 60;             // one side of a C-30

const KEYS = [
  [['1', '!'], ['2', '"'], ['3', '#'], ['4', '$'], ['5', '%'], ['6', '&'], ['7', "'"], ['8', '('], ['9', ')'], ['0', ''], [':', '*'], ['-', '='], ['BREAK']],
  [['↑'], ['Q'], ['W'], ['E'], ['R'], ['T'], ['Y'], ['U'], ['I'], ['O'], ['P'], ['@'], ['←'], ['→']],
  [['↓'], ['A'], ['S'], ['D'], ['F'], ['G'], ['H'], ['J'], ['K'], ['L'], [';', '+'], ['ENTER'], ['CLEAR']],
  [['SHIFT'], ['Z'], ['X'], ['C'], ['V'], ['B'], ['N'], ['M'], [',', '<'], ['.', '>'], ['/', '?'], ['SHIFT']],
  [['SPACE']],
];
// the keyboard matrix (row, bit) for the ROM
const MATRIX = {};
'@ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => { MATRIX[c] = [i >> 3, i & 7]; });
'01234567'.split('').forEach((c, i) => { MATRIX[c] = [4, i]; });
'89:;,-./'.split('').forEach((c, i) => { MATRIX[c] = [5, i]; });
Object.assign(MATRIX, { ENTER: [6, 0], CLEAR: [6, 1], BREAK: [6, 2], '↑': [6, 3], '↓': [6, 4], '←': [6, 5], '→': [6, 6], SPACE: [6, 7], SHIFT: [7, 0] });
const SHIFTED = { '!': '1', '"': '2', '#': '3', '$': '4', '%': '5', '&': '6', "'": '7', '(': '8', ')': '9', '*': ':', '+': ';', '<': ',', '=': '-', '>': '.', '?': '/' };
// codes the built-in BASIC takes for the special keys
const CODE = { ENTER: 13, CLEAR: 31, BREAK: 1, '↑': 91, '↓': 10, '←': 8, '→': 9, SPACE: 32 };

export function initMachine({ pool, lab }) {
  const mem = new Uint8Array(65536); mem.fill(0x20, 0x3C00, 0x4000);
  const screen = new Screen($('#crt'));
  // certified data cassettes: far fewer coating flaws than music tape (wear and the lab can still add them)
  const pe = T.defaultParams(FMT, { ...SIM, agc: false, defectsPerM: 0.03, dustPerM: 0.03 });
  const S = {
    mode: 'basic', speed: 1, running: false, last: 0, sampFrac: 0, stmtFrac: 0,
    deck: { tape: null, label: '', play: new Float32Array(0), pos: 0, playing: false, rec: false, motor: false, recBuf: null, recStart: 0, busy: false, vol: 5 },
    save: null, shift: false, rom: null, z80: null, hal: null, latch: 0, outLevel: 0, cassT: 0, pressed: new Set(), speaker: false, src: null,
  };
  const recorder = new C.Recorder();
  // the cassette jack's level, into an amplifier: how the 1978 games made sound (OUT 255,1 and OUT 255,2 in turn)
  const A = { on: true, ev: [], lvl: 0, t: 0, quiet: 0 };
  function ampFrame(step0, step1, dt) {
    if (!A.ev.length) { A.quiet += dt; return; }
    const c = audioCtx(), n = Math.max(1, Math.round(dt * C.FS)), buf = c.createBuffer(1, n, C.FS), d = buf.getChannelData(0), span = Math.max(1, step1 - step0);
    let k = 0, lvl = A.lvl;
    for (let i = 0; i < n; i++) { const st = step0 + i / n * span; while (k < A.ev.length && A.ev[k][0] <= st) lvl = A.ev[k++][1]; d[i] = lvl; }
    A.lvl = A.ev.length ? A.ev[A.ev.length - 1][1] : lvl; A.ev = [];
    // the amplifier's coupling capacitor: a step dies away instead of sitting there
    let hp = 0, prev = 0; const h = Math.exp(-2 * Math.PI * 40 / C.FS); for (let i = 0; i < n; i++) { hp = h * (hp + d[i] - prev); prev = d[i]; d[i] = 0.12 * hp; }
    if (A.quiet > 0.08 || A.t < c.currentTime) A.t = c.currentTime + 0.06;
    const src = c.createBufferSource(); src.buffer = buf; src.connect(c.destination); src.start(A.t); A.t += buf.duration; A.quiet = 0;
  }
  const R = { on: false, bare: false, line: null, mode: null, dev: '', levelDb: -12, out: null, cond: null, sep: null };
  let comparator = new C.Comparator();

  // ------------------------------------------------------------ the built-in BASIC
  const io = {
    mem, threshold: comparator.thr,
    mode32: on => { screen.mode32 = on; },
    relay: on => (R.on ? realRelay(on) : motor(on)),
    save: file => { if (R.on) realSave(file); else S.save = { wave: C.encodeBytes(file), pos: 0 }; },
    inp: p => (p === 0xFF ? (S.latch ? 0xFF : 0x7F) : 0xFF),
    cass: (lvl, step) => { if (A.on) A.ev.push([step, lvl === 1 ? 1 : lvl === 2 ? -1 : 0]); },
  };
  // ------------------------------------------------------------ machine code from BASIC (USR), on the emulated Z80
  let Z80c = null; import('../../vendor/z80.js').then(m => { Z80c = m.Z80; });
  const U = { z: null, hal: null, running: false, arg: 0, val: 0, sync: false };
  function usrHal() {
    return {
      tStateCount: 0,
      readMemory(a) { return a >= 0x3C00 && a < 0x8000 ? mem[a] : a < 0x3000 ? 0 : 0xFF; },
      writeMemory(a, v) { if (a >= 0x3C00 && a < 0x8000) mem[a] = v; },
      contendMemory() {}, contendPort() {},
      readPort(p) { return (p & 0xff) === 0xFF ? 0x7F : 0xFF; },
      writePort(p, v) {
        if ((p & 0xff) !== 0xFF) return;
        if (A.on && !U.sync) A.ev.push([this.tStateCount, [0, 1, -1, 0][v & 3]]);
        screen.mode32 = !!(v & 8);
      },
    };
  }
  function usrStep() {
    const r = U.z.regs, h = U.hal;
    if (r.pc === 0x0A7F) { r.hl = U.arg & 0xffff; r.pc = h.readMemory(r.sp) | (h.readMemory(r.sp + 1) << 8); r.sp += 2; return true; }   // the ROM's "get the argument"
    if (r.pc === 0x0A9A) { U.val = (r.hl << 16) >> 16; return false; }                                                                     // the ROM's "hand back HL"
    if (r.pc === 0x0000) { U.val = U.arg; return false; }                                                                                   // a plain RET
    U.z.step(); return true;
  }
  io.usr = (addr, arg) => {
    if (!Z80c) return arg;
    if (!U.z) { U.hal = usrHal(); U.z = new Z80c(U.hal); }
    // reset() makes a new register set, so take it after; a RET to address 0 ends the call
    U.z.reset(); const r = U.z.regs; r.pc = addr; mem[0x41FE] = 0; mem[0x41FF] = 0; r.sp = 0x41FE; U.arg = arg;
    // a short routine answers at once
    U.sync = true; const t0 = U.hal.tStateCount; let go = true;
    while (go && U.hal.tStateCount - t0 < 20000) go = usrStep();
    U.sync = false;
    if (!go) return U.val;
    U.running = true; return null;
  };
  function usrFrame(dt) {
    if (basic.state !== 'usr') { U.running = false; return; }
    const h = U.hal, t0 = h.tStateCount, target = t0 + dt * C.CPU_HZ; let go = true;
    while (go && h.tStateCount < target) go = usrStep();
    ampFrame(t0, target, dt / S.speed);
    if (!go) { U.running = false; basic.usrResult = U.val; basic.state = 'run'; }
  }
  const basic = new Basic(io);
  basic.boot();

  // ------------------------------------------------------------ the disk drive: its own clock, sounds, and the DOS
  const sleepers = []; let simT = 0, mapDirty = true, mapAt = 0, headAng = 0;
  const clock = { now: () => simT, sleep: sec => new Promise(res => sleepers.push({ at: simT + Math.max(0, sec), res })) };
  const dsound = {
    on: true, hum: null,
    noise(c) { if (!this.buf) { this.buf = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = this.buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } return this.buf; },
    step() {   // the stepper: a dull knock and a click
      if (!this.on) return;
      const c = audioCtx(), t = c.currentTime, n = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain(), o = c.createOscillator(), g2 = c.createGain();
      n.buffer = this.noise(c); bp.type = 'bandpass'; bp.frequency.value = 1700; bp.Q.value = 1.4; g.gain.setValueAtTime(0.16, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.03);
      n.connect(bp).connect(g).connect(c.destination); n.start(t, Math.random() * 0.5); n.stop(t + 0.04);
      o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(62, t + 0.035); g2.gain.setValueAtTime(0.22, t); g2.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
      o.connect(g2).connect(c.destination); o.start(t); o.stop(t + 0.05);
    },
    motor(on) {   // the spindle: a low whirr, and the jacket's liner brushing the disk once a turn
      if (on && this.on && !this.hum) {
        const c = audioCtx(), t = c.currentTime, n = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain(), lfo = c.createOscillator(), lg = c.createGain(), o = c.createOscillator(), og = c.createGain();
        n.buffer = this.noise(c); n.loop = true; lp.type = 'lowpass'; lp.frequency.value = 520; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.05, t + 0.4);
        lfo.frequency.value = 5; lg.gain.value = 0.02; lfo.connect(lg).connect(g.gain);
        o.type = 'triangle'; o.frequency.value = 97; og.gain.setValueAtTime(0.0001, t); og.gain.linearRampToValueAtTime(0.018, t + 0.4);
        n.connect(lp).connect(g).connect(c.destination); o.connect(og).connect(c.destination); n.start(); lfo.start(); o.start();
        this.hum = { n, lfo, o, g, og };
      } else if (!on && this.hum) {
        const c = audioCtx(), t = c.currentTime, h = this.hum; this.hum = null;
        h.g.gain.cancelScheduledValues(t); h.g.gain.setTargetAtTime(0.0001, t, 0.15); h.og.gain.setTargetAtTime(0.0001, t, 0.15);
        setTimeout(() => { try { h.n.stop(); h.lfo.stop(); h.o.stop(); } catch (e) { /* already stopped */ } }, 900);
      }
    },
  };
  const drive = new Drive({ pool, clock, hooks: {
    step: () => { dsound.step(); mapDirty = true; }, motor: on => { dsound.motor(on); mapDirty = true; },
    busy: on => { $('#driveLamp').classList.toggle('on', on); }, change: () => { mapDirty = true; },
  } });
  io.dos = new Dos(new DriveIO(drive));

  // ------------------------------------------------------------ the recorder
  const D = S.deck;
  function newTape(label) { const t = new Tape(FMT, pe); t.label = label; t.computer = true; return t; }
  function setTape(t, label) {
    stopSpeaker();
    D.tape = t; D.label = label || t.label || 'Cassette'; D.pos = 0; D.playing = false; D.rec = false;
    refreshPlay(); deckUI();
  }
  function refreshPlay() {
    const t = D.tape;
    if (!t || !t.recorded || !t.flux[0].length) { D.play = new Float32Array(0); return; }
    const out = t.playback(pe); D.play = Float32Array.from(out[0], (v, i) => 0.5 * (v + out[out.length - 1][i]));
  }
  async function writeTape(x, startSample, what) {
    const t = D.tape; D.busy = true; deckUI(`${what}: magnetising the particles…`);
    const y = Float32Array.from(x, v => v * REC_LEVEL);
    t.addRecord([y, y], startSample / C.FS, pe, { erase: true });
    try {
      await t.render(pool, SIM, { onProgress: (f, s) => deckUI(`${what}: ${Math.round(f * 100)} %${f > 0.05 ? ` · about ${Math.max(1, Math.round(s / f - s))} s left` : ''}`) });
      t.log.push(what);
    } catch (e) { deckUI('Recording failed: ' + e.message); }
    D.busy = false; refreshPlay(); deckUI();
  }
  function motor(on) {
    if (D.motor === on) return;
    D.motor = on;
    if (on) { if (D.playing && D.rec && !D.busy) { D.recBuf = []; D.recStart = D.pos; } startSpeaker(); }
    else { stopSpeaker(); commitRecording(); }
    deckUI();
  }
  function commitRecording() {
    if (!D.recBuf || !D.recBuf.length) { D.recBuf = null; return; }
    let x = Float32Array.from(D.recBuf); D.recBuf = null;
    if (S.mode === 'rom') x = C.outputStage(x);
    writeTape(x, D.recStart, `Saved at ${(D.recStart / C.FS).toFixed(1)} s`);
  }
  // one sample of tape time (the motor only turns the reels when a transport button is down)
  function tapeSample() {
    if (R.on && S.mode === 'basic') return;   // the real recorder feeds the computer directly
    const moving = D.motor && D.playing && !D.busy;
    let out = 0;
    if (S.mode === 'basic' && S.save) {
      out = S.save.wave[S.save.pos++];
      if (S.save.pos >= S.save.wave.length) { S.save = null; basic.saveDone(); }
    } else if (S.mode === 'rom') out = S.outLevel;
    if (!moving) { if (S.mode === 'basic') basic.tapeSample(recorder.out(0, D.vol)); return; }
    if (D.rec) { if (D.recBuf) D.recBuf.push(out); D.pos++; if (D.pos > MAX_TAPE_S * C.FS) D.playing = false; return; }
    const x = D.pos < D.play.length ? D.play[D.pos] : 0; D.pos++;
    const v = recorder.out(x, D.vol);
    if (S.mode === 'basic') basic.tapeSample(v); else comparator.feed(v);
  }

  // ------------------------------------------------------------ the ROM, on an emulated Z80 (only if you bring one)
  async function startRom(bytes) {
    const { Z80 } = await import('../../vendor/z80.js');
    const rom = bytes.slice(0, 0x3000);
    const hal = {
      tStateCount: 0,
      readMemory(a) {
        if (a < 0x3000) return rom[a];
        if (a < 0x3800) return 0xFF;
        if (a < 0x3C00) { let v = 0; for (let r = 0; r < 8; r++) if (a & (1 << r)) v |= keyRow(r); return v; }
        if (a < 0x4000) return Screen.shows(mem[a]);
        if (a < 0x8000) return mem[a];
        return 0xFF;
      },
      writeMemory(a, v) { if (a >= 0x3C00 && a < 0x8000) mem[a] = v; },
      contendMemory() {}, contendPort() {},
      readPort(p) { if ((p & 0xff) === 0xFF) { catchUp(); return S.latch || comparator.latch ? 0xFF : 0x7F; } return 0xFF; },
      writePort(p, v) {
        if ((p & 0xff) !== 0xFF) return;
        catchUp();
        comparator.latch = 0; S.latch = 0;
        S.outLevel = [0, 1, -1, 0][v & 3];
        screen.mode32 = !!(v & 8);
        motor(!!(v & 4));
      },
    };
    S.hal = hal; S.z80 = new Z80(hal); S.z80.reset(); S.cassT = 0;
    S.rom = rom; S.mode = 'rom'; mem.fill(0, 0x4000, 0x8000);
    machineUI();
  }
  const TS_PER_SAMPLE = C.CPU_HZ / C.FS;
  function catchUp() { const h = S.hal; while (S.cassT + TS_PER_SAMPLE <= h.tStateCount) { S.cassT += TS_PER_SAMPLE; tapeSample(); } }
  function keyRow(r) {
    let v = 0;
    for (const k of S.pressed) { const m = MATRIX[k]; if (m && m[0] === r) v |= 1 << m[1]; }
    return v;
  }

  // ------------------------------------------------------------ the frame loop
  function frame(t) {
    const dt = Math.min(0.1, (t - (S.last || t)) / 1000) * S.speed; S.last = t;
    if (S.mode === 'basic') {
      S.stmtFrac += dt * STMTS_PER_S; const budget = Math.floor(S.stmtFrac); S.stmtFrac -= budget;
      if (basic.state === 'usr' && U.running) usrFrame(dt);
      else { const s0 = basic.steps || 0; basic.tick(budget); ampFrame(s0, s0 + budget, dt / S.speed); }
      S.sampFrac += dt * C.FS; const n = Math.floor(S.sampFrac); S.sampFrac -= n;
      for (let i = 0; i < n; i++) tapeSample();
      screen.cursor = (basic.state === 'ready' || basic.state === 'input' || basic.state === 'boot') ? basic.cursor : -1;
    } else if (S.z80) {
      const h = S.hal, target = h.tStateCount + dt * C.CPU_HZ;
      while (h.tStateCount < target) S.z80.step();
      catchUp(); screen.cursor = -1;
    }
    screen.draw(mem);
    // the drive's clock runs at the computer's speed
    simT += dt;
    if (sleepers.length) for (let i = sleepers.length - 1; i >= 0; i--) if (sleepers[i].at <= simT) sleepers.splice(i, 1)[0].res();
    drive.idle();
    if (drive.motor) headAng = drive.angle() / DK.NCELL * 2 * Math.PI;
    if ((mapDirty || drive.motor) && t - mapAt > 66) { mapAt = t; mapDirty = false; drawDisk(); }
    if (D.motor && D.playing && !D.busy) { counterUI(); loadNote(); }
    if (S.running) requestAnimationFrame(frame);
  }
  function start() { if (!S.running) { S.running = true; S.last = 0; requestAnimationFrame(frame); } }
  function stop() { S.running = false; stopSpeaker(); dsound.motor(false); }

  // ------------------------------------------------------------ keyboard
  function press(name, isDown) {
    if (S.mode === 'rom') {
      if (isDown) S.pressed.add(name); else S.pressed.delete(name);
      return;
    }
    if (!isDown) return;
    let code = CODE[name];
    if (code === undefined) code = name.charCodeAt(0);
    if (name === '←' && S.shift) code = 24;
    basic.key(code);
  }
  // a character typed on a modern keyboard → the machine's keys
  function typeChar(ch, down) {
    if (S.mode === 'basic') { if (down) press(ch.length === 1 ? ch.toUpperCase() : ch, true); return; }
    const up = ch.length === 1 ? ch.toUpperCase() : ch;
    if (SHIFTED[up]) { press('SHIFT', down); press(SHIFTED[up], down); return; }
    if (MATRIX[up]) press(up, down);
  }
  const NAMED = { Enter: 'ENTER', Backspace: '←', ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Escape: 'BREAK', Home: 'CLEAR', Delete: 'CLEAR', ' ': 'SPACE', Shift: 'SHIFT' };
  const held = new Map();
  addEventListener('keydown', e => {
    if ($('#computer').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input:not([type=file]), select, textarea')) return;
    const named = NAMED[e.key];
    if (named) {
      e.preventDefault();
      if (S.mode === 'basic') { S.shift = e.shiftKey; press(named, true); S.shift = false; }
      else { press(named, true); held.set(e.code, [named]); }
      return;
    }
    if (e.key.length === 1) {
      e.preventDefault();
      if (S.mode === 'rom') { if (held.has(e.code)) return; typeChar(e.key, true); held.set(e.code, e.key); setTimeout(() => {}, 0); }
      else typeChar(e.key, true);
    }
  });
  addEventListener('keyup', e => {
    if (S.mode !== 'rom' || !held.has(e.code)) return;
    const h = held.get(e.code); held.delete(e.code);
    if (Array.isArray(h)) press(h[0], false); else typeChar(h, false);
  });
  // the on-screen keyboard
  const kb = $('#kbd');
  KEYS.forEach(row => {
    const r = document.createElement('div'); r.className = 'krow';
    for (const [a, b] of row) {
      const k = document.createElement('button'); k.className = 'key' + (a.length > 1 ? ' wide' : '') + (a === 'SPACE' ? ' space' : '') + (a === 'SHIFT' ? ' shift' : '');
      k.innerHTML = b ? `<i>${b}</i><b>${a}</b>` : `<b>${a === 'SPACE' ? '' : a}</b>`; k.dataset.k = a; if (b !== undefined) k.dataset.s = b;
      const down = ev => {
        ev.preventDefault(); k.classList.add('down');
        if (a === 'SHIFT') { S.shift = !S.shift; $$('.key.shift').forEach(x => x.classList.toggle('on', S.shift)); if (S.mode === 'rom') press('SHIFT', S.shift); return; }
        if (S.mode === 'basic') {
          const ch = S.shift && b ? b : a; press(ch.length === 1 ? ch : a, true);
        } else {
          press(a, true); setTimeout(() => press(a, false), 90);
        }
        if (S.shift && a !== 'SHIFT') { S.shift = false; $$('.key.shift').forEach(x => x.classList.remove('on')); if (S.mode === 'rom') setTimeout(() => press('SHIFT', false), 90); }
      };
      k.addEventListener('pointerdown', down);
      k.addEventListener('pointerup', () => k.classList.remove('down'));
      k.addEventListener('pointerleave', () => k.classList.remove('down'));
      r.appendChild(k);
    }
    kb.appendChild(r);
  });

  // ------------------------------------------------------------ the deck's controls
  function deckUI(msg) {
    $('#deckLabel').textContent = D.tape ? `${D.label} · ${(D.tape.seconds).toFixed(0)} s recorded` : 'No cassette';
    for (const [id, on] of [['#tPlay', D.playing && !D.rec], ['#tRec', D.rec], ['#tStop', !D.playing]]) $(id).classList.toggle('on', on);
    $('#motorLamp').classList.toggle('on', D.motor && D.playing);
    if (msg !== undefined) $('#deckNote').textContent = msg;
    else if (!D.busy) $('#deckNote').textContent = D.tape ? (D.motor && D.playing ? (D.rec ? 'Recording…' : 'Playing…') : D.playing ? 'Waiting for the computer to start the motor.' : '') : 'Pick a cassette below.';
    for (const b of $$('#deck .transport button')) b.disabled = !D.tape || D.busy;
    counterUI(); cassUI();
  }
  // what the computer is doing with the tape, in words (the stars on the screen say the same)
  let lastNote = '';
  function loadNote() {
    if (S.mode !== 'basic' || D.rec) return;
    let m = '';
    if (basic.state === 'cload' && basic.cload) {
      const r = basic.cload, n = r.bytes.length;
      m = !r.sync ? `Playing… listening for a file (${(D.pos / C.FS).toFixed(0)} s into the tape).` : `Found a file: loading, ${n} bytes so far. Stars at the top right of the screen.`;
    }
    if (m && m !== lastNote) { lastNote = m; $('#deckNote').textContent = m; }
  }
  function counterUI() { $('#deckCounter').textContent = String(Math.floor(D.pos / C.FS * 1.6) % 1000).padStart(3, '0'); cassUI(); }
  function cassUI() {
    const cv = $('#cass'), g = cv.getContext('2d'), w = cv.width = cv.clientWidth * 2, h = cv.height = cv.clientHeight * 2;
    if (!w) return;
    g.clearRect(0, 0, w, h);
    g.fillStyle = D.tape ? '#1d1a17' : '#111'; g.fillRect(0, 0, w, h);
    if (!D.tape) return;
    const f = Math.min(1, D.pos / Math.max(C.FS * 60, D.tape.cells || 1)), hub = h * 0.16, full = h * 0.42;
    const rL = Math.sqrt(hub * hub + (full * full - hub * hub) * (1 - f)), rR = Math.sqrt(hub * hub + (full * full - hub * hub) * f);
    const ang = D.pos / C.FS * 3;
    [[w * 0.3, rL, ang], [w * 0.7, rR, ang * 1.3]].forEach(([x, r, a]) => {
      g.fillStyle = '#3b2416'; g.beginPath(); g.arc(x, h / 2, r, 0, 7); g.fill();
      g.fillStyle = '#e9e4d6'; g.beginPath(); g.arc(x, h / 2, hub * 0.8, 0, 7); g.fill();
      g.strokeStyle = '#1d1a17'; g.lineWidth = 3;
      for (let k = 0; k < 6; k++) { const t = a + k * Math.PI / 3; g.beginPath(); g.moveTo(x + Math.cos(t) * hub * 0.35, h / 2 + Math.sin(t) * hub * 0.35); g.lineTo(x + Math.cos(t) * hub * 0.8, h / 2 + Math.sin(t) * hub * 0.8); g.stroke(); }
    });
    g.fillStyle = '#f3eedf'; g.fillRect(w * 0.08, h * 0.05, w * 0.84, h * 0.17);
    g.fillStyle = '#2a2a28'; g.font = `${Math.round(h * 0.11)}px "American Typewriter", "Courier New", serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(D.label.toUpperCase().slice(0, 28), w / 2, h * 0.135);
  }
  $('#tPlay').onclick = () => { D.playing = true; D.rec = false; if (D.motor) startSpeaker(); deckUI(); };
  $('#tRec').onclick = () => { D.playing = true; D.rec = true; stopSpeaker(); if (D.motor && !D.recBuf) { D.recBuf = []; D.recStart = D.pos; } deckUI(); };
  $('#tStop').onclick = () => { stopSpeaker(); if (D.rec) commitRecording(); D.playing = false; D.rec = false; deckUI(); };
  $('#tRew').onclick = () => { $('#tStop').onclick(); D.pos = 0; deckUI(); };
  $('#tFf').onclick = () => { $('#tStop').onclick(); D.pos = D.tape ? D.tape.cells : 0; deckUI(); };
  $('#vol').oninput = () => { D.vol = +$('#vol').value; $('#volV').textContent = D.vol.toFixed(1); };
  $('#amp').onclick = () => { A.on = !A.on; A.ev = []; $('#amp').classList.toggle('on', A.on); };
  $('#speaker').onclick = () => { S.speaker = !S.speaker; $('#speaker').classList.toggle('on', S.speaker); if (S.speaker) startSpeaker(); else stopSpeaker(); };
  function startSpeaker() {
    if (!S.speaker || !D.motor || !D.playing || D.rec || !D.play.length || S.src) return;
    const c = audioCtx(), b = c.createBuffer(1, D.play.length, C.FS), g = c.createGain();
    b.copyToChannel(Float32Array.from(D.play, v => recorder.gain(D.vol) * v * 0.25), 0);
    const s = c.createBufferSource(); s.buffer = b; s.playbackRate.value = S.speed; s.connect(g).connect(c.destination); g.gain.value = 0.5;
    s.start(0, Math.min(D.pos / C.FS, b.duration)); S.src = s;
  }
  function stopSpeaker() { if (S.src) { try { S.src.stop(); } catch (e) { /* already stopped */ } S.src = null; } }

  // ------------------------------------------------------------ cassettes
  const made = new Map();
  // a program's text as the computer keeps it in memory
  async function tokenise(url) {
    const text = await (await fetch(url)).text();
    const scratch = new Basic({ mem: new Uint8Array(65536), mode32() {}, relay() {} });
    for (const l of text.trim().split(/\r?\n/)) { const m = /^(\d+)\s?(.*)$/.exec(l); if (m) scratch.storeLine(+m[1], m[2]); }
    return scratch.image();
  }
  async function programTape(name, url, letter) {
    if (made.has(name)) { setTape(made.get(name), name); return; }
    const image = await tokenise(url);
    const t = newTape(name); setTape(t, name);
    await writeTape(C.encodeBytes(C.basicFile(letter, image)), Math.round(2 * C.FS), `${name} (CSAVE"${letter}")`);
    made.set(name, t); D.pos = 0; deckUI();
  }
  $('#cHang').onclick = () => programTape('Hangman', 'programs/hangman.bas', 'H');
  // the software library: one card each, a click records it onto a cassette
  const PROGS = [
    ['hangman', 'Hangman', 'H', 'Guess the word before the man hangs. 80 words, one or two players.'],
    ['snake', 'Snake', 'S', 'Arrows steer. The screen itself is the map: PEEK says what is in a square.'],
    ['breakout', 'Breakout', 'B', 'Paddle, ball and 45 bricks in the 128 × 48 block graphics, with clicks on the amp.'],
    ['lander', 'Lunar Lander', 'L', 'Gravity, thrust and fuel over a random moonscape. Land on the pad, gently.'],
    ['life', 'Life', 'G', 'Conway’s Game of Life: soup, the R-pentomino, or Gosper’s glider gun. About 3 s a generation.'],
    ['mandel', 'Mandelbrot', 'M', 'The 1985 craze on 1977 hardware. Two minutes at 1×, half a minute at 4×.'],
    ['vault', 'The Tape Vault', 'V', 'A small adventure: find the master tape in a closing computer shop. Mind the magnet.'],
    ['daisy', 'Daisy Bell', 'D', 'BASIC can only buzz; 58 bytes of machine code sing the song an IBM 7094 sang in 1961. Turn on Amp.', true],
    ['speed', 'Speed', 'Z', 'The same jobs in BASIC and in machine code, side by side: 1.5 s a frame against 1/23.', true],
    ['kaleido', 'Kaleidoscope', 'K', 'Four-way mirrored blocks, forever. Any key stops it.'],
  ];
  const progImg = new Map();
  async function progImage(id) { if (!progImg.has(id)) progImg.set(id, await tokenise(`programs/${id}.bas`)); return progImg.get(id); }
  for (const [id, name, letter, blurb, mc] of PROGS) {
    const b = document.createElement('button'); b.className = 'prog' + (mc ? ' mc' : '');
    b.innerHTML = `<b>${name}</b><i>CLOAD"${letter}"</i><span>${blurb}</span>`;
    b.onclick = () => programTape(name, `programs/${id}.bas`, letter);
    $('#progList').appendChild(b);
    progImage(id).then(im => { b.querySelector('i').textContent = `CLOAD"${letter}" · ${(im.length / 1024).toFixed(1)}K · ${Math.round(C.encodeBytes(C.basicFile(letter, im)).length / C.FS)} s`; });
  }
  $('#cBlank').onclick = () => setTape(newTape('Blank C-30'), 'Blank C-30');
  $('#cLab').onclick = () => {
    const t = lab.get();
    if (!t || !t.recorded) { deckUI('The lab has no recorded tape yet (record one in the guided steps).'); return; }
    if (t.fmt.id !== FMT.id) { deckUI(`The lab's tape is ${t.fmt.name}; this recorder takes Type I cassettes.`); return; }
    setTape(t, t.label || 'Cassette from the lab');
  };
  $('#cToLab').onclick = () => { if (D.tape && D.tape.recorded) { stop(); lab.put(D.tape); } else deckUI('Record something on this cassette first.'); };
  $('#cCas').onchange = async e => {
    const f = e.target.files[0]; if (!f) return; e.target.value = '';
    try {
      const bytes = C.casToBytes(await f.arrayBuffer()), name = f.name.replace(/\.cas$/i, '');
      const t = newTape(name); setTape(t, name);
      await writeTape(C.encodeBytes(bytes), Math.round(2 * C.FS), `${name} (from a .cas file)`);
      D.pos = 0; deckUI();
    } catch (err) { deckUI(err.message); }
  };
  $('#cSaveCas').onclick = () => {
    if (!D.play.length) { deckUI('Nothing on this cassette to read.'); return; }
    const r = C.readAll(D.play, { vol: D.vol });
    if (!r.sync) { deckUI(`At volume ${D.vol} nothing on this cassette syncs. Try another volume.`); return; }
    const out = new Uint8Array(256 + 1 + r.bytes.length); out[256] = 0xA5; out.set(r.bytes, 257);
    download(new Blob([out]), (D.label || 'cassette').replace(/[^\w -]/g, '') + '.cas');
    deckUI(`Read ${r.bytes.length} bytes at volume ${D.vol} into a .cas file.`);
  };
  $('#cSaveWav').onclick = () => { if (D.play.length) download(wavBlob([D.play.map(v => v * 0.5)]), (D.label || 'cassette').replace(/[^\w -]/g, '') + '.wav'); };
  function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

  // ------------------------------------------------------------ disks
  // The picture of the surface: what the drive has read so far, track by track. Brightness is signal strength; amber where
  // the bits are mostly zeros (one flux change a bit), green where they are mostly ones (two).
  // drawn to scale: the disk is 133 mm across, the 35 tracks a band 18 mm wide
  const MAP = 560, MC = MAP / 2, MR = 272, PXM = MR / 0.0667, BAND = DK.PITCH * PXM, R_OUT = (DK.R0 + DK.PITCH / 2) * PXM, R_IN = R_OUT - DK.TRACKS * BAND;
  const mapTrk = new Int8Array(MAP * MAP).fill(-1), mapBin = new Int16Array(MAP * MAP), mapRad = new Float32Array(MAP * MAP);
  for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
    const dx = x + 0.5 - MC, dy = y + 0.5 - MC, r = Math.hypot(dx, dy), o = y * MAP + x; mapRad[o] = r;
    if (r >= R_IN && r < R_OUT) { mapTrk[o] = Math.min(DK.TRACKS - 1, Math.floor((R_OUT - r) / BAND)); let a = Math.atan2(-dy, dx); if (a < 0) a += 2 * Math.PI; mapBin[o] = Math.min(399, Math.floor(a / (2 * Math.PI) * 400)); }
  }
  const mapCtx = $('#diskMap').getContext('2d'), mapImg = mapCtx.createImageData(MAP, MAP);
  function drawDisk() {
    const disk = drive.disk, d = mapImg.data;
    for (let o = 0; o < MAP * MAP; o++) {
      const k = o * 4, t = mapTrk[o], r = mapRad[o]; let R = 17, G = 15, B = 14;
      if (disk && r < MR) {
        if (r < 0.0143 * PXM) { R = 8; G = 8; B = 8; }                        // the hole
        else if (t < 0) { R = 58; G = 40; B = 27; }                           // oxide outside the tracks
        else {
          const tr = disk.tracks[t], bin = mapBin[o], c = bin >> 2;
          if (!tr.mapOk[c]) { const h = ((o * 2654435761) >>> 28) & 3; R = 44 + h; G = 33 + h; B = 26 + h; }   // not read yet
          else {
            const rms = tr.map[bin * 2], dens = tr.map[bin * 2 + 1];
            if (rms < 0.04) { R = 20; G = 14; B = 11; }                         // read, and nothing there
            else { const b = 0.14 + 0.86 * Math.min(1, rms / 0.5) ** 0.7, f = Math.max(0, Math.min(1, (dens - 0.95) / 1.0)); R = (255 - 135 * f) * b; G = (176 + 79 * f) * b; B = (64 + 106 * f) * b; }
          }
        }
      }
      d[k] = R; d[k + 1] = G; d[k + 2] = B; d[k + 3] = 255;
    }
    mapCtx.putImageData(mapImg, 0, 0);
    const g = mapCtx;
    if (!disk) { g.fillStyle = '#8d8b84'; g.font = '600 19px Futura, "Century Gothic", sans-serif'; g.textAlign = 'center'; g.fillText('NO DISK', MC, MC + 5); driveUI(); return; }
    // sectors that failed: red arcs
    g.lineWidth = Math.max(1.5, BAND * 0.8); g.strokeStyle = 'rgba(255,59,47,.6)';
    for (const tr of disk.tracks) for (let sct = 0; sct < DK.SECTORS; sct++) if (tr.status[sct] > 1) {
      const a0 = (10 + 305 * sct) * 128 / DK.NCELL * 2 * Math.PI, a1 = (10 + 305 * (sct + 1)) * 128 / DK.NCELL * 2 * Math.PI, rad = R_OUT - (tr.t + 0.5) * BAND;
      g.beginPath(); g.arc(MC, MC, rad, -a0, -a1, true); g.stroke();
    }
    // where magnets were set down
    g.setLineDash([5, 4]); g.strokeStyle = '#9ad7ff'; g.lineWidth = 1.5;
    for (const m of disk.marks) { const rp = m.r * PXM, x = MC + rp * Math.cos(m.theta), y = MC - rp * Math.sin(m.theta), sz = ({ fridge: 0.05, screwdriver: 0.004, neodisc: 0.01, speaker: 0.06 }[m.kind] || 0.01) * PXM; g.beginPath(); g.arc(x, y, Math.max(3, sz / 2), 0, 7); g.stroke(); }
    g.setLineDash([]);
    // hub ring, index hole, and the head: a dot on its track (sweeping round the picture while the disk turns)
    g.strokeStyle = '#b9b9b4'; g.lineWidth = 4; g.beginPath(); g.arc(MC, MC, 0.0165 * PXM, 0, 7); g.stroke();
    g.fillStyle = '#0a0a0a'; g.beginPath(); g.arc(MC + 0.0254 * PXM, MC, 5, 0, 7); g.fill();
    const hr = R_OUT - (drive.track + 0.5) * BAND;
    if (drive.motor) { g.fillStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(MC, MC); g.arc(MC, MC, R_OUT, -headAng, -headAng + 0.5, false); g.closePath(); g.fill(); }
    g.fillStyle = drive.active ? '#ff5a1f' : '#f3ead8'; g.beginPath(); g.arc(MC + hr * Math.cos(headAng), MC - hr * Math.sin(headAng), 5, 0, 7); g.fill();
    driveUI();
  }
  function driveUI(msg) {
    const disk = drive.disk;
    $('#diskLabel').textContent = disk ? `${disk.label}${disk.writeProtect ? ' · write-protected' : ''}${disk.formatted ? '' : ' · not formatted'}` : 'No disk in the drive';
    $('#driveTrack').textContent = 'T' + String(drive.track).padStart(2, '0');
    $('#dProtect').textContent = `Write-protect tab: ${disk && disk.writeProtect ? 'on' : 'off'}`; $('#dProtect').classList.toggle('on', !!(disk && disk.writeProtect));
    if (msg !== undefined) $('#driveNote').textContent = msg;
  }
  function setDisk(disk, msg) { drive.insert(disk); disk.onChange = () => { mapDirty = true; }; mapDirty = true; driveUI(msg !== undefined ? msg : 'Disk in. Type DIR to see what is on it.'); }
  const disks = new Map();
  async function gamesDisk() {
    if (!disks.has('games')) {
      const file = async url => { const im = await tokenise(url), b = new Uint8Array(im.length); b[0] = 0xFF; b.set(im.subarray(0, im.length - 1), 1); return b; };
      const files = []; for (const [id] of PROGS) files.push([`${id.toUpperCase().slice(0, 8)}/BAS`, await file(`programs/${id}.bas`)]);
      const ram = await buildImage('GAMES', files);
      disks.set('games', Disk.fromSectors('Games disk', (t, sct) => ram.sector(t, sct)));
    }
    setDisk(disks.get('games'), 'Games disk in. Type DIR, or RUN "HANGMAN/BAS".');
  }
  $('#kGames').onclick = gamesDisk; $('#gDisk').onclick = gamesDisk;
  $('#kEmpty').onclick = async () => { const ram = await buildImage('MYDISK', []); setDisk(Disk.fromSectors('My disk', (t, sct) => ram.sector(t, sct)), 'A formatted, empty disk. SAVE "NAME/BAS" puts your program on it.'); };
  $('#kRaw').onclick = () => setDisk(new Disk({ label: 'New disk' }), 'A brand-new disk: nothing on it at all. Type FORMAT before using it.');
  $('#kOpen').onchange = async e => {
    const f = e.target.files[0]; if (!f) return; e.target.value = '';
    const b = new Uint8Array(await f.arrayBuffer());
    if (b.length !== DK.TRACKS * DK.SECTORS * DK.SECSIZE) { driveUI(`That file is ${b.length} bytes. This drive takes 35-track single-density images (.dsk in the plain "JV1" layout, 89,600 bytes).`); return; }
    const ram = new RamIO(b); setDisk(Disk.fromSectors(f.name.replace(/\.[^.]*$/, ''), (t, sct) => ram.sector(t, sct)), 'Written onto a fresh disk. Type DIR.');
  };
  let surveying = false;
  async function survey(then) {
    const disk = drive.disk;
    if (!disk || surveying) return null;
    if (!disk.formatted) { driveUI('This disk has never been written: there is nothing to read.'); return null; }
    surveying = true; driveUI('Reading the whole surface: track 1 of 35…');
    try {
      const r = await drive.survey(t => driveUI(`Reading the whole surface: track ${Math.min(35, t + 2)} of 35…`));
      driveUI(r.bad.length ? `${r.bad.length} of 350 sectors can't be read (outlined in red).` : 'All 350 sectors read cleanly.');
      return r;
    } catch (err) { driveUI('Stopped: ' + (err.message === 'NR' ? 'the disk was taken out.' : err.message)); return null; } finally { surveying = false; mapDirty = true; }
  }
  $('#dScan').onclick = () => survey();
  $('#kSave').onclick = async () => {
    const disk = drive.disk, r = await survey(); if (!r) return;
    download(new Blob([r.image]), (disk.label || 'disk').replace(/[^\w -]/g, '') + '.dsk');
    driveUI(`Saved as a .dsk file${r.bad.length ? `; ${r.bad.length} unreadable sectors are filled with what could be read` : ''}.`);
  };
  $('#dProtect').onclick = () => { if (drive.disk) { drive.disk.writeProtect = !drive.disk.writeProtect; driveUI(); } };
  $('#dSound').onclick = () => { dsound.on = !dsound.on; $('#dSound').classList.toggle('on', dsound.on); if (!dsound.on) dsound.motor(false); };
  // a magnet: pick one, then tap the picture where it is set down
  let kmag = null;
  $$('#kMag button').forEach(b => b.onclick = () => { kmag = kmag === b.dataset.kmag ? null : b.dataset.kmag; $$('#kMag button').forEach(x => x.classList.toggle('on', x.dataset.kmag === kmag)); $('#kMagNote').textContent = kmag ? `${MAGNETS[kmag].name}: ${MAGNETS[kmag].note}. Now tap the picture of the disk where you want to set it down.` : 'Pick a magnet, then tap the picture of the disk where you want to set it down.'; });
  $('#kMagDist').oninput = () => { const v = +$('#kMagDist').value; $('#kMagDistV').textContent = v ? `${v} mm` : 'touching'; };
  $('#diskMap').addEventListener('pointerdown', e => {
    const disk = drive.disk; if (!disk) return;
    if (!kmag) { $('#kMagNote').textContent = 'Pick a magnet first (below, under Disks), then tap the disk.'; return; }
    const rc = e.currentTarget.getBoundingClientRect(), x = (e.clientX - rc.left) / rc.width * MAP - MC, y = (e.clientY - rc.top) / rc.height * MAP - MC;
    const r = Math.hypot(x, y) / PXM, dist = +$('#kMagDist').value * 1e-3, res = disk.addMagnet(kmag, r, Math.atan2(-y, x), dist);
    const msg = `${MAGNETS[kmag].name} set down ${dist ? `${dist * 1e3} mm above` : 'on'} the jacket and lifted off: up to ${(res.peak * 40).toFixed(res.peak * 40 < 10 ? 1 : 0)} kA/m at the coating (its particles switch at about 24). ` +
      (res.tracks ? `Strong enough to disturb ${res.tracks} track${res.tracks > 1 ? 's' : ''}. Read the surface, or load something, to see what survived.` : 'Too weak to switch anything.');
    $('#kMagNote').textContent = msg; driveUI(res.tracks ? 'A magnet has been near this disk.' : undefined); mapDirty = true;
  });

  // ------------------------------------------------------------ a real cassette recorder on the audio jacks
  // Out: the computer's pulses played through the Mac's output. In: the Mac's input, conditioned, through the data separator,
  // straight into the computer's reader. The input is open only during CLOAD or a level test.
  function realRelay(on) {
    if (on && basic.state === 'cload') startLine('load');
    else if (!on && R.mode === 'load') stopLine();
  }
  function playOut(wave, done) {
    stopOut();
    const c = audioCtx(), b = c.createBuffer(1, wave.length + C.FS, C.FS), g = c.createGain();
    b.copyToChannel(wave, 0, Math.round(0.5 * C.FS)); g.gain.value = 10 ** (R.levelDb / 20);
    const src = c.createBufferSource(); src.buffer = b; src.connect(g).connect(c.destination);
    src.onended = () => { if (R.out === src) { R.out = null; rNote(''); $('#rPlayHang').textContent = 'Play it out of the Mac'; if (done) done(); } };
    src.start(); R.out = src; R.outEnd = c.currentTime + b.duration;
  }
  function stopOut() { if (R.out) { const s = R.out; R.out = null; try { s.stop(); } catch (e) { /* done */ } } }
  function realSave(file) {
    const wave = C.encodeBytes(file);
    rNote(`Playing ${file.length} bytes out of the Mac (${(wave.length / C.FS + 1).toFixed(0)} s). Keep the recorder recording.`);
    playOut(wave, () => { rNote('Saved out of the Mac. Stop the recorder.'); basic.saveDone(); });
  }
  // what goes out of the jack: one program, or all of them one after another with three seconds between (a compilation tape)
  for (const [id, name, letter] of PROGS) { const o = document.createElement('option'); o.value = id; o.textContent = `${name} (CLOAD"${letter}")`; $('#rProg').appendChild(o); }
  { const o = document.createElement('option'); o.value = '*'; o.textContent = 'All of them, one after another'; $('#rProg').appendChild(o); }
  async function progWave(sel) {
    const list = sel === '*' ? PROGS : PROGS.filter(p => p[0] === sel), parts = [];
    for (const [id, , letter] of list) parts.push(C.encodeBytes(C.basicFile(letter, await progImage(id))));
    const gap = Math.round(3 * C.FS), out = new Float32Array(parts.reduce((a, p) => a + p.length, 0) + gap * (parts.length - 1)); let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length + gap; }
    return out;
  }
  const progLabel = () => $('#rProg').selectedOptions[0].textContent.replace(/ \(.*$/, '');
  async function progLen() { const w = await progWave($('#rProg').value), s = Math.round(w.length / C.FS + 1); $('#rLen').textContent = `(${s >= 120 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`})`; }
  $('#rProg').onchange = progLen; progLen();
  $('#rPlayHang').onclick = async () => {
    if (R.out) { stopOut(); rNote('Stopped.'); $('#rPlayHang').textContent = 'Play it out of the Mac'; return; }
    const w = await progWave($('#rProg').value); playOut(w); $('#rPlayHang').textContent = 'Stop';
    rNote(`Playing ${progLabel()} out of the Mac: ${(w.length / C.FS + 1).toFixed(0)} s. When it ends, stop the recorder.`);
  };
  $('#rWav').onclick = async () => { const w = await progWave($('#rProg').value), pad = new Float32Array(w.length + C.FS * 2); pad.set(w.map(v => 0.8 * v), C.FS); download(wavBlob([pad]), `${$('#rProg').value === '*' ? 'magnetone-compilation' : $('#rProg').value}-cassette.wav`); };
  $('#rLevel').oninput = () => { R.levelDb = +$('#rLevel').value; $('#rLevelV').textContent = `${R.levelDb < 0 ? '−' : ''}${Math.abs(R.levelDb)} dB`; };
  $('#rOn').onchange = () => {
    R.on = $('#rOn').checked;
    if (R.on) { $('#tStop').onclick(); rNote('The real recorder is in use: CSAVE plays out of the Mac, CLOAD listens to its input.'); }
    else { stopLine(); stopOut(); rNote('Back to the cassette deck above.'); }
    deckUI();
  };
  $('#rBare').onchange = () => { R.bare = $('#rBare').checked; };
  $('#rDev').onchange = () => { R.dev = $('#rDev').value; try { localStorage.setItem('magnetone.linein', R.dev); } catch (e) { /* no storage */ } };
  async function listDevices() {
    try {
      const ds = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput'), sel = $('#rDev');
      sel.innerHTML = '<option value="">Default input</option>' + ds.filter(d => d.deviceId && d.deviceId !== 'default').map(d => `<option value="${d.deviceId}">${(d.label || 'Input').replace(/</g, '&lt;')}</option>`).join('');
      sel.value = ds.some(d => d.deviceId === R.dev) ? R.dev : '';
    } catch (e) { /* no list */ }
  }
  async function startLine(mode) {
    stopLine();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { rNote('This browser offers no audio input.'); if (mode === 'load') basic.breakKey(); return; }
    R.mode = mode; R.cond = new Conditioner(); R.sep = new Separator(); R.t0 = performance.now(); R.found = false;
    const line = R.line = new LineIn();
    try {
      await line.start(audioCtx(), R.dev, block => {
        if (R.line !== line) return;
        if (window.__lineTap) window.__lineTap(block);   // for tests
        let y = R.cond.run(block);
        const z = R.sep.run(y);
        if (!R.bare) y = z;
        if (R.mode === 'load' && basic.state === 'cload') for (let i = 0; i < y.length; i++) basic.tapeSample(y[i]);
        if (R.line === line) meter();
      });
    } catch (e) {
      R.line = null; R.mode = null;
      rNote(e && e.name === 'NotAllowedError' ? 'The browser was not allowed to use the audio input. Allow it (the address bar’s site settings) and try again.' : `The audio input could not be opened (${(e && e.message) || e}).`);
      if (mode === 'load') basic.breakKey();
      return;
    }
    if (R.line !== line) { line.stop(); return; }
    listDevices();
    rNote(mode === 'load' ? `Listening to ${line.label}. Press play on the recorder.` : `Testing ${line.label}. Press play on the recorder and set its volume.`);
    $('#rTest').textContent = mode === 'test' ? 'Stop the test' : 'Test the level';
  }
  function stopLine() {
    if (R.line) { R.line.stop(); R.line = null; }
    R.mode = null; $('#rTest').textContent = 'Test the level'; $('#rBar').style.width = '0'; $('.rmeter b').textContent = '';
  }
  function meter() {
    const pk = R.cond.peak, db = pk > 0 ? 20 * Math.log10(pk) : -99, w = Math.max(0, Math.min(100, (db + 50) / 50 * 100));
    R.pkHold = Math.max(w, (R.pkHold || 0) * 0.92); $('#rBar').style.width = R.pkHold.toFixed(0) + '%';
    const locked = R.sep.locked, msg = R.cond.clipped ? 'Too loud: the input is clipping. Turn the recorder down.' : db < -45 ? 'Silence (or very quiet).' : locked ? `Hearing pulses${R.mode === 'load' && basic.cload && basic.cload.sync ? ', file found: loading' : ''}. Peak ${db.toFixed(0)} dBFS.` : `Sound, but no pulses yet. Peak ${db.toFixed(0)} dBFS.`;
    $('.rmeter b').textContent = msg;
    if (R.mode === 'test' && performance.now() - R.t0 > 120000) stopLine();
  }
  $('#rTest').onclick = () => { if (R.mode === 'test') stopLine(); else if (R.mode !== 'load') startLine('test'); };
  document.addEventListener('visibilitychange', () => { if (document.hidden && R.line) { const was = R.mode; stopLine(); if (was === 'load' && basic.state === 'cload') basic.breakKey(); rNote('The input was closed when the page went to the background.'); } });
  function rNote(m) { $('#rNote').textContent = m; }
  try { R.dev = localStorage.getItem('magnetone.linein') || ''; } catch (e) { /* no storage */ }

  // ------------------------------------------------------------ machine controls
  function machineUI() {
    $('#mRom').classList.toggle('on', S.mode === 'rom'); $('#mBasic').classList.toggle('on', S.mode === 'basic');
    $('#mRom').disabled = !S.rom;
    $('#romNote').textContent = S.rom ? 'Your ROM is loaded (it stays in this browser).' : 'Have a dump of the 12 KB ROM from your own machine? Load it to run the original BASIC and machine-code tapes.';
    $$('#speedChips button').forEach(b => b.classList.toggle('on', +b.dataset.s === S.speed));
  }
  $('#mReset').onclick = () => {
    stopSpeaker(); S.save = null; motor(false); mem.fill(0x20, 0x3C00, 0x4000); screen.mode32 = false;
    if (S.mode === 'rom' && S.z80) { S.z80.reset(); S.hal.tStateCount = 0; S.cassT = 0; mem.fill(0, 0x4000, 0x8000); } else { basic.reset(); basic.boot(); }
  };
  $('#mBasic').onclick = () => { if (S.mode === 'basic') return; S.mode = 'basic'; motor(false); mem.fill(0x20, 0x3C00, 0x4000); basic.reset(); basic.boot(); machineUI(); };
  $('#mRom').onclick = () => { if (S.rom) startRom(S.rom); };
  $('#romFile').onchange = async e => {
    const f = e.target.files[0]; if (!f) return; e.target.value = '';
    const b = new Uint8Array(await f.arrayBuffer());
    if (b.length < 0x3000) { $('#romNote').textContent = `That file is ${b.length} bytes; the ROM is 12,288.`; return; }
    try { localStorage.setItem('magnetone.rom', btoa(String.fromCharCode(...b.slice(0, 0x3000)))); } catch (err) { /* private mode: keep it for this visit */ }
    await startRom(b);
  };
  $('#romForget').onclick = () => { try { localStorage.removeItem('magnetone.rom'); } catch (err) { /* nothing stored */ } S.rom = null; $('#mBasic').onclick(); machineUI(); };
  $$('#speedChips button').forEach(b => b.onclick = () => { S.speed = +b.dataset.s; stopSpeaker(); startSpeaker(); machineUI(); });
  try { const r = localStorage.getItem('magnetone.rom'); if (r) S.rom = Uint8Array.from(atob(r), c => c.charCodeAt(0)); } catch (err) { /* no storage */ }

  // ------------------------------------------------------------ the first-time walkthrough, under the recorder; it follows along
  const guide = { step: 0, loaded: false };
  function guideShow(on) { $('#guide').hidden = !on; $('#guideOpen').hidden = on; if (on) guideMark(); }
  function guideMark() { $$('#guideSteps li').forEach((li, i) => { li.classList.toggle('done', i < guide.step); li.classList.toggle('now', i === guide.step); }); }
  function guideTrack() {
    if ($('#guide').hidden || S.mode !== 'basic') return;
    let s = guide.step;
    if (s === 0 && basic.state !== 'boot') s = 1;
    if (s <= 1 && D.tape && D.label === 'Hangman' && D.tape.recorded && !D.busy) s = Math.max(s, 2);
    if (s === 2 && basic.state === 'cload') s = 3;
    if (s === 3 && basic.state === 'ready' && basic.lines.length) s = 4;
    if (s === 4 && basic.state !== 'ready' && basic.state !== 'cload' && basic.lines.length) s = 5;
    if (s !== guide.step) { guide.step = s; guideMark(); }
  }
  $('#guideClose').onclick = () => { guideShow(false); try { localStorage.setItem('magnetone.guideSeen', '1'); } catch (e) { /* no storage */ } };
  $('#guideOpen').onclick = () => guideShow(true);
  $('#gHang').onclick = () => $('#cHang').onclick();
  let seen = false; try { seen = localStorage.getItem('magnetone.guideSeen') === '1'; } catch (e) { /* no storage */ }
  guideShow(!seen);
  setInterval(guideTrack, 250);

  machineUI(); deckUI();
  window.magnetoneComputer = { basic, state: S, mem, drive, usr: U };   // for poking around from the console
  return {
    show() { start(); deckUI(); mapDirty = true; },
    hide() { stop(); stopLine(); stopOut(); },
    // a cassette coming back from the lab (magnets, shelf…): re-read what it now plays
    returned(t) { if (D.tape === t) { refreshPlay(); deckUI('Back from the lab.'); } },
  };
}
