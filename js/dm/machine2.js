// The disk computer's page: a 1983-style 6502 machine with a 5¼-inch and a 3½-inch drive, both writing on particle disks.
import * as D from '../disk-core.js';
import { Disk } from '../machine/floppy.js';
import { MAGNETS } from '../magnet.js';
import { audioCtx } from '../audio.js';
import { Screen2 } from './screen2.js';
import { Basic2 } from './basic2.js';
import { GDrive, diskFromBlocks, blocksOf } from './gdrive.js';
import { Volume, DriveBlocks, RamBlocks, buildVolume } from './volume.js';
import { makeBox } from './diskbox.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const STMTS_PER_S = 1400, MAP = 560, MC = MAP / 2;
const KEYS = [['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', ':', '-'], ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '=', '←'], ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', '"', 'RETURN'], ['Z', 'X', 'C', 'V', 'B', 'N', 'M', ',', '.', '/', '?', '$'], ['BREAK', '(', ')', 'SPACE', '+', '*', '<', '>']];
// a 5¼-inch image in the older sector order: which sector of the file each physical sector is
const DOS_OF_PHYS = [0, 7, 14, 6, 13, 5, 12, 4, 11, 3, 10, 2, 9, 1, 8, 15], PS = [[0, 2], [4, 6], [8, 10], [12, 14], [1, 3], [5, 7], [9, 11], [13, 15]];

