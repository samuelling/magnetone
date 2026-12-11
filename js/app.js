// Magnetone app: the guided steps and the advanced workshop share one set of parameters.
import * as T from './tape-core.js';
import { Pool } from './render.js';
import { Tape } from './tape.js';
import { decodeFile, MicRecorder, demoSound, wavBlob, ABPlayer, audioCtx } from './audio.js';
import { plot, stripe } from './plots.js';
import { VU, Reels } from './vintage.js';
import * as D from './data.js';
import * as G from './magnet.js';
import { initMachine } from './machine/machine.js';
import { initDiskMachine } from './dm/machine2.js';

const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const pool = new Pool();
const player = new ABPlayer();
const mic = new MicRecorder();
const col = { a: '#ffb347', b: '#6dff9e', c: '#dfffe6', d: '#ff6b4a', e: '#9ad7ff' };
const vuLevel = new VU($('#vuLevel'), { label: 'VU', sub: 'PEAK · 0 = TAPE MOL' });
const vuL = new VU($('#vuL'), { label: 'VU', sub: 'LEFT · 0 = MOL' }), vuR = new VU($('#vuR'), { label: 'VU', sub: 'RIGHT · 0 = MOL' });
const reels = new Reels($('#reels'));
const counter = s => { $('#counter').textContent = String(Math.floor(s)).padStart(3, '0') + '.' + Math.floor((s % 1) * 10); };

const state = {
  src: null, srcName: '', start: 0, len: 20,
  fmt: T.formatById('cass1'), p: null, aligned: null,   // aligned: the format's bias/trim/drive/outGain
  biasDb: 0, quality: 'fine', clipPeak: 0,
  out: null, orig: null, recording: false, store: [],
  tape: null, eraseMode: 'on', trackSel: 'both', shelf: { s: 3.15e7, c: 20, w: 'rewound' },
  data: null, baud: 'b1200', magnet: { kind: 'speaker', dist: 0, path: 'place' },
};

// ---------------------------------------------------------------- params
function loadFormat(fmt, keepUser = false) {
  state.fmt = fmt;
  const prevLevel = state.p ? state.p.levelDb : 0;
  state.p = T.defaultParams(fmt);
  state.p.levelDb = keepUser ? prevLevel : prevLevel;
  state.aligned = { bias: state.p.bias, trimDb: state.p.trimDb, trimF: state.p.trimF, drive: state.p.drive, outGain: state.p.outGain };
  state.biasDb = 0;
  state.biasCurve = null;
}
function effParams() {
  const p = { ...state.p, emph: { ...state.p.emph } };
  p.bias = state.aligned.bias * 10 ** (state.biasDb / 20);
  if (state.quality === 'draft') { p.layers = Math.min(p.layers, 4); p.bins = Math.min(p.bins, 4); }
  return p;
}

// ---------------------------------------------------------------- modes
function setMode(mode) {
  $$('.modes button').forEach(x => x.classList.toggle('on', x.dataset.mode === mode));
  $('#guided').hidden = mode !== 'guided';
  $('#workshop').hidden = mode !== 'workshop';
  $('#computer').hidden = mode !== 'computer';
  $('#diskcomp').hidden = mode !== 'diskcomp';
  $('#s6').hidden = mode === 'computer' || mode === 'diskcomp';
  if (mode === 'diskcomp') { machine.hide(); diskMachine.show(); return; }
  diskMachine.hide();
  if (mode === 'computer') { machine.show(); if (state.tape) machine.returned(state.tape); return; }
  machine.hide();
  if (mode === 'workshop') buildParams(); else syncGuided();
}
$$('.modes button').forEach(b => b.onclick = () => setMode(b.dataset.mode));
// the tape computer shares the workers, and can hand its cassette to the lab and take it back
const diskMachine = initDiskMachine({ pool });
const machine = initMachine({
  pool,
  lab: {
    get: () => state.tape,
    put: t => {
      if (state.fmt.id !== t.fmt.id) { loadFormat(t.fmt); syncGuided(); }
      state.tape = t; t.log.push('(From the tape computer.)');
      setMode('guided'); afterTapeChange('A cassette from the tape computer.', false);
      $('#s6').scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
  },
});

// ---------------------------------------------------------------- step flow
function unlock() {
  const has = !!state.src;
  $('#s1').classList.toggle('done', has);
  for (const id of ['#s2', '#s3', '#s4']) $(id).classList.toggle('locked', !has);
  $('#s2').classList.toggle('done', has);
  $('#s5').classList.toggle('locked', !state.out);
  $('#s4').classList.toggle('done', !!state.out);
  $('#s6').classList.toggle('locked', !(state.tape && state.tape.recorded));
}

// ---------------------------------------------------------------- step 1: sound in
const MAXLEN = 15 * 60;   // seconds of sound per recording
const BLK = 1024;          // per-block peaks, so long sources stay quick to scan
const mmss = t => { const m = Math.floor(t / 60), s = t - 60 * m; return m ? `${m}:${s.toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)} s`; };
function setSource(chs, name) {
  player.stop();
  state.src = chs; state.srcName = name; state.out = null; state.store = [];
  const n = chs[0].length, dur = n / T.FS, nb = Math.ceil(n / BLK);
  state.blk = new Float32Array(nb);
  for (const c of chs) for (let b = 0; b < nb; b++) { let m = state.blk[b]; const e = Math.min(n, (b + 1) * BLK); for (let i = b * BLK; i < e; i++) { const v = Math.abs(c[i]); if (v > m) m = v; } state.blk[b] = m; }
  state.start = 0; state.len = Math.min(dur, MAXLEN);
  const step = dur > 120 ? 1 : 0.5;
  $('#selStart').max = Math.max(0, dur - step); $('#selStart').step = step / 5; $('#selStart').value = 0;
  $('#selLen').max = Math.min(MAXLEN, dur).toFixed(1); $('#selLen').step = Math.min(step, dur / 4); $('#selLen').value = state.len;
  $('#selLen').min = Math.min(1, dur);
  $('#srcbox').hidden = false;
  $('#srcinfo').textContent = `${name} · ${mmss(dur)} · ${chs.length === 1 ? 'mono' : 'stereo'}` + (dur > MAXLEN ? ` · up to ${MAXLEN / 60} minutes at a time` : '');
  selChanged(); unlock();
}
function selection() {
  const s = Math.round(state.start * T.FS), e = Math.min(state.src[0].length, s + Math.round(state.len * T.FS));
  return state.src.map(c => c.slice(s, e));
}
function selChanged() {
  const dur = state.src[0].length / T.FS;
  state.start = Math.min(+$('#selStart').value, Math.max(0, dur - 0.1)); state.len = Math.min(+$('#selLen').value, dur - state.start);
  $('#selStartV').textContent = mmss(state.start); $('#selLenV').textContent = mmss(state.len);
  const b0 = Math.floor(state.start * T.FS / BLK), b1 = Math.ceil((state.start + state.len) * T.FS / BLK);
  let pk = 0; for (let b = b0; b < Math.min(b1, state.blk.length); b++) if (state.blk[b] > pk) pk = state.blk[b];
  state.clipPeak = pk;
  $('#lenNote').textContent = state.len > 90 ? `${mmss(state.len)} is a long take: it records at a few seconds per minute of sound with many cores, slower on a phone; Draft detail is about 4× quicker.` : '';
  drawWave($('#srcwave'), state.src, state.start, state.len);
  updateMeter();
}
$('#selStart').oninput = selChanged; $('#selLen').oninput = selChanged;
$('#file').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  $('#srcinfo').textContent = 'Decoding…'; $('#srcbox').hidden = false;
  try { setSource(await decodeFile(f), f.name); } catch (err) { $('#srcinfo').textContent = 'This browser could not decode that file.'; }
};
$$('#demos button').forEach(b => b.onclick = () => {
  $$('#demos button').forEach(x => x.classList.toggle('on', x === b));
  state.data = null; $('#dataNote').textContent = ''; $$('#dataChips button').forEach(x => x.classList.remove('on'));
  const names = { band: 'Demo: band', keys: 'Demo: keys', tone: 'Demo: 1 kHz tone, 20 dB under the tape’s maximum', sweep: 'Demo: sweep 20 Hz–20 kHz', silence: 'Demo: silence (listen to the tape)' };
  setSource(demoSound(b.dataset.demo), names[b.dataset.demo]);
});
// ---- data to save: framed into blocks, turned into tones, and used as the sound
function useData(bytes, name, kind, extra = {}) {
  const scheme = D.SCHEMES[state.baud], fr = D.frame(bytes, name), y = D.modulate(fr.stream, scheme);
  state.data = { data: bytes, name, kind, scheme, nBlocks: fr.nBlocks, ...extra };
  setSource([y], `Data: ${name}`);
  $$('#demos button').forEach(x => x.classList.remove('on'));
  $('#dataNote').textContent = `${bytes.length} bytes in ${fr.nBlocks - 1} block${fr.nBlocks === 2 ? '' : 's'} (plus a header), ${mmss(y.length / T.FS)} of tape at ${scheme.name}. Record it in step 4; step 5 loads it back.`;
}
const MAXDATA = { kcs300: 4096, b1200: 16384 };
$$('#baudChips button').forEach(b => b.onclick = () => { state.baud = b.dataset.b; $$('#baudChips button').forEach(x => x.classList.toggle('on', x === b)); if (state.data) useData(state.data.data, state.data.name, state.data.kind, state.data.kind === 'image' ? { w: state.data.w, h: state.data.h } : {}); });
$$('#dataChips button').forEach(b => b.onclick = () => {
  $$('#dataChips button').forEach(x => x.classList.toggle('on', x === b));
  $('#msgBox').hidden = b.dataset.d !== 'text';
  if (b.dataset.d === 'basic') useData(new TextEncoder().encode(D.basicListing()), 'DEMO.BAS', 'text');
  if (b.dataset.d === 'picture') { const pic = D.picture(); useData(pic.px, 'PICTURE.RAW', 'image', { w: pic.w, h: pic.h }); }
  if (b.dataset.d === 'file') $('#dataFile').click();
});
$('#msgGo').onclick = () => useData(new TextEncoder().encode($('#msg').value), 'MESSAGE.TXT', 'text');
$('#dataFile').onchange = async e => {
  const f = e.target.files[0]; if (!f) return;
  let bytes = new Uint8Array(await f.arrayBuffer()); const max = MAXDATA[state.baud];
  const cut = bytes.length > max; if (cut) bytes = bytes.slice(0, max);
  const isText = /\.(txt|bas|md|csv|json|js|html|py)$/i.test(f.name);
  useData(bytes, f.name, isText ? 'text' : 'binary');
  if (cut) $('#dataNote').textContent += ` (only the first ${max / 1024} KB: tape is slow)`;
};

