// The tape computer: screen, keyboard, its BASIC (or a ROM you supply, run on an emulated Z80), and the cassette recorder
// beside it, whose cassettes are particle tapes like every other tape in Magnetone.
import * as T from '../tape-core.js';
import { Tape } from '../tape.js';
import * as C from './cassette.js';
import { Basic } from './basic.js';
import { Screen } from './screen.js';
import { audioCtx, wavBlob } from '../audio.js';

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
  let comparator = new C.Comparator();

  // ------------------------------------------------------------ the built-in BASIC
  const io = {
    mem, threshold: comparator.thr,
    mode32: on => { screen.mode32 = on; },
    relay: on => motor(on),
    save: file => { S.save = { wave: C.encodeBytes(file), pos: 0 }; },
    inp: p => (p === 0xFF ? (S.latch ? 0xFF : 0x7F) : 0xFF),
  };
  const basic = new Basic(io);
  basic.boot();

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
      basic.tick(budget);
      S.sampFrac += dt * C.FS; const n = Math.floor(S.sampFrac); S.sampFrac -= n;
      for (let i = 0; i < n; i++) tapeSample();
      screen.cursor = (basic.state === 'ready' || basic.state === 'input' || basic.state === 'boot') ? basic.cursor : -1;
    } else if (S.z80) {
      const h = S.hal, target = h.tStateCount + dt * C.CPU_HZ;
      while (h.tStateCount < target) S.z80.step();
      catchUp(); screen.cursor = -1;
    }
    screen.draw(mem);
    if (D.motor && D.playing && !D.busy) { counterUI(); loadNote(); }
    if (S.running) requestAnimationFrame(frame);
  }
  function start() { if (!S.running) { S.running = true; S.last = 0; requestAnimationFrame(frame); } }
  function stop() { S.running = false; stopSpeaker(); }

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
  async function programTape(name, url, letter) {
    if (made.has(name)) { setTape(made.get(name), name); return; }
    const text = await (await fetch(url)).text();
    const scratch = new Basic({ mem: new Uint8Array(65536), mode32() {}, relay() {} });
    for (const l of text.trim().split(/\r?\n/)) { const m = /^(\d+)\s?(.*)$/.exec(l); if (m) scratch.storeLine(+m[1], m[2]); }
    const t = newTape(name); setTape(t, name);
    await writeTape(C.encodeBytes(C.basicFile(letter, scratch.image())), Math.round(2 * C.FS), `${name} (CSAVE"${letter}")`);
    made.set(name, t); D.pos = 0; deckUI();
  }
  $('#cHang').onclick = () => programTape('Hangman', 'programs/hangman.bas', 'H');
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
  window.magnetoneComputer = { basic, state: S, mem };   // for poking around from the console
  return {
    show() { start(); deckUI(); },
    hide() { stop(); },
    // a cassette coming back from the lab (magnets, shelf…): re-read what it now plays
    returned(t) { if (D.tape === t) { refreshPlay(); deckUI('Back from the lab.'); } },
  };
}