export function initDiskMachine({ pool }) {
  const scr = new Screen2($('#crt2'));
  const S = { running: false, last: 0, frac: 0, speed: 1, shown: false };
  // ------------------------------------------------------------ the drives' clock and sounds
  const sleepers = []; let simT = 0;
  const clock = { now: () => simT, sleep: sec => new Promise(res => sleepers.push({ at: simT + Math.max(0, sec), res })) };
  const snd = {
    on: true, hum: {},
    noise(c) { if (!this.buf) { this.buf = c.createBuffer(1, c.sampleRate, c.sampleRate); const d = this.buf.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } return this.buf; },
    knock(f0, f1, gain, dur, nf) {
      if (!this.on || !S.shown) return;
      const c = audioCtx(), t = c.currentTime, n = c.createBufferSource(), bp = c.createBiquadFilter(), g = c.createGain(), o = c.createOscillator(), g2 = c.createGain();
      n.buffer = this.noise(c); bp.type = 'bandpass'; bp.frequency.value = nf; bp.Q.value = 1.4; g.gain.setValueAtTime(gain * 0.7, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur * 0.7);
      n.connect(bp).connect(g).connect(c.destination); n.start(t, Math.random() * 0.5); n.stop(t + dur);
      o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur * 0.8); g2.gain.setValueAtTime(gain, t); g2.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g2).connect(c.destination); o.start(t); o.stop(t + dur + 0.01);
    },
    step(kind, bang) { if (kind === '525') { if (bang) this.knock(210, 90, 0.34, 0.05, 1100); else this.knock(150, 62, 0.2, 0.045, 1700); } else this.knock(420, 240, 0.07, 0.02, 3200); },
    eject() { this.knock(120, 50, 0.3, 0.12, 700); setTimeout(() => this.knock(300, 180, 0.12, 0.05, 2400), 140); },
    bell() { if (!this.on || !S.shown) return; const c = audioCtx(), t = c.currentTime, o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = 1000; g.gain.setValueAtTime(0.06, t); g.gain.setValueAtTime(0.06, t + 0.09); g.gain.linearRampToValueAtTime(0, t + 0.1); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.11); },
    click() { if (!this.on || !S.shown) return; const c = audioCtx(), t = c.currentTime, o = c.createOscillator(), g = c.createGain(); o.type = 'square'; o.frequency.value = 60; g.gain.setValueAtTime(0.08, t); g.gain.linearRampToValueAtTime(0, t + 0.004); o.connect(g).connect(c.destination); o.start(t); o.stop(t + 0.006); },
    // the spindle: a low whirr on the 5¼-inch; a higher note on the 3½-inch that moves with the zone's speed
    motor(kind, on, rpm) {
      const h = this.hum[kind];
      if (on && this.on && S.shown) {
        const c = audioCtx(), t = c.currentTime, f = kind === '525' ? 97 : rpm / 60 * 36;
        if (h) { h.o.frequency.setTargetAtTime(f, t, 0.05); return; }
        const n = c.createBufferSource(), lp = c.createBiquadFilter(), g = c.createGain(), o = c.createOscillator(), og = c.createGain();
        n.buffer = this.noise(c); n.loop = true; lp.type = 'lowpass'; lp.frequency.value = kind === '525' ? 520 : 1500; g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(kind === '525' ? 0.05 : 0.02, t + 0.3);
        o.type = 'triangle'; o.frequency.value = f; og.gain.setValueAtTime(0.0001, t); og.gain.linearRampToValueAtTime(kind === '525' ? 0.018 : 0.012, t + 0.3);
        n.connect(lp).connect(g).connect(c.destination); o.connect(og).connect(c.destination); n.start(); o.start();
        this.hum[kind] = { n, o, g, og };
      } else if (!on && h) {
        const c = audioCtx(), t = c.currentTime; delete this.hum[kind];
        h.g.gain.cancelScheduledValues(t); h.g.gain.setTargetAtTime(0.0001, t, 0.12); h.og.gain.setTargetAtTime(0.0001, t, 0.12);
        setTimeout(() => { try { h.n.stop(); h.o.stop(); } catch (e) { /* already stopped */ } }, 800);
      }
    },
    quiet() { this.motor('525', false); this.motor('35', false); },
  };
  // ------------------------------------------------------------ a drive and its picture
  function makeUnit(kind, slot, root) {
    const q = s => root.querySelector(s), U = { kind, slot, dirty: true, at: 0, sideView: 0, headAng: 0, surveying: false };
    const drive = U.drive = new GDrive({ kind, pool, clock, hooks: {
      step: (t, bang) => { snd.step(kind, bang); U.dirty = true; }, motor: (on, rpm) => { snd.motor(kind, on, rpm); U.dirty = true; },
      busy: on => { q('.lamp').classList.toggle('on', on); }, change: what => { if (what === 'out') snd.eject(); U.dirty = true; },
    } });
    const p = drive.p, PXM = (MAP / 2 - 8) / p.diskR, cv = q('canvas'), g = cv.getContext('2d'), img = g.createImageData(MAP, MAP);
    cv.width = MAP; cv.height = MAP;
    // which track (of each side) and what angle every pixel of the picture shows
    const trk = [new Int16Array(MAP * MAP).fill(-1), new Int16Array(MAP * MAP).fill(-1)], ang = new Float32Array(MAP * MAP), rad = new Float32Array(MAP * MAP);
    for (let y = 0; y < MAP; y++) for (let x = 0; x < MAP; x++) {
      const dx = x + 0.5 - MC, dy = y + 0.5 - MC, r = Math.hypot(dx, dy) / PXM, o = y * MAP + x; rad[o] = r; let a = Math.atan2(-dy, dx); if (a < 0) a += 2 * Math.PI; ang[o] = a / (2 * Math.PI);
      for (let sd = 0; sd < p.sides; sd++) { const t = Math.round((p.rOf[sd] - r) / p.pitch); if (t >= 0 && t < p.tracks && Math.abs(p.rOf[sd] - t * p.pitch - r) <= p.pitch / 2) trk[sd][o] = kind === '35' ? t * 2 + sd : t; }
    }
    const SZ = { fridge: 0.05, screwdriver: 0.004, neodisc: 0.01, speaker: 0.06 };
    U.draw = () => {
      const disk = drive.disk, d = img.data, tk = trk[U.sideView];
      for (let o = 0; o < MAP * MAP; o++) {
        const k = o * 4, r = rad[o]; let R = 17, G = 15, B = 14;
        if (disk && r < p.diskR) {
          if (r < p.holeR) { R = 8; G = 8; B = 8; }
          else if (tk[o] < 0) { R = 58; G = 40; B = 27; }
          else {
            const tr = disk.tracks[tk[o]], bin = Math.min(tr.nch * 4 - 1, Math.floor(ang[o] * tr.nch * 4));
            if (!tr.mapOk[bin >> 2]) { const h = ((o * 2654435761) >>> 28) & 3; R = 44 + h; G = 33 + h; B = 26 + h; }
            else {
              const rms = tr.map[bin * 2], dens = tr.map[bin * 2 + 1];
              if (rms < 0.04) { R = 20; G = 14; B = 11; }
              else { const b = 0.14 + 0.86 * Math.min(1, rms / 0.5) ** 0.7, f = Math.max(0, Math.min(1, (dens - 0.95) / 0.75)); R = (255 - 135 * f) * b; G = (176 + 79 * f) * b; B = (64 + 106 * f) * b; }
            }
          }
        }
        d[k] = R; d[k + 1] = G; d[k + 2] = B; d[k + 3] = 255;
      }
      g.putImageData(img, 0, 0);
      if (!disk) { g.fillStyle = '#8d8b84'; g.font = '600 20px Futura, "Century Gothic", sans-serif'; g.textAlign = 'center'; g.fillText('NO DISK', MC, MC + 6); U.ui(); return; }
      // sectors that failed, where the drive could tell where they are; a track with nothing readable gets a thin ring
      g.strokeStyle = 'rgba(255,59,47,.65)';
      for (const tr of disk.tracks) {
        if (kind === '35' && (tr.t & 1) !== U.sideView) continue;
        const rr = p.rOf[tr.t] * PXM, n = tr.status.length; if (!tr.status.some(v => v > 1)) continue;
        if (tr.sec0 === null || tr.sec0 === undefined) { g.lineWidth = 1; g.beginPath(); g.arc(MC, MC, rr, 0, 7); g.stroke(); continue; }
        g.lineWidth = Math.max(1.5, p.pitch * PXM * 0.8);
        for (let s = 0; s < n; s++) if (tr.status[s] > 1) { const slot = tr.slots ? tr.slots.indexOf(s) : s, a0 = (tr.sec0 / tr.n + slot / n) * 2 * Math.PI, a1 = a0 + 2 * Math.PI / n; g.beginPath(); g.arc(MC, MC, rr, -a0, -a1, true); g.stroke(); }
      }
      g.setLineDash([5, 4]); g.strokeStyle = '#9ad7ff'; g.lineWidth = 1.5;
      for (const m of disk.marks) { const rp = m.r * PXM, sz = (SZ[m.kind] || 0.01) * PXM; g.beginPath(); g.arc(MC + rp * Math.cos(m.theta), MC - rp * Math.sin(m.theta), Math.max(3, sz / 2), 0, 7); g.stroke(); }
      g.setLineDash([]);
      g.strokeStyle = '#b9b9b4'; g.lineWidth = 4; g.beginPath(); g.arc(MC, MC, (p.holeR + 0.002) * PXM, 0, 7); g.stroke();
      if (kind === '525') { g.fillStyle = '#0a0a0a'; g.beginPath(); g.arc(MC + 0.0254 * PXM, MC, 5, 0, 7); g.fill(); }
      const hr = p.rOf[drive.idx(drive.track, kind === '35' ? U.sideView : 0)] * PXM;
      if (drive.motor) { g.fillStyle = 'rgba(255,255,255,.07)'; g.beginPath(); g.moveTo(MC, MC); g.arc(MC, MC, p.rOf[0] * PXM + 3, -U.headAng, -U.headAng + 0.5, false); g.closePath(); g.fill(); }
      g.fillStyle = drive.active ? '#ff5a1f' : '#f3ead8'; g.beginPath(); g.arc(MC + hr * Math.cos(U.headAng), MC - hr * Math.sin(U.headAng), 5, 0, 7); g.fill();
      U.ui();
    };
    U.ui = msg => {
      const disk = drive.disk;
      q('.decklabel').textContent = disk ? `${disk.label}${disk.writeProtect ? ' · write-protected' : ''}${disk.tracks.some(tr => tr.passes.some(x => x.kind === 'w')) ? '' : ' · not formatted'}` : 'No disk in the drive';
      q('.counter').textContent = (drive.calibrated ? 'T' + String(drive.track).padStart(2, '0') : 'T??') + (kind === '35' ? ` ${'AB'[drive.side]} ${Math.round(drive.rpm())}` : '');
      const wp = q('[data-a=protect]'); wp.textContent = `Write-protect: ${disk && disk.writeProtect ? 'on' : 'off'}`; wp.classList.toggle('on', !!(disk && disk.writeProtect));
      if (msg !== undefined) q('.hint').textContent = msg;
    };
    U.insert = (disk, msg) => { if (drive.disk) drive.eject(); drive.insert(disk); disk.onChange = () => { U.dirty = true; }; U.dirty = true; U.ui(msg !== undefined ? msg : 'Disk in. Type CATALOG to see what is on it.'); };
    U.survey = async () => {
      const disk = drive.disk; if (!disk || U.surveying) return null;
      if (!disk.tracks.some(tr => tr.passes.length)) { U.ui('This disk has never been written: there is nothing to read.'); return null; }
      U.surveying = true; U.ui('Reading the whole surface…');
      try {
        const r = await drive.survey((i, n) => { if (kind === '35') U.sideView = i & 1; U.ui(`Reading the whole surface: ${kind === '35' ? `track ${(i >> 1) + 1} of 80, side ${'AB'[i & 1]}` : `track ${i + 1} of ${n}`}…`); });
        U.ui(r.badSectors ? `${r.badSectors} sectors can't be read (in red where the drive could find them).` : `All ${blocksOf(p)} blocks read cleanly.`);
        return r;
      } catch (err) { U.ui('Stopped: the disk was taken out.'); return null; } finally { U.surveying = false; U.dirty = true; }
    };
    q('[data-a=eject]').onclick = () => { if (drive.disk) { drive.eject(); U.ui('The drive is empty.'); if (U.onEject) U.onEject(); } };
    q('[data-a=scan]').onclick = () => U.survey();
    q('[data-a=protect]').onclick = () => { if (drive.disk) { drive.disk.writeProtect = !drive.disk.writeProtect; U.ui(); } };
    if (kind === '35') $$('#sideChips button').forEach(b => b.onclick = () => { U.sideView = +b.dataset.side; U.dirty = true; });
    cv.addEventListener('pointerdown', e => {
      const disk = drive.disk; if (!disk) return;
      if (!kmag) { $('#qMagNote').textContent = 'Pick a magnet first (under Disks, below), then tap a disk.'; return; }
      const rc = cv.getBoundingClientRect(), x = (e.clientX - rc.left) / rc.width * MAP - MC, y = (e.clientY - rc.top) / rc.height * MAP - MC, dist = +$('#qMagDist').value * 1e-3;
      const res = disk.addMagnet(kmag, Math.hypot(x, y) / PXM, Math.atan2(-y, x), dist), kam = res.peak * 40, hc = Math.round(p.hkMed * 40);
      $('#qMagNote').textContent = `${MAGNETS[kmag].name} set down ${dist ? `${dist * 1e3} mm above` : 'on'} the ${kind === '525' ? 'jacket' : 'shell'} and lifted off: up to ${kam.toFixed(kam < 10 ? 1 : 0)} kA/m at the coating (its particles switch at about ${hc}). ` +
        (res.tracks ? `Strong enough to disturb ${res.tracks} ${kind === '35' ? 'tracks (both sides counted)' : 'tracks'}. Read the surface, or load something, to see what survived.` : 'Too weak to switch anything.');
      U.ui(res.tracks ? 'A magnet has been near this disk.' : undefined); U.dirty = true;
    });
    return U;
  }
  let kmag = null;
  const U5 = makeUnit('525', 6, $('#drv525')), U3 = makeUnit('35', 5, $('#drv35')), units = { 6: U5, 5: U3 };
  const vols = { 6: new Volume(new DriveBlocks(U5.drive)), 5: new Volume(new DriveBlocks(U3.drive)) };
  const basic = new Basic2({ scr, vol: s => vols[s], hasDisk: s => !!units[s].drive.disk, bell: () => snd.bell(), click: () => snd.click() });

  // ------------------------------------------------------------ running
  function frame(t) {
    const dt = Math.min(0.1, (t - (S.last || t)) / 1000) * S.speed; S.last = t;
    S.frac += dt * STMTS_PER_S; const budget = Math.floor(S.frac); S.frac -= budget;
    basic.tick(budget);
    scr.cursorOn = basic.cursor; scr.draw(t);
    simT += dt;
    if (sleepers.length) for (let i = sleepers.length - 1; i >= 0; i--) if (sleepers[i].at <= simT) sleepers.splice(i, 1)[0].res();
    for (const U of [U5, U3]) {
      const dr = U.drive; dr.idle();
      if (dr.motor) { U.headAng = dr.angle() / dr.p.ncOf[dr.idx()] * 2 * Math.PI; if (dr.kind === '35' && dr.active && !U.surveying) U.sideView = dr.side; }
      if ((U.dirty || dr.motor) && t - U.at > 66) { U.at = t; U.dirty = false; U.draw(); if (dr.kind === '35') $$('#sideChips button').forEach(b => b.classList.toggle('on', +b.dataset.side === U.sideView)); }
    }
    if (S.running) requestAnimationFrame(frame);
  }
  let booted = false;
  const start = () => { if (!S.running) { S.running = true; S.last = 0; requestAnimationFrame(frame); } if (!booted) { booted = true; basic.boot(); } };
  const stop = () => { S.running = false; snd.quiet(); };

  // ------------------------------------------------------------ keys
  addEventListener('keydown', e => {
    if ($('#diskcomp').hidden || e.metaKey || e.altKey) return;
    if (e.target.closest && e.target.closest('input:not([type=file]), select, textarea')) return;
    let c = null;
    if (e.ctrlKey) { if (e.key.toLowerCase() === 'c') c = 3; else return; }
    else if (e.key === 'Enter') c = 13; else if (e.key === 'Backspace' || e.key === 'ArrowLeft' || e.key === 'Delete') c = 8; else if (e.key === 'Escape') c = 27;
    else if (e.key.length === 1) c = e.key.toUpperCase().charCodeAt(0);
    if (c === null || c > 126) return;
    e.preventDefault(); basic.key(c);
  });
  KEYS.forEach(row => {
    const r = document.createElement('div'); r.className = 'krow';
    for (const a of row) {
      const k = document.createElement('button'); k.className = 'key' + (a.length > 1 ? ' wide' : '') + (a === 'SPACE' ? ' space' : ''); k.innerHTML = `<b>${a === 'SPACE' ? '' : a}</b>`;
      k.addEventListener('pointerdown', ev => { ev.preventDefault(); k.classList.add('down'); basic.key(a === 'RETURN' ? 13 : a === '←' ? 8 : a === 'BREAK' ? 3 : a === 'SPACE' ? 32 : a.charCodeAt(0)); });
      k.addEventListener('pointerup', () => k.classList.remove('down')); k.addEventListener('pointerleave', () => k.classList.remove('down'));
      r.appendChild(k);
    }
    $('#kbd2').appendChild(r);
  });
  $$('#monChips button').forEach(b => b.onclick = () => { scr.green = b.dataset.m === 'green'; $$('#monChips button').forEach(x => x.classList.toggle('on', x === b)); });
  $$('#speed2 button').forEach(b => b.onclick = () => { S.speed = +b.dataset.s; $$('#speed2 button').forEach(x => x.classList.toggle('on', x === b)); });
  $('#dmReset').onclick = () => basic.boot();
  $('#dmSound').onclick = () => { snd.on = !snd.on; $('#dmSound').classList.toggle('on', snd.on); if (!snd.on) snd.quiet(); };

  // ------------------------------------------------------------ disks
  // programs come as text and are crunched here, as if typed in
  const progs = new Map();
  const tokenise = lines => { const b = new Basic2({ scr: new Screen2(), vol: () => null, hasDisk: () => false }); for (const l of lines) { const m = /^(\d+)\s?(.*)$/.exec(l); if (m) b.storeLine(+m[1], m[2]); } return b.image(); };
  async function files(list) {
    const out = [];
    for (const [name, src] of list) { if (!progs.has(src)) progs.set(src, tokenise((await (await fetch(`programs/dm/${src}.bas`)).text()).trim().split(/\r?\n/))); out.push([name, progs.get(src), 0xFC, 0x0801]); }
    return out;
  }
  const GAMES = [['STARTUP', 'startup'], ['HANGMAN', 'hangman'], ['MAZE', 'maze']], DEMOS = [['STARTUP', 'startup2'], ['KALEIDOSCOPE', 'kaleidoscope'], ['MOIRE', 'moire'], ['SPIRAL', 'spiral'], ['BOUNCE', 'bounce']];
  const volDisk = async (U, label, volume, list) => { const p = U.drive.p, ram = await buildVolume(blocksOf(p), volume, list); return diskFromBlocks(p, label, b => ram.block(b)); };
  // ---- the 5¼-inch disks live in a box; the one in the drive is out of it
  let inDrive = null, serial = 0;
  const entry = (title, sub, color, make) => ({ id: 'd' + (++serial), title, sub, color, make, disk: null });
  const box = makeBox($('#box5'), { onSelect: e => { $('#b5What').innerHTML = (e ? `<b>${e.title}</b>${e.sub ? ' · ' + e.sub : ''}` : 'Nothing left in the box.') + (inDrive ? `<br>In the drive: ${inDrive.title}` : ''); } });
  const eGames = entry('Games', 'hangman · maze', '#c0392b', async () => volDisk(U5, 'Games', 'GAMES', await files(GAMES)));
  box.entries = [
    eGames,
    entry('Demos', 'kaleidoscope · moire · spiral', '#2e7d5b', async () => volDisk(U5, 'Demos', 'DEMOS', await files(DEMOS))),
    entry('Taxes 1984', 'left on the speaker', '#7a5ea8', async () => {
      const d = await volDisk(U5, 'Taxes 1984', 'TAXES84', [['TAXES', tokenise(['10 HOME:PRINT "TAXES, 1984":PRINT', '20 INPUT "INCOME? ";I', '30 PRINT "YOU OWE ";INT(I*.22+.5)']), 0xFC, 0x0801]].concat(await files(DEMOS.slice(1, 3))));
      d.addMagnet('speaker', 0.05, 0.9, 0.004); return d;
    }),
    entry('My programs', 'formatted, empty', '#d08a1e', () => volDisk(U5, 'My programs', 'MYDISK', [])),
    entry('Blank', 'never formatted', '#8d8b84', async () => new Disk({ label: 'Blank', p: U5.drive.p })),
  ];
  box.render();
  const backInBox = () => { if (inDrive) { const e = inDrive; inDrive = null; box.add(e, true); } };
  U5.onEject = backInBox;
  async function putIn(e, restart) {
    if (!e) return;
    if (!e.disk) e.disk = await e.make();
    if (U5.drive.disk) { U5.drive.eject(); backInBox(); }
    box.take(e); inDrive = e; box.render();
    const fresh = !e.disk.tracks.some(tr => tr.passes.some(x => x.kind === 'w'));
    U5.insert(e.disk, restart ? `${e.title}: the computer is starting it.` : fresh ? 'A brand-new disk: nothing on it at all. Type FORMAT MYDISK,S6 before using it.' : `${e.title} is in. Type CATALOG,S6 to see what is on it.`);
    if (restart) basic.boot();
  }
  $('#b5Prev').onclick = () => box.flip(-1); $('#b5Next').onclick = () => box.flip(1);
  $('#b5In').onclick = () => putIn(box.current(), false); $('#b5Start').onclick = () => putIn(box.current(), true);
  $('#b5Blank').onclick = () => box.add(entry('Blank', 'never formatted', '#8d8b84', async () => new Disk({ label: 'Blank', p: U5.drive.p })), true);
  $('#gGames').onclick = () => { if (inDrive === eGames) basic.boot(); else putIn(eGames, true); };
  // ---- the 3½-inch disks
  async function gamesDisk(U) { U.insert(await volDisk(U, 'Games and demos', 'GAMES', await files(GAMES.concat(DEMOS.slice(1)))), 'Games disk in: the computer is starting it.'); basic.boot(); }
  async function emptyDisk(U) { U.insert(await volDisk(U, 'My disk', 'MYDISK', []), 'A formatted, empty disk. SAVE NAME puts your program on it.'); }
  const rawDisk = U => U.insert(new Disk({ label: 'New disk', p: U.drive.p }), `A brand-new disk: nothing on it at all. Type FORMAT MYDISK,S${U.slot} before using it.`);
  const isVolume = b => (b[1024 + 4] >> 4) === 0xF && b[1024 + 0x23] === 39 && b[1024 + 0x24] === 13;
  async function openImage(file) {
    let b = new Uint8Array(await file.arrayBuffer()); const name = file.name.replace(/\.[^.]*$/, '');
    if (b.length > 64 && String.fromCharCode(...b.subarray(0, 4)) === '2IMG') b = b.subarray(64);
    if (b.length === 819200) { const ram = new RamBlocks(1600, b); U3.insert(diskFromBlocks(U3.drive.p, name, k => ram.block(k)), 'Written onto a fresh 3½-inch disk. Type CATALOG,S5.'); return; }
    if (b.length !== 143360) { $('#qImgNote').textContent = `That file is ${b.length.toLocaleString()} bytes. The drives take 143,360-byte images (5¼-inch) and 819,200-byte images (3½-inch).`; return; }
    let img = b, order = 'block order';
    if (!isVolume(b)) {   // try the older sector order
      const alt = new Uint8Array(143360);
      for (let k = 0; k < 280; k++) PS[k & 7].forEach((ps, h) => alt.set(b.subarray(((k >> 3) * 16 + DOS_OF_PHYS[ps]) * 256, ((k >> 3) * 16 + DOS_OF_PHYS[ps]) * 256 + 256), k * 512 + h * 256));
      img = alt; order = isVolume(alt) ? 'sector order' : 'sector order; not a volume this system knows, so CATALOG will say so';
    }
    const ram = new RamBlocks(280, img), e = entry(name.slice(0, 18), 'from an image file', '#3b6ea5', null); e.disk = diskFromBlocks(U5.drive.p, name, k => ram.block(k));
    await putIn(e, false); U5.ui('Written onto a fresh 5¼-inch disk. Type CATALOG,S6.');
    $('#qImgNote').textContent = `Read as a 5¼-inch image in ${order}.`;
  }
  const download = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  async function saveImage(U) { const disk = U.drive.disk, r = await U.survey(); if (!r) return; download(new Blob([r.image]), (disk.label || 'disk').replace(/[^\w -]/g, '') + '.po'); U.ui(`Saved as a .po image${r.bad.length ? `; ${r.bad.length} blocks hold whatever could be read` : ''}.`); }
  $('#q3Games').onclick = () => gamesDisk(U3); $('#q3Empty').onclick = () => emptyDisk(U3); $('#q3Raw').onclick = () => rawDisk(U3); $('#q3Save').onclick = () => saveImage(U3); $('#q5Save').onclick = () => saveImage(U5);
  $('#qOpen').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) openImage(f); };
  $$('#qMag button').forEach(b => b.onclick = () => { kmag = kmag === b.dataset.kmag ? null : b.dataset.kmag; $$('#qMag button').forEach(x => x.classList.toggle('on', x.dataset.kmag === kmag)); $('#qMagNote').textContent = kmag ? `${MAGNETS[kmag].name}: ${MAGNETS[kmag].note}. Now tap either disk's picture where you want to set it down.` : 'Pick a magnet, then tap a disk where you want to set it down.'; });
  $('#qMagDist').oninput = () => { const v = +$('#qMagDist').value; $('#qMagDistV').textContent = v ? `${v} mm` : 'touching'; };

  window.magnetoneDisk = { basic, scr, d525: U5.drive, d35: U3.drive, units, box };
  return { show() { S.shown = true; start(); U5.dirty = U3.dirty = true; }, hide() { S.shown = false; stop(); } };
}