$('#mic').onclick = async () => {
  if (mic.active) {
    const chs = mic.stop();
    $('#mic').classList.remove('rec'); $('#mic').textContent = '● Record with the microphone'; $('#micnote').hidden = true;
    if (chs && chs[0].length > T.FS / 4) setSource(chs, 'Microphone recording');
    return;
  }
  try {
    await mic.start((pk, t) => { $('#mic').textContent = `■ Stop (${t.toFixed(1)} s)`; });
    $('#mic').classList.add('rec'); $('#micnote').hidden = false;
  } catch (err) { $('#micnote').hidden = false; $('#micnote').textContent = 'The microphone is not available (permission was not given, or there is none).'; }
};
$('#playSrc').onclick = () => {
  const c = audioCtx(), sel = selection(), b = c.createBuffer(sel.length, sel[0].length, T.FS);
  sel.forEach((d, i) => b.copyToChannel(d, i));
  if (state.srcPlayer) { try { state.srcPlayer.stop(); } catch (e) { } state.srcPlayer = null; $('#playSrc').textContent = '▶ Play this'; return; }
  const s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start();
  state.srcPlayer = s; $('#playSrc').textContent = '■ Stop';
  s.onended = () => { state.srcPlayer = null; $('#playSrc').textContent = '▶ Play this'; };
};

// the min/max per pixel column is computed once per signal and width, then reused for every redraw
const waveCache = new WeakMap();
function wavePeaks(chs, W) {
  const c0 = waveCache.get(chs[0]);
  if (c0 && c0.W === W) return c0;
  const n = chs[0].length, lo = new Float32Array(W), hi = new Float32Array(W);
  for (let i = 0; i < W; i++) {
    const s = Math.floor(i * n / W), e = Math.max(s + 1, Math.floor((i + 1) * n / W));
    let a = 0, b = 0;
    for (const c of chs) for (let k = s; k < e; k++) { const v = c[k]; if (v < a) a = v; if (v > b) b = v; }
    lo[i] = a; hi[i] = b;
  }
  const r = { W, lo, hi }; waveCache.set(chs[0], r); return r;
}
function drawWave(cv, chs, start = 0, len = null, color = '#6dff9e') {
  const dpr = devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const n = chs[0].length, { lo, hi } = wavePeaks(chs, Math.max(1, Math.round(W)));
  g.fillStyle = color;
  for (let i = 0; i < lo.length; i++) g.fillRect(i, H / 2 - hi[i] * H / 2, 1, Math.max(1, (hi[i] - lo[i]) * H / 2));
  if (len !== null) {
    const dur = n / T.FS, a = start / dur * W, b = Math.min(1, (start + len) / dur) * W;
    g.fillStyle = 'rgba(2,12,6,.72)'; g.fillRect(0, 0, a, H); g.fillRect(b, 0, W - b, H);
    g.strokeStyle = '#c9ffd6'; g.strokeRect(a + .5, .5, b - a - 1, H - 1);
  }
}

// ---------------------------------------------------------------- step 2: format
function buildFormats() {
  const box = $('#formats'); box.innerHTML = '';
  for (const f of T.FORMATS) {
    const P = T.PARTICLES[f.particle];
    const b = document.createElement('button'); b.className = 'fmt'; b.dataset.id = f.id;
    const speed = f.V >= 0.09 ? `${(f.V / 0.0254).toFixed(f.V / 0.0254 % 1 ? 2 : 0).replace('.50', '½').replace('.75', '¾')} ips` : `${(f.V * 100).toFixed(2)} cm/s`;
    b.innerHTML = `<span class="g">${f.group}</span><span class="t">${f.name}</span><span class="d">${f.blurb}</span>
      <span class="k">${speed} · ${(f.track * 1000).toFixed(1)} mm track · ${P.short}</span>`;
    b.onclick = () => { loadFormat(f); syncGuided(); measureBiasCurve(); };
    box.appendChild(b);
  }
}
function syncGuided() {
  $$('.fmt').forEach(b => b.classList.toggle('on', b.dataset.id === state.fmt.id));
  const f = state.fmt, p = state.p, P = T.PARTICLES[p.particle];
  const e = p.emph, eq = e.type === 'shelf' ? `${(e.tau * 1e6).toFixed(0)} µs pre-emphasis` : `${(e.t1 * 1e6).toFixed(0)} µs${e.t2 ? ' + ' + (e.t2 * 1e6).toFixed(0) + ' µs' : ''} EQ`;
  $('#fmtSpec').textContent = `${(p.V * 100).toFixed(2)} cm/s · track ${(p.track * 1e3).toFixed(1)} mm · coating ${(p.thick * 1e6).toFixed(1)} µm · ${P.name} · ` +
    `record gap ${(p.gRec * 1e6).toFixed(1)} µm, playback gap ${(p.gPb * 1e6).toFixed(1)} µm · bias ${(p.fBias / 1e3).toFixed(0)} kHz · ${eq} · ` +
    `≈${(T.buildModel({ ...p, layers: 1, bins: 1 }).perCell * T.FS / (p.V * 100)).toExponential(1).replace('e+', '×10^')} particles per cm of track`;
  $('#emphRow').hidden = !f.emphAlt;
  if (f.emphAlt) {
    const ch = $('#emphChips'); ch.innerHTML = '';
    [f.emph, f.emphAlt].forEach((em, i) => {
      const b = document.createElement('button'); b.textContent = f.emphNames[i];
      b.classList.toggle('on', JSON.stringify(em) === JSON.stringify(p.emph));
      b.onclick = () => { state.p.emph = { ...em }; syncGuided(); recalibrate(); };
      ch.appendChild(b);
    });
  }
  $('#level').value = p.levelDb; $('#bias').value = state.biasDb;
  $$('#quality button').forEach(b => b.classList.toggle('on', b.dataset.q === state.quality));
  updateMeter(); updateBiasNote(); drawBiasCurve(); updateTapePanel();
}

// ---------------------------------------------------------------- step 3: level & bias
function peakReMOL() { return 20 * Math.log10(Math.max(1e-6, state.clipPeak) * 10 ** (state.p.levelDb / 20) / 0.5); }
function updateMeter() {
  if (!state.p) return;
  const db = peakReMOL();
  vuLevel.set(state.clipPeak < 1e-5 ? -60 : db);
  const lvl = state.p.levelDb;
  $('#levelNote').textContent = state.clipPeak < 1e-5 ? 'Silence: the tape will play back its own noise.' :
    `Level ${lvl >= 0 ? '+' : ''}${lvl.toFixed(1)} dB: the loudest peak reaches the tape at ${db >= 0 ? '+' : ''}${db.toFixed(1)} dB re its maximum output level. ` +
    (db < -6 ? 'Clean: well under saturation, a little more hiss.' : db < 1 ? 'Warm: peaks start to round off.' : 'Hot: the oxide saturates and the peaks compress.');
  $$('#levelChips button').forEach(b => b.classList.remove('on'));
}
$('#level').oninput = e => { state.p.levelDb = +e.target.value; updateMeter(); };
$$('#levelChips button').forEach(b => b.onclick = () => {
  const target = { clean: -6, warm: 0, hot: 6 }[b.dataset.lv];
  const pk = Math.max(1e-6, state.clipPeak);
  state.p.levelDb = Math.max(-30, Math.min(18, Math.round(2 * (target - 20 * Math.log10(pk / 0.5))) / 2));
  $('#level').value = state.p.levelDb; updateMeter(); b.classList.add('on');
});
function updateBiasNote() {
  const d = state.biasDb;
  $('#biasNote').textContent = `${d >= 0 ? '+' : ''}${d.toFixed(2)} dB re aligned (bias field ${(state.aligned.bias * 10 ** (d / 20)).toFixed(2)}× the oxide’s median switching field at the gap). ` +
    (d < -2.5 ? 'Under-biased: bright but gritty; quiet sounds record poorly and distortion rises.' : d > 2.5 ? 'Over-biased: clean and full but dull; the bias erases the shortest wavelengths as the tape leaves the gap.' : 'Aligned by the overbias method, as a technician would.');
  $$('#biasChips button').forEach(b => b.classList.toggle('on', +b.dataset.b === d));
}
$('#bias').oninput = e => { state.biasDb = +e.target.value; updateBiasNote(); drawBiasCurve(); };
$$('#biasChips button').forEach(b => b.onclick = () => { state.biasDb = +b.dataset.b; $('#bias').value = state.biasDb; updateBiasNote(); drawBiasCurve(); });
$$('#quality button').forEach(b => b.onclick = () => { state.quality = b.dataset.q; syncGuided(); });
let biasJob = 0;
async function measureBiasCurve() {
  const my = ++biasJob, p = { ...state.p, bias: state.aligned.bias, layers: 6, bins: 6 };
  state.biasCurve = null; drawBiasCurve();
  const r = await pool.measure('biasCurve', p);
  if (my === biasJob) { state.biasCurve = r; drawBiasCurve(); }
}
function drawBiasCurve() {
  const cv = $('#biasPlot');
  if (!state.biasCurve) { plot(cv, { series: [{ data: [[1, 0], [2, 0]], color: 'transparent' }], ylabel: 'dB', note: 'measuring…' }); return; }
  const r = state.biasCurve, cur = state.aligned.bias * 10 ** (state.biasDb / 20);
  plot(cv, {
    series: [{ name: '1 kHz', data: r.r1, color: col.a }, { name: '10 kHz', data: r.r10, color: col.b }],
    xlog: true, xlabel: 'bias field (× median switching field)', ylabel: 'output, dB', ymin: -40, ymax: 6,
    marks: [{ x: state.aligned.bias, label: 'aligned', color: '#5fae77' }, { x: cur, label: 'now', color: '#dfffe6' }],
    xticks: [0.5, 1, 2, 5, 10],
  });
}

// ---------------------------------------------------------------- step 4: record onto the tape in the machine
const LIFE = ['base', 'hubR', 'reelR', 'defectsPerM', 'betaMed', 'betaSig', 'printK'];   // shelf and wear knobs follow the workshop live
function ensureTape() {
  if (!state.tape || state.tape.fmt.id !== state.fmt.id) {
    const had = state.tape;
    state.tape = new Tape(state.fmt, effParams());
    if (had) state.tape.log.push(`(A blank ${state.fmt.name} replaced the ${had.fmt.name} tape.)`);
  }
  return state.tape;
}
function tapeChannels(sel, tape) {
  if (tape.tracks === 1) {
    if (sel.length === 1) return [sel[0]];
    const m = new Float32Array(sel[0].length); for (let i = 0; i < m.length; i++) m[i] = 0.5 * (sel[0][i] + sel[1][i]); return [m];
  }
  const L = sel[0], R = sel[sel.length - 1];
  return state.trackSel === '0' ? [L, null] : state.trackSel === '1' ? [null, R] : [L, R];
}
function updateTapePanel() {
  const t = state.tape;
  $('#trackRow').hidden = state.fmt.channels === 1;
  $$('#eraseChips button').forEach(b => b.classList.toggle('on', b.dataset.e === state.eraseMode));
  $$('#trackChips button').forEach(b => b.classList.toggle('on', b.dataset.t === state.trackSel));
  $('#eraseNote').textContent = { on: 'The erase head runs ahead of the record head and wipes the coating first.', worn: 'A worn erase head: its field no longer reaches the hardest particles, so a ghost of what was there survives.', off: 'Erase head off: the new take is recorded straight over the old one, which only partly gives way to the new bias.' }[state.eraseMode];
  if (!t) { $('#tapeLabel').textContent = 'No tape in the machine yet: the first recording loads a blank one.'; $('#history').innerHTML = ''; $('#tapePos').max = 0; return; }
  const passes = Math.max(...t.passes.map(ps => { let n = 0; for (const x of ps) n = x.kind === 'bulk' ? 0 : n + (x.kind === 'rec'); return n; }));   // takes since the last bulk erase
  $('#tapeLabel').textContent = `${t.fmt.name} · ${t.generation > 1 ? `generation ${t.generation} · ` : ''}${mmss(t.seconds)} used · ${passes} take${passes === 1 ? '' : 's'} · ${t.defectCount()} flaws`;
  $('#history').innerHTML = t.log.map(x => `<li>${x}</li>`).join('');
  $('#tapePos').max = Math.max(0, t.seconds).toFixed(1);
  $('#tapePosV').textContent = mmss(+$('#tapePos').value);
}
$$('#eraseChips button').forEach(b => b.onclick = () => { state.eraseMode = b.dataset.e; updateTapePanel(); });
$$('#trackChips button').forEach(b => b.onclick = () => { state.trackSel = b.dataset.t; updateTapePanel(); });
$('#tapePos').oninput = () => { $('#tapePosV').textContent = mmss(+$('#tapePos').value); };
$('#newTape').onclick = () => { state.tape = null; $('#tapePos').value = 0; updateTapePanel(); unlock(); };

// render the tape from its history, with the reels turning and the stripe filling in
async function renderTape(what) {
  const tape = state.tape, pe = effParams(), total = tape.seconds;
  reels.pack = 0; reels.running = true; counter(0);
  state.recording = true; state.store = []; $('#go').disabled = true; $('#cancel').hidden = false; $('#prog').style.width = '0';
  $('#eta').textContent = `${what} on ${pool.n} threads…`;
  try {
    await tape.render(pool, { layers: pe.layers, bins: pe.bins }, {
      onProgress: (f, t) => { $('#prog').style.width = (f * 100) + '%'; reels.pack = f; counter(f * total); if (f > 0.04) $('#eta').textContent = `${what}: ${Math.round(f * 100)} % · about ${Math.max(1, Math.round(t / f - t))} s left`; },
      onVis: (ch, pos, len, vis, L2) => { if (ch === 0) { const st = { pos, len, vis }; state.store.push(st); stripe($('#stripe'), [st], L2, state.store.length === 1); state.stripeL = L2; } },
    });
    $('#eta').textContent = `Done: ${what[0].toLowerCase() + what.slice(1)}.`;
    return true;
  } catch (err) {
    $('#eta').textContent = err.message === 'cancelled' ? 'Cancelled.' : 'Something went wrong: ' + err.message;
    return false;
  } finally {
    state.recording = false; reels.running = false; $('#go').disabled = false; $('#cancel').hidden = true;
  }
}
// what the tape sounds like now (flaws, shelf life, electronics, transport), into step 5
function afterTapeChange(note, scroll = true) {
  const tape = state.tape, pe = effParams();
  if (!tape.computer) for (const k of LIFE) tape.p[k] = state.p[k];   // a data cassette keeps its own coating
  const out = tape.playback(pe), dup = a => (a.length === 1 ? [a[0], a[0]] : a);
  state.out = dup(out); state.orig = dup(tape.orig.map(o => o.slice(0, tape.cells)));
  player.set(state.orig, state.out);
  let pk = 0; for (const c of state.out) for (const v of c) pk = Math.max(pk, Math.abs(v));
  state.outPeak = pk;
  drawWave($('#outwave'), state.out, 0, null, '#ffb347');
  drawSpectra();
  $('#dlnote').textContent = pk > 1 ? `The tape's output peaks at ${(20 * Math.log10(pk)).toFixed(1)} dBFS; the WAV is scaled down to fit.` : '';
  if (note) { tape.log.push(note); $('#lifeNote').textContent = note; }
  updateTapePanel(); unlock(); loadData();
  if (scroll) $('#s5').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('#go').onclick = async () => {
  if (state.recording) return;
  player.stop();
  const pe = effParams(), tape = ensureTape(), sel = selection();
  const chs = tapeChannels(sel, tape), start = Math.min(+$('#tapePos').value, tape.seconds);
  const erase = state.eraseMode !== 'off', eraseLevel = state.eraseMode === 'worn' ? 0.8 : null;
  tape.addRecord(chs, start, pe, { erase, eraseLevel });
  if (state.data) tape.data = { ...state.data, start };
  const tr = tape.tracks === 1 ? '' : state.trackSel === 'both' ? '' : state.trackSel === '0' ? ', left track only' : ', right track only';
  const ok = await renderTape(`Recording ${mmss(sel[0].length / T.FS)} onto ${tape.fmt.name}`);
  if (ok) afterTapeChange(`${state.srcName}: ${mmss(start)}–${mmss(start + sel[0].length / T.FS)}${tr}, erase head ${state.eraseMode}, level ${pe.levelDb >= 0 ? '+' : ''}${pe.levelDb} dB, bias ${state.biasDb >= 0 ? '+' : ''}${state.biasDb} dB.`);
};

// ---- LOAD: decode what the tape now plays back
const esc = c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] || c);
function loadData() {
  const t = state.tape, job = t && t.data;
  $('#dataPanel').hidden = !job;
  if (!job) return;
  const s0 = Math.round(job.start * T.FS), L = state.out[0], R = state.out[1], n = L.length - s0;
  if (n <= 0) return;
  const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = 0.5 * (L[s0 + i] + R[s0 + i]);   // a mono player sums the tracks
  const r = D.readBack(y, job);
  const ok = r.blocks.filter(b => b === 'ok').length, bad = r.blocks.length - ok;
  $('#dataSummary').innerHTML = bad === 0 && r.wrong === 0 ? `<b>OK</b> · ${job.name} loaded: ${r.blocks.length} blocks, ${job.data.length} bytes, no errors.`
    : `<b>?LOAD ERROR</b> · ${bad} of ${r.blocks.length} blocks failed (${r.blocks.filter(b => b === 'crc').length} bad checksum, ${r.blocks.filter(b => b === 'missing').length} not found) · ${r.wrong} of ${job.data.length} bytes wrong · ${r.framing} framing errors`;
  $('#blockMap').innerHTML = r.blocks.map((b, i) => `<span class="${b}" title="${i ? 'block ' + i : 'header'}: ${b}"></span>`).join('');
  const img = job.kind === 'image';
  $('#dataImg').hidden = $('#dataImgOrig').hidden = !img; $('#dataOut').hidden = img;
  if (img) {
    for (const [cv, px] of [[$('#dataImg'), r.out], [$('#dataImgOrig'), job.data]]) {
      cv.width = job.w; cv.height = job.h; const g = cv.getContext('2d'), im = g.createImageData(job.w, job.h);
      for (let i = 0; i < job.w * job.h; i++) { const v = px[i]; im.data[4 * i] = v * 0.45; im.data[4 * i + 1] = v; im.data[4 * i + 2] = v * 0.62; im.data[4 * i + 3] = 255; }
      g.putImageData(im, 0, 0);
    }
    $('#dataImg').title = 'as loaded'; $('#dataImgOrig').title = 'as saved';
  } else if (job.kind === 'text') {
    let html = '';
    for (let i = 0; i < r.out.length; i++) {
      const v = r.out[i], ch = v === 10 ? '\n' : v >= 32 && v < 127 ? String.fromCharCode(v) : '▒';
      html += r.bad[i] ? `<span class="bad">${ch === '\n' ? '↵\n' : esc(ch)}</span>` : esc(ch);
    }
    $('#dataOut').innerHTML = html;
  } else {
    let html = ''; const n2 = Math.min(r.out.length, 1024);
    for (let i = 0; i < n2; i++) { const hx = r.out[i].toString(16).padStart(2, '0'); html += (i % 16 === 0 ? (i ? '\n' : '') + i.toString(16).padStart(4, '0') + '  ' : '') + (r.bad[i] ? `<span class="bad">${hx}</span>` : hx) + ' '; }
    $('#dataOut').innerHTML = html + (r.out.length > n2 ? `\n… ${r.out.length - n2} more bytes` : '');
  }
}
$('#loadData').onclick = loadData;

// ---------------------------------------------------------------- step 6: the life of the tape
const pick = (sel, key, val) => $$(sel + ' button').forEach(b => b.classList.toggle('on', b.dataset[key] === String(val)));
$$('#shelfTime button').forEach(b => b.onclick = () => { state.shelf.s = +b.dataset.s; pick('#shelfTime', 's', b.dataset.s); });
$$('#shelfTemp button').forEach(b => b.onclick = () => { state.shelf.c = +b.dataset.c; pick('#shelfTemp', 'c', b.dataset.c); });
$$('#shelfWind button').forEach(b => b.onclick = () => { state.shelf.w = b.dataset.w; pick('#shelfWind', 'w', b.dataset.w); });
const howLong = s => ({ 86400: 'a day', 2.6e6: 'a month', 3.15e7: 'a year', 3.15e8: '10 years', 1.26e9: '40 years' }[s] || `${s} s`);
$('#shelve').onclick = () => {
  const t = state.tape; if (!t) return;
  for (const k of LIFE) t.p[k] = state.p[k];
  const phi = t.addShelf(state.shelf.s, state.shelf.c, state.shelf.w === 'rewound');
  afterTapeChange(`On the shelf ${howLong(state.shelf.s)} (${{ 12: 'cool cellar', 20: 'room temperature', 35: 'hot attic' }[state.shelf.c]}, ${state.shelf.w === 'rewound' ? 'rewound' : 'tails out'}): ${(100 * phi).toFixed(1)} % of the particles turned thermally active, forgot a little and took up the neighbouring wraps' field.`);
};
$$('#wearChips button').forEach(b => b.onclick = () => {
  const t = state.tape; if (!t) return;
  const n = +b.dataset.n; t.plays += n; t.wear += n * 0.01;
  afterTapeChange(`Played ${n} more times (${t.plays} in all): ${t.defectCount()} flaws along ${mmss(t.seconds)} of tape.`);
});
$('#dub').onclick = async () => {
  const old = state.tape; if (!old || !old.recorded) return;
  player.stop();
  const src = old.playback(effParams()), pe = effParams();
  const fresh = new Tape(old.fmt, effParams(), { generation: old.generation + 1 });
  fresh.addRecord(src, 0, pe, { erase: true });
  fresh.orig = old.orig.map(o => Float32Array.from(o));   // A/B keeps comparing with the very first sound
  fresh.log = [...old.log, `— dubbed to a fresh ${old.fmt.name} (generation ${old.generation + 1}) —`];
  state.tape = fresh;
  if (await renderTape(`Dubbing to generation ${fresh.generation}`)) afterTapeChange(null);
};
// ---- a magnet near the reel
function magnetNote() {
  const mg = state.magnet, M = G.MAGNETS[mg.kind], t = state.tape;
  const p = t ? t.p : state.p, fmt = t ? t.fmt : state.fmt, len = t ? t.cells / T.FS * p.V : 1;
  const f = G.fieldAlongTape(p, fmt, mg.kind, mg.dist / 1000, 0, Math.min(len, 20), t ? t.rewound !== false : true, 'place', 5e-4);
  const kA = f.peak * G.HK_FERRIC / 1000, rel = f.peak / p.hkMed;
  $('#magNote').textContent = `${M.name}: ${M.note}. Set down ${mg.dist} mm from the ${fmt.group === 'Reel to reel' ? 'reel flange' : 'shell'}, about ${kA.toFixed(1)} kA/m reaches the nearest tape: ${rel.toFixed(2)}× this tape's median switching field. ` +
    (rel < 0.35 ? 'Too weak to flip any particle.' : rel < 0.8 ? 'Enough to flip the softest particles.' : rel < 1.5 ? 'Flips a good share of them: damaged patches.' : 'Strong enough to wipe the nearby wraps.');
}
$$('#magChips button').forEach(b => b.onclick = () => { state.magnet.kind = b.dataset.mag; pick('#magChips', 'mag', b.dataset.mag); magnetNote(); });
$$('#magMove button').forEach(b => b.onclick = () => { state.magnet.path = b.dataset.mv; pick('#magMove', 'mv', b.dataset.mv); });
$('#magDist').oninput = () => { state.magnet.dist = +$('#magDist').value; $('#magDistV').textContent = `${state.magnet.dist} mm`; magnetNote(); };
$('#magGo').onclick = async () => {
  const t = state.tape; if (!t) return;
  player.stop();
  const mg = state.magnet, peaks = t.addMagnet(mg.kind, mg.dist / 1000, mg.path);
  if (await renderTape(`${G.MAGNETS[mg.kind].name} ${mg.path === 'wave' ? 'waved past' : 'set down'}`))
    afterTapeChange(`${G.MAGNETS[mg.kind].name} ${mg.path === 'wave' ? 'waved past' : 'set down and lifted off'} ${mg.dist} mm from the ${t.fmt.group === 'Reel to reel' ? 'reel' : 'cassette'}: up to ${(Math.max(...peaks) * G.HK_FERRIC / 1000).toFixed(1)} kA/m at the tape.`);
};
pick('#magChips', 'mag', state.magnet.kind); pick('#magMove', 'mv', state.magnet.path);

$('#bulk').onclick = async () => {
  const t = state.tape; if (!t) return;
  player.stop(); t.addBulkErase();
  if (await renderTape('Bulk erasing')) afterTapeChange('Bulk erased: blank again, apart from its flaws and wear.');
};
pick('#shelfTime', 's', state.shelf.s); pick('#shelfTemp', 'c', state.shelf.c); pick('#shelfWind', 'w', state.shelf.w);
$('#cancel').onclick = () => pool.cancel();

// ---------------------------------------------------------------- step 5: listen
$('#play').onclick = () => {
  if (player.playing) { player.stop(); stopped(); return; }
  player.play(0); $('#play').textContent = '■ Stop'; reels.running = true;
  player.onend = stopped;
  tick();
};
function stopped() { $('#play').textContent = '▶ Play'; reels.running = false; vuL.set(-60); vuR.set(-60); }
const MOLRMS = 0.5 / Math.SQRT2;
function tick() {
  if (!player.playing) return;
  const [l, r] = player.levels();
  vuL.set(20 * Math.log10(l / MOLRMS + 1e-9)); vuR.set(20 * Math.log10(r / MOLRMS + 1e-9));
  reels.pack = player.position / player.duration; counter(player.position);
  drawWave($('#outwave'), state.out, 0, null, player.which === 'tape' ? '#ffb347' : '#6dff9e');
  const cv = $('#outwave'), g = cv.getContext('2d'), x = player.position / player.duration * cv.clientWidth;
  g.fillStyle = '#ffffff'; g.fillRect(x, 0, 1.5, cv.clientHeight);
  requestAnimationFrame(tick);
}
function setAB(which) { player.toggle(which); $$('#ab button').forEach(b => b.classList.toggle('on', b.dataset.ab === which)); }
$$('#ab button').forEach(b => b.onclick = () => setAB(b.dataset.ab));
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || !state.out) return;
  if (e.key === 'a' || e.key === 'A') setAB('original');
  if (e.key === 'b' || e.key === 'B') setAB('tape');
  if (e.key === ' ' && !$('#guided').hidden) { e.preventDefault(); $('#play').click(); }
});
$('#dl').onclick = () => {
  const pk = state.outPeak || 1, g = pk > 0.999 ? 0.999 / pk : 1;
  const chs = state.out.map(c => Float32Array.from(c, v => v * g));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(wavBlob(chs));
  const base = (state.srcName || 'sound').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim() || 'sound';
  a.download = `${base} - ${state.fmt.name.replace(/[^\w ]+/g, '').trim()}.wav`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
function ltas(chs) {   // long-term average spectrum, dB
  const N = 4096, re = new Float64Array(N), im = new Float64Array(N), acc = new Float64Array(N / 2);
  const x = chs[0]; let frames = 0;
  const hop = Math.max(N / 2, Math.floor((x.length - N) / 400));   // up to 400 frames spread over the whole take
  for (let s = 0; s + N <= x.length && frames < 400; s += hop, frames++) {
    for (let i = 0; i < N; i++) { re[i] = 0.5 * (chs[0][s + i] + chs[chs.length - 1][s + i]) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; }
    T.fft(re, im); for (let i = 0; i < N / 2; i++) acc[i] += re[i] * re[i] + im[i] * im[i];
  }
  const out = []; for (let f = 25; f < 22000; f *= 2 ** (1 / 12)) { const i = Math.round(f * N / T.FS), w = Math.max(1, Math.round(i * 0.03)); let s = 0; for (let k = i - w; k <= i + w; k++) s += acc[k] || 0; out.push([f, 10 * Math.log10(s / (2 * w + 1) / Math.max(1, frames) + 1e-20)]); }
  return out;
}
function drawSpectra() {
  const a = ltas(state.orig), b = ltas(state.out), top = Math.max(...a.map(v => v[1]), ...b.map(v => v[1]));
  plot($('#specPlot'), { series: [{ name: 'original', data: a.map(([f, v]) => [f, v - top]), color: '#6dff9e', width: 1.5 }, { name: 'tape', data: b.map(([f, v]) => [f, v - top]), color: col.a }],
    xlog: true, xlabel: 'Hz', ylabel: 'average level, dB', ymin: -100, ymax: 3, xticks: [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] });
}

// ---------------------------------------------------------------- workshop
const SCHEMA = [
  ['Tape', [
    ['V', 'Tape speed', 'cm/s', 100, 1, 80, 0.01], ['track', 'Track width', 'mm', 1000, 0.1, 6.5, 0.05], ['thick', 'Coating thickness', 'µm', 1e6, 1, 20, 0.1],
    ['particle', 'Particle type', 'select'], ['hkMed', 'Median switching field (× ferric)', '', 1, 0.3, 5, 0.01],
    ['sigHk', 'Switching-field spread σ (log)', '', 1, 0.05, 0.8, 0.01], ['sigTh', 'Easy-axis tilt spread σ', '°', 1, 0, 45, 0.5],
    ['mr', 'Remanence (× ferric)', '', 1, 0.2, 4, 0.01], ['pLen', 'Particle length', 'µm', 1, 0.05, 1, 0.01], ['pDiam', 'Particle diameter', 'µm', 1, 0.005, 0.2, 0.001],
    ['packing', 'Packing fraction', '', 1, 0.05, 0.6, 0.01], ['clump', 'Clump size (particles that act as one)', '', 1, 1, 200, 0.5], ['modNoise', 'Modulation-noise factor', '', 1, 0, 20, 0.1],
  ]],
  ['Heads', [
    ['gRec', 'Record gap', 'µm', 1e6, 0.3, 20, 0.1], ['dRec', 'Record head spacing', 'µm', 1e6, 0, 3, 0.01],
    ['gPb', 'Playback gap', 'µm', 1e6, 0.2, 10, 0.05], ['dPb', 'Playback head spacing', 'µm', 1e6, 0, 3, 0.01],
    ['headLen', 'Playback head length (0 = plain roll-off)', 'mm', 1000, 0, 20, 0.1], ['lowCut', 'Low roll-off (if no head length)', 'Hz', 1, 5, 200, 1],
    ['azimuthMin', 'Azimuth error', 'arcmin', 1, -30, 30, 0.5],
  ]],
  ['Electronics', [
    ['fBias', 'Bias frequency', 'kHz', 1e-3, 30, 400, 1], ['bias', 'Bias field (× median switching field)', '', 1, 0, 16, 0.01],
    ['drive', 'Record drive', '', 1, 0.01, 4, 0.001], ['levelDb', 'Recording level', 'dB', 1, -30, 18, 0.5],
    ['trimDb', 'Record EQ treble boost', 'dB', 1, -6, 40, 0.1], ['trimF', 'Record EQ boost frequency', 'kHz', 1e-3, 2, 24, 0.1],
    ['emph.t1', 'EQ time constant (treble)', 'µs', 1e6, 0, 200, 1, p => p.emph.type === 'std'], ['emph.t2', 'EQ time constant (bass, 0 = none)', 'µs', 1e6, 0, 5000, 10, p => p.emph.type === 'std'],
    ['emph.tau', 'Pre-emphasis time constant', 'µs', 1e6, 10, 500, 1, p => p.emph.type === 'shelf'], ['emph.ratio', 'Pre-emphasis ratio', '', 1, 1, 30, 0.5, p => p.emph.type === 'shelf'],
    ['eqMode', 'Loss make-up', 'select'], ['maxEqDb', 'Playback EQ limit', 'dB', 1, 0, 30, 0.5], ['outGain', 'Playback gain', '', 1, 0.001, 50, 0.001], ['agc', 'Automatic level (camera)', 'check'],
  ]],
  ['Transport', [['wrms', 'Wow & flutter (weighted rms)', '%', 1, 0, 2, 0.01], ['transport', 'Transport on', 'check']]],
  ['Tape life (next blank tape; shelf and wear apply now)', [
    ['gErase', 'Erase head gap', 'µm', 1e6, 2, 80, 0.5], ['eraseLevel', 'Erase head field (× median switching field)', '', 1, 0.2, 20, 0.1],
    ['base', 'Base film thickness', 'µm', 1e6, 3, 150, 0.5], ['reelR', 'Full reel radius', 'mm', 1000, 5, 200, 1], ['hubR', 'Hub radius', 'mm', 1000, 2, 80, 0.5],
    ['defectsPerM', 'Flaws per metre of new tape', '', 1, 0, 5, 0.01], ['betaMed', 'Energy barrier KV/kT (median)', '', 1, 20, 200, 1],
    ['betaSig', 'Energy barrier spread σ (log)', '', 1, 0.05, 1, 0.01], ['printK', 'Print-through coupling', '', 1, 0, 5, 0.01],
  ]],
  ['Simulation', [
    ['depth', 'Particle model', 'select'],
    ['layers', 'Layers through the coating', '', 1, 1, 24, 1], ['bins', 'Easy-axis angle bins', '', 1, 1, 24, 1],
    ['azBins', 'Easy-axis azimuth bins (3-D)', '', 1, 1, 8, 1, p => p.depth === 'deep'], ['sigInt', 'Neighbours’ field spread (× median switching field)', '', 1, 0, 0.6, 0.01, p => p.depth === 'deep'],
    ['selfField', 'Coating’s own field (× physical)', '', 1, 0, 1.5, 0.05, p => p.depth === 'deep'], ['headImage', 'Head’s mirror of that field', '', 1, 0, 1, 0.05, p => p.depth === 'deep'],
    ['demagIters', 'Self-consistency steps', '', 1, 0, 6, 1, p => p.depth === 'deep'],
    ['biasPair', 'Bias-phase pair (cancel residual bias)', 'check'], ['jitter', 'Random position within each cell', 'check'], ['noise', 'Particle noise', 'check'], ['seed', 'Random seed', '', 1, 1, 9999, 1],
  ]],
];
const getK = (p, k) => k.split('.').reduce((o, s) => o[s], p);
const setK = (p, k, v) => { const ks = k.split('.'); const last = ks.pop(); ks.reduce((o, s) => o[s], p)[last] = v; };
function wsParams() { const p = { ...state.p, emph: { ...state.p.emph } }; p.bias = state.aligned.bias * 10 ** (state.biasDb / 20); return p; }
function buildParams() {
  const box = $('#params'); box.innerHTML = `<p class="hint">Format: <b>${state.fmt.name}</b>. Every change also applies to the guided steps.</p>`;
  const p = wsParams();
  for (const [group, items] of SCHEMA) {
    const h = document.createElement('h4'); h.textContent = group; box.appendChild(h);
    for (const [k, label, unit, scale, min, max, step, show] of items) {
      if (show && !show(p)) continue;
      const row = document.createElement('div'); row.className = 'prm';
      if (unit === 'select') {
        const opts = k === 'particle' ? Object.entries(T.PARTICLES).map(([id, P]) => [id, P.name]) : k === 'depth' ? [['fast', 'Fast: independent particles'], ['deep', 'Deep: 3-D, interacting (much slower)']] : [['record', 'record side (a real deck)'], ['playback', 'playback side (the prototype)']];
        row.innerHTML = `<label>${label}</label><select>${opts.map(([v, n]) => `<option value="${v}" ${v === getK(p, k) ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
        row.querySelector('select').onchange = e => {
          if (k === 'depth') { setDepth(e.target.value); return; }
          if (k === 'particle') { const P = T.PARTICLES[e.target.value]; Object.assign(state.p, { particle: e.target.value, hkMed: P.hk, sigHk: P.sigHk, sigTh: P.sigTh, mr: P.mr, pLen: P.len, pDiam: P.diam, packing: P.packing }); buildParams(); }
          else state.p[k] = e.target.value;
          changed();
        };
      } else if (unit === 'check') {
        row.className = 'prm check';
        row.innerHTML = `<label>${label}</label><input type="checkbox" ${getK(p, k) !== false && getK(p, k) ? 'checked' : ''}>`;
        row.querySelector('input').onchange = e => { state.p[k] = e.target.checked; changed(); };
      } else {
        const v = getK(p, k) * scale;
        row.innerHTML = `<label>${label}${unit ? ` (${unit})` : ''}</label><input type="number" step="${step}" value="${+v.toPrecision(5)}"><input type="range" min="${min}" max="${max}" step="${step}" value="${v}">`;
        const [num, rng] = row.querySelectorAll('input');
        const set = val => {
          if (k === 'bias') { state.biasDb = 20 * Math.log10(Math.max(1e-3, val) / state.aligned.bias); }
          else setK(state.p, k, val / scale);
          if (k === 'outGain') state.userGain = true;
          changed(k);
        };
        num.onchange = () => { rng.value = num.value; set(+num.value); };
        rng.oninput = () => { num.value = rng.value; set(+rng.value); };
      }
      box.appendChild(row);
    }
  }
}
// switching the particle model: each has its own alignment, and a tape is one or the other
function setDepth(depth) {
  const q = T.defaultParams(state.fmt, { depth }), lv = state.p.levelDb;
  Object.assign(state.p, { depth, bias: q.bias, trimDb: q.trimDb, trimF: q.trimF, drive: q.drive, outGain: q.outGain, Ms: q.Ms, levelDb: lv });
  if (depth === 'deep') { state.p.layers = Math.min(state.p.layers, 6); state.p.bins = Math.min(state.p.bins, 4); }
  state.aligned = { bias: q.bias, trimDb: q.trimDb, trimF: q.trimF, drive: q.drive, outGain: q.outGain }; state.biasDb = 0; state.biasCurve = null; state.userGain = false;
  if (state.tape) { state.tape = null; updateTapePanel(); unlock(); }
  buildParams();
  $('#wsNote').textContent = depth === 'deep' ? 'Deep model: easy axes in 3-D, particles in their neighbours’ fields, and the coating’s own field while recording. About 50 times slower: record short takes. The next recording starts a blank tape.' : 'Fast model. The next recording starts a blank tape.';
}
let calTimer = null;
function changed(k) {
  state.biasCurve = null;
  if (k === 'outGain' || k === 'levelDb' || k === 'bias') return;
  // keep the playback level matched to the input: recalibrate the playback gain after a change
  clearTimeout(calTimer); calTimer = setTimeout(recalibrate, 400);
}
async function recalibrate() {
  if (state.userGain) return;
  $('#wsNote').textContent = 'Re-matching the playback level…';
  const r = await pool.measure('calibrate', { ...wsParams(), layers: Math.min(8, state.p.layers), bins: Math.min(8, state.p.bins) });
  state.p.outGain = r.outGain; state.aligned.outGain = r.outGain;
  $('#wsNote').textContent = '';
  if (!$('#workshop').hidden) { const el = [...$$('.prm')].find(r => r.textContent.startsWith('Playback gain')); if (el) { const [n, g] = el.querySelectorAll('input'); n.value = +r.outGain.toPrecision(5); g.value = r.outGain; } }
}
$('#realign').onclick = async () => {
  $('#wsNote').textContent = 'Aligning: sweeping the bias, then setting the record EQ… (a few seconds)';
  const r = await pool.measure('align', { ...wsParams(), levelDb: 0 }, { fA: state.p.V > 0.15 ? 10000 : state.p.V > 0.06 ? 6300 : state.p.V > 0.035 ? 10000 : 4000, overDb: state.p.V > 0.06 ? 3 : 2, fT: Math.min(16000, 16000 * Math.sqrt(state.p.V / 0.381)), trimF: Math.min(18000, 1.3 * Math.min(16000, 16000 * Math.sqrt(state.p.V / 0.381))) });
  Object.assign(state.p, { bias: r.bias, trimDb: r.trimDb, trimF: r.trimF, drive: r.drive, outGain: r.outGain });
  state.aligned = { ...r }; state.biasDb = 0; state.userGain = false;
  $('#wsNote').textContent = `Aligned: bias ${r.bias.toFixed(2)}, record EQ +${r.trimDb.toFixed(1)} dB at ${(r.trimF / 1000).toFixed(1)} kHz.`;
  buildParams();
};
$('#reset').onclick = () => { const lv = state.p.levelDb; loadFormat(state.fmt); state.p.levelDb = lv; state.userGain = false; buildParams(); $('#wsNote').textContent = 'Back to the format’s aligned settings.'; };
const MEAS = {
  biasCurve: r => plot($('#p_biasCurve'), { series: [{ name: '1 kHz', data: r.r1, color: col.a }, { name: '10 kHz', data: r.r10, color: col.b }], xlog: true, xlabel: 'bias field', ylabel: 'dB re aligned 1 kHz', ymin: -45, ymax: 6, marks: [{ x: r.bias, label: 'now' }], xticks: [0.5, 1, 2, 5, 10] }),
  response: r => plot($('#p_response'), { series: [{ name: '−20 dB re MOL', data: r.small, color: col.a }, { name: 'at MOL: treble saturates', data: r.mol, color: col.b }], xlog: true, xlabel: 'Hz', ylabel: 'dB re 1 kHz', ymin: -30, ymax: 8, xticks: [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] }),
  levels: r => plot($('#p_levels'), { series: [{ name: 'output re input (dB)', data: r.pts.map(v => [v[0], v[1] - v[0]]), color: col.a }, { name: 'THD (%)', data: r.pts.map(v => [v[0], v[2]]), color: col.b }, { name: '3rd harmonic (%)', data: r.pts.map(v => [v[0], 100 * (v[3][2] || 0)]), color: col.d, width: 1 }],
    xlabel: 'input re MOL (dB)', ylabel: 'dB  /  %', ymin: -12, ymax: 20, marks: [{ x: r.molDb, label: `MOL ${r.molDb >= 0 ? '+' : ''}${r.molDb.toFixed(1)} dB` }] }),
  noise: r => plot($('#p_noise'), { series: [{ name: 'noise spectrum (dB/Hz)', data: r.spec, color: col.a }], xlog: true, xlabel: 'Hz', ylabel: 'dB', note: `S/N re MOL ${r.snr.toFixed(1)} dB · ${r.snrA.toFixed(1)} dB(A) · ${(r.perCell).toExponential(1)} particles per cell`, xticks: [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000] }),
  depthCompare: r => plot($('#p_depthCompare'), { series: [{ name: 'fast, −20 dB', data: r.fast.small, color: col.a }, { name: 'deep, −20 dB', data: r.deep.small, color: col.b }, { name: 'fast at MOL', data: r.fast.mol, color: col.a, width: 1 }, { name: 'deep at MOL', data: r.deep.mol, color: col.b, width: 1 }],
    xlog: true, xlabel: 'Hz', ylabel: 'dB re 1 kHz', ymin: -30, ymax: 8, xticks: [100, 200, 500, 1000, 2000, 5000, 10000], note: `THD at MOL ${(r.fast.thd * 100).toFixed(1)} / ${(r.deep.thd * 100).toFixed(1)} %` }),
  spinRule: r => plot($('#p_spinRule'), { series: [{ name: 'engine’s rule (astroid)', data: r.line, color: col.c }, { name: 'LLG, slow field', data: r.slow, color: col.b, dot: true, line: false }, { name: `LLG, ${r.unitNs.toFixed(2)} ns rise`, data: r.fast, color: col.d, dot: true, line: false }],
    xlabel: 'angle between the field and the particle’s axis (°)', ylabel: 'switching field (× anisotropy field)', ymin: 0.3, ymax: 1.1 }),
  spinTime: r => plot($('#p_spinTime'), { series: [{ name: `Néel–Brown, barrier KV/kT = ${r.beta}`, data: r.curve, color: col.c }, { name: 'LLG with a thermal field', data: r.pts, color: col.b, dot: true, line: false }],
    xlabel: 'how long the field lasts (log₁₀ seconds)', ylabel: 'switching field (× anisotropy field)', ymin: 0, ymax: 0.7, marks: r.marks.map(([x, label]) => ({ x, label })) }),
  particleCheck: r => plot($('#p_particleCheck'), { series: [{ name: 'formula', data: r.model, color: col.c }, { name: 'no neighbours', data: r.alone, color: col.e, width: 1 }, { name: `${r.N} particles`, data: r.mc, color: col.b, dot: true, line: false }, { name: 'vector neighbours', data: r.vector, color: col.a, dot: true, line: false }, { name: 'with heat', data: r.thermal, color: col.d, dot: true, line: false }],
    xlabel: 'steady field along the tape (× median switching field)', ylabel: 'magnetisation left', ymin: -1, ymax: 1, note: `${r.depthUm.toFixed(1)} µm deep` }),
  depth: r => plot($('#p_depth'), { series: [{ name: '1 kHz', data: r[1000], color: col.a, dot: true }, { name: '10 kHz', data: r[10000], color: col.b, dot: true }], xlabel: 'depth below the head (µm)', ylabel: 'recorded magnetisation', ymin: 0 }),
};
async function measure(what) {
  const btn = $(`[data-m="${what}"]`), label = btn.textContent; btn.disabled = true; btn.textContent = 'Working…';
  try { MEAS[what](await pool.measure(what, wsParams())); } catch (e) { $('#wsNote').textContent = e.message; }
  btn.disabled = false; btn.textContent = label;
}
$$('[data-m]').forEach(b => b.onclick = () => measure(b.dataset.m));
$('#measureAll').onclick = () => ['biasCurve', 'response', 'levels', 'noise', 'depth'].forEach(measure);

// ---------------------------------------------------------------- start
buildFormats();
loadFormat(state.fmt);
syncGuided();
unlock();
updateTapePanel();
magnetNote();
measureBiasCurve();
window.addEventListener('resize', () => { if (state.store.length) stripe($('#stripe'), state.store, state.stripeL, true); if (state.src) drawWave($('#srcwave'), state.src, state.start, state.len); drawBiasCurve(); if (state.out) { drawWave($('#outwave'), state.out, 0, null, '#ffb347'); drawSpectra(); } });
