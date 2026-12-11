// The disk computer's BASIC: new code in the 1978 floating-point dialect of the 6502 home computers, with the disk
// commands of the 1983 system on top (CATALOG, LOAD, SAVE, RUN name, DELETE, RENAME, LOCK, UNLOCK, PREFIX; FORMAT is this
// machine's own). Programs are kept as that machine kept them: keywords crunched to one-byte tokens (the same values), so a
// saved program is the same bytes it would have been, starting at 0801h.
//
// As there, keywords are found anywhere in a line, spaces or not, so a variable cannot contain one (SCORE holds OR), and
// only the first two letters of a name count.
import { FsError } from './volume.js';

export const TOKENS = ['END', 'FOR', 'NEXT', 'DATA', 'INPUT', 'DEL', 'DIM', 'READ', 'GR', 'TEXT', 'PR#', 'IN#', 'CALL', 'PLOT', 'HLIN', 'VLIN', 'HGR2', 'HGR', 'HCOLOR=', 'HPLOT', 'DRAW', 'XDRAW', 'HTAB', 'HOME', 'ROT=', 'SCALE=', 'SHLOAD', 'TRACE', 'NOTRACE', 'NORMAL', 'INVERSE', 'FLASH', 'COLOR=', 'POP', 'VTAB', 'HIMEM:', 'LOMEM:', 'ONERR', 'RESUME', 'RECALL', 'STORE', 'SPEED=', 'LET', 'GOTO', 'RUN', 'IF', 'RESTORE', '&', 'GOSUB', 'RETURN', 'REM', 'STOP', 'ON', 'WAIT', 'LOAD', 'SAVE', 'DEF', 'POKE', 'PRINT', 'CONT', 'LIST', 'CLEAR', 'GET', 'NEW',
  'TAB(', 'TO', 'FN', 'SPC(', 'THEN', 'AT', 'NOT', 'STEP', '+', '-', '*', '/', '^', 'AND', 'OR', '>', '=', '<', 'SGN', 'INT', 'ABS', 'USR', 'FRE', 'SCRN(', 'PDL', 'POS', 'SQR', 'RND', 'LOG', 'EXP', 'COS', 'SIN', 'TAN', 'ATN', 'PEEK', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$', 'LEFT$', 'RIGHT$', 'MID$'];
const K = {}; TOKENS.forEach((t, i) => { K[t] = 0x80 + i; });
const FUNCS = new Set(TOKENS.slice(TOKENS.indexOf('SGN')));
FUNCS.add('SCRN(');
export const START = 0x0801;
const ERRS = { NF: ['NEXT WITHOUT FOR', 0], SN: ['SYNTAX', 16], RG: ['RETURN WITHOUT GOSUB', 22], OD: ['OUT OF DATA', 42], IQ: ['ILLEGAL QUANTITY', 53], OV: ['OVERFLOW', 69], OM: ['OUT OF MEMORY', 77], UL: ["UNDEF'D STATEMENT", 90], BS: ['BAD SUBSCRIPT', 107], DD: ["REDIM'D ARRAY", 120], DZ: ['DIVISION BY ZERO', 133], ID: ['ILLEGAL DIRECT', 149], TM: ['TYPE MISMATCH', 163], LS: ['STRING TOO LONG', 176], CN: ["CAN'T CONTINUE", 210], UF: ["UNDEF'D FUNCTION", 224] };
class BErr extends Error { constructor(code) { super(code); this.code = code; } }
const fail = c => { throw new BErr(c); };

export function crunch(text) {
  const s = text, out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === ' ') { i++; continue; }
    if (c === '"') { let j = s.indexOf('"', i + 1); if (j < 0) j = s.length - 1; for (let k = i; k <= j; k++) out.push(s.charCodeAt(k) & 127); i = j + 1; continue; }
    if (c === '?') { out.push(K.PRINT); i++; continue; }
    const u = c.toUpperCase();
    if (u >= '0' && u <= ';') { out.push(u.charCodeAt(0)); i++; continue; }
    let hit = -1, end = 0;
    for (let t = 0; t < TOKENS.length; t++) {
      const kw = TOKENS[t]; let j = i, k = 0;
      while (k < kw.length && j < s.length) { if (s[j] === ' ') { j++; continue; } if (s[j].toUpperCase() !== kw[k]) break; j++; k++; }
      if (k < kw.length) continue;
      if (kw === 'AT') { let q = j; while (s[q] === ' ') q++; const n = (s[q] || '').toUpperCase(); if (n === 'N') continue; if (n === 'O') break; }   // ATN; A TO
      hit = t; end = j; break;
    }
    if (hit < 0) { out.push(u.charCodeAt(0) & 127); i++; continue; }
    out.push(0x80 + hit); i = end;
    if (TOKENS[hit] === 'REM') while (i < s.length) out.push(s.charCodeAt(i++) & 127);
    else if (TOKENS[hit] === 'DATA') { let q = false; while (i < s.length && (q || s[i] !== ':')) { if (s[i] === '"') q = !q; out.push(s.charCodeAt(i++) & 127); } }
  }
  return Uint8Array.from(out);
}
export function listing(b) { let o = ''; for (const v of b) o += v >= 0x80 ? ' ' + TOKENS[v - 0x80] + ' ' : String.fromCharCode(v); return o; }
export function fmt(x) {
  if (x === 0) return '0';
  const ax = Math.abs(x), sg = x < 0 ? '-' : '';
  if (ax >= 999999999.5 || ax < 0.01) { let [m, e] = ax.toExponential(8).split('e'); if (m.includes('.')) m = m.replace(/0+$/, '').replace(/\.$/, ''); const en = +e; return sg + m + 'E' + (en < 0 ? '-' : '+') + String(Math.abs(en)).padStart(2, '0'); }
  let s = ax.toPrecision(9); if (s.includes('.')) s = s.replace(/0+$/, '').replace(/\.$/, ''); if (s.startsWith('0.')) s = s.slice(1);
  return sg + s;
}

function lex(b) {
  const t = []; let i = 0; const dig = v => v >= 48 && v <= 57;
  while (i < b.length) {
    const c = b[i];
    if (c >= 0x80) {
      const kw = TOKENS[c - 0x80]; i++;
      if (kw === 'REM') { t.push({ k: 'kw', v: 'REM' }); break; }
      if (kw === 'DATA') { let s = '', q = false; while (i < b.length && (q || b[i] !== 58)) { if (b[i] === 34) q = !q; s += String.fromCharCode(b[i++]); } t.push({ k: 'kw', v: 'DATA', text: s }); continue; }
      t.push({ k: 'kw', v: kw }); continue;
    }
    if (c === 34) { let s = ''; i++; while (i < b.length && b[i] !== 34) s += String.fromCharCode(b[i++]); i++; t.push({ k: 'str', v: s }); continue; }
    if (dig(c) || c === 46) {
      let s = ''; while (i < b.length && (dig(b[i]) || b[i] === 46)) s += String.fromCharCode(b[i++]);
      if (b[i] === 69) { let j = i + 1, sg = ''; if (b[j] === K['+']) j++; else if (b[j] === K['-']) { sg = '-'; j++; } if (dig(b[j])) { let e = ''; while (dig(b[j])) e += String.fromCharCode(b[j++]); s += 'E' + sg + e; i = j; } }
      t.push({ k: 'num', v: parseFloat(s) || 0 }); continue;
    }
    if (c >= 65 && c <= 90) { let s = ''; while (i < b.length && ((b[i] >= 65 && b[i] <= 90) || dig(b[i]))) s += String.fromCharCode(b[i++]); let ty = ''; if (b[i] === 36 || b[i] === 37) ty = String.fromCharCode(b[i++]); t.push({ k: 'id', v: s.slice(0, 2) + ty, ty }); continue; }
    t.push({ k: 'ch', v: String.fromCharCode(c) }); i++;
  }
  return t;
}
const REL = { '<': 'LT', '>': 'GT', '=': 'EQ', '<=': 'LE', '=<': 'LE', '>=': 'GE', '=>': 'GE', '<>': 'NE', '><': 'NE' };
const SIMPLE = new Set(['END', 'STOP', 'CONT', 'NEW', 'CLEAR', 'HOME', 'TEXT', 'GR', 'HGR', 'HGR2', 'NORMAL', 'INVERSE', 'FLASH', 'TRACE', 'NOTRACE', 'RETURN', 'POP', 'RESTORE', 'RESUME']);
const ONE = new Set(['HTAB', 'VTAB', 'COLOR=', 'HCOLOR=', 'SPEED=', 'ROT=', 'SCALE=', 'PR#', 'IN#', 'CALL', 'HIMEM:', 'LOMEM:']);
class Parser {
  constructor(t) { this.t = t; this.i = 0; }
  peek() { return this.t[this.i]; }
  next() { return this.t[this.i++]; }
  is(k, v) { const p = this.t[this.i]; return !!p && p.k === k && p.v === v; }
  eatKw(v) { if (this.is('kw', v)) { this.i++; return true; } return false; }
  eatCh(v) { if (this.is('ch', v)) { this.i++; return true; } return false; }
  wantKw(v) { if (!this.eatKw(v)) fail('SN'); }
  wantCh(v) { if (!this.eatCh(v)) fail('SN'); }
  atEnd() { const p = this.peek(); return !p || (p.k === 'ch' && p.v === ':'); }
  num() { const p = this.next(); if (!p || p.k !== 'num') fail('SN'); return p.v; }
  expr() { let a = this.and(); while (this.eatKw('OR')) a = { t: 'b', op: 'OR', a, b: this.and() }; return a; }
  and() { let a = this.rel(); while (this.eatKw('AND')) a = { t: 'b', op: 'AND', a, b: this.rel() }; return a; }
  rel() { let a = this.add(); for (;;) { let op = ''; while (this.is('kw', '<') || this.is('kw', '=') || this.is('kw', '>')) op += this.next().v; if (!op) return a; if (!REL[op]) fail('SN'); a = { t: 'b', op: REL[op], a, b: this.add() }; } }
  add() { let a = this.mul(); for (;;) { if (this.eatKw('+')) a = { t: 'b', op: '+', a, b: this.mul() }; else if (this.eatKw('-')) a = { t: 'b', op: '-', a, b: this.mul() }; else return a; } }
  mul() { let a = this.unary(); for (;;) { if (this.eatKw('*')) a = { t: 'b', op: '*', a, b: this.unary() }; else if (this.eatKw('/')) a = { t: 'b', op: '/', a, b: this.unary() }; else return a; } }
  unary() { if (this.eatKw('-')) return { t: 'u', op: '-', a: this.unary() }; if (this.eatKw('+')) return this.unary(); if (this.eatKw('NOT')) return { t: 'u', op: 'NOT', a: this.unary() }; return this.pow(); }
  powArg() { if (this.eatKw('-')) return { t: 'u', op: '-', a: this.powArg() }; if (this.eatKw('+')) return this.powArg(); return this.atom(); }
  pow() { let a = this.atom(); while (this.eatKw('^')) a = { t: 'b', op: '^', a, b: this.powArg() }; return a; }
  atom() {
    const p = this.next(); if (!p) fail('SN');
    if (p.k === 'num') return { t: 'n', v: p.v };
    if (p.k === 'str') return { t: 's', v: p.v };
    if (p.k === 'ch' && p.v === '(') { const e = this.expr(); this.wantCh(')'); return e; }
    if (p.k === 'id') return this.varRef(p);
    if (p.k === 'kw' && p.v === 'FN') { const id = this.next(); if (!id || id.k !== 'id') fail('SN'); this.wantCh('('); const a = this.expr(); this.wantCh(')'); return { t: 'fn', name: id.v, a }; }
    if (p.k === 'kw' && FUNCS.has(p.v)) { if (!p.v.endsWith('(')) this.wantCh('('); const args = [this.expr()]; while (this.eatCh(',')) args.push(this.expr()); this.wantCh(')'); return { t: 'f', name: p.v, args }; }
    fail('SN');
  }
  varRef(p) { const v = { t: 'v', name: p.v, ty: p.ty, idx: null }; if (this.eatCh('(')) { v.idx = [this.expr()]; while (this.eatCh(',')) v.idx.push(this.expr()); this.wantCh(')'); } return v; }
  lvalue() { const p = this.next(); if (!p || p.k !== 'id') fail('SN'); return this.varRef(p); }
  line() { const out = []; for (;;) { while (this.eatCh(':')) { /* empty statement */ } if (!this.peek()) break; this.stmt(out); if (this.peek() && !this.is('ch', ':')) fail('SN'); } return out; }
  stmt(out) {
    const p = this.peek();
    if (p.k === 'id') { const v = this.lvalue(); this.wantKw('='); out.push({ s: 'LET', v, e: this.expr() }); return; }
    if (p.k !== 'kw') fail('SN');
    this.i++; const kw = p.v;
    if (SIMPLE.has(kw)) { out.push({ s: kw }); return; }
    if (ONE.has(kw)) { out.push({ s: kw, e: this.expr() }); return; }
    switch (kw) {
      case 'REM': return;
      case 'DATA': out.push({ s: 'DATA', text: p.text }); return;
      case 'LET': { const v = this.lvalue(); this.wantKw('='); out.push({ s: 'LET', v, e: this.expr() }); return; }
      case 'PRINT': {
        const items = [];
        while (!this.atEnd()) {
          if (this.eatCh(';')) items.push({ sep: ';' }); else if (this.eatCh(',')) items.push({ sep: ',' });
          else if (this.eatKw('TAB(')) { items.push({ tab: this.expr() }); this.wantCh(')'); } else if (this.eatKw('SPC(')) { items.push({ spc: this.expr() }); this.wantCh(')'); }
          else items.push({ e: this.expr() });
        }
        out.push({ s: 'PRINT', items }); return;
      }
      case 'INPUT': { const st = { s: 'INPUT', prompt: null, vars: [] }; if (this.peek() && this.peek().k === 'str') { st.prompt = this.next().v; this.wantCh(';'); } do st.vars.push(this.lvalue()); while (this.eatCh(',')); out.push(st); return; }
      case 'GET': out.push({ s: 'GET', v: this.lvalue() }); return;
      case 'READ': { const st = { s: 'READ', vars: [] }; do st.vars.push(this.lvalue()); while (this.eatCh(',')); out.push(st); return; }
      case 'DIM': { const st = { s: 'DIM', arr: [] }; do { const v = this.lvalue(); if (!v.idx) fail('SN'); st.arr.push(v); } while (this.eatCh(',')); out.push(st); return; }
      case 'GOTO': out.push({ s: 'GOTO', n: this.num() }); return;
      case 'GOSUB': out.push({ s: 'GOSUB', n: this.num() }); return;
      case 'ON': { const e = this.expr(), sub = this.eatKw('GOSUB'); if (!sub) this.wantKw('GOTO'); const list = [this.num()]; while (this.eatCh(',')) list.push(this.num()); out.push({ s: 'ON', e, sub, list }); return; }
      case 'ONERR': this.wantKw('GOTO'); out.push({ s: 'ONERR', n: this.num() }); return;
      case 'IF': {
        const e = this.expr(); out.push({ s: 'IF', e });
        if (this.eatKw('GOTO')) { out.push({ s: 'GOTO', n: this.num() }); return; }
        this.wantKw('THEN');
        if (this.peek() && this.peek().k === 'num') { out.push({ s: 'GOTO', n: this.num() }); return; }
        if (!this.atEnd()) this.stmt(out);
        return;
      }
      case 'FOR': { const v = this.lvalue(); if (v.idx || v.ty === '$') fail('SN'); this.wantKw('='); const a = this.expr(); this.wantKw('TO'); const b = this.expr(); out.push({ s: 'FOR', v, a, b, c: this.eatKw('STEP') ? this.expr() : null }); return; }
      case 'NEXT': { const vs = []; if (!this.atEnd()) do vs.push(this.lvalue().name); while (this.eatCh(',')); out.push({ s: 'NEXT', vs }); return; }
      case 'RUN': out.push({ s: 'RUN', n: this.atEnd() ? null : this.num() }); return;
      case 'LIST': { let a = null, b = null, range = false; if (!this.atEnd() && this.peek().k === 'num') a = this.num(); if (this.eatCh(',') || this.eatKw('-')) { range = true; if (!this.atEnd()) b = this.num(); } out.push({ s: 'LIST', a, b: range ? b : a }); return; }
      case 'DEL': { const a = this.num(); this.wantCh(','); out.push({ s: 'DEL', a, b: this.num() }); return; }
      case 'PLOT': { const x = this.expr(); this.wantCh(','); out.push({ s: 'PLOT', x, y: this.expr() }); return; }
      case 'HLIN': case 'VLIN': { const a = this.expr(); this.wantCh(','); const b = this.expr(); this.wantKw('AT'); out.push({ s: kw, a, b, at: this.expr() }); return; }
      case 'HPLOT': { const st = { s: 'HPLOT', cont: this.eatKw('TO'), pts: [] }; do { const x = this.expr(); this.wantCh(','); st.pts.push([x, this.expr()]); } while (this.eatKw('TO')); out.push(st); return; }
      case 'POKE': { const a = this.expr(); this.wantCh(','); out.push({ s: 'POKE', a, b: this.expr() }); return; }
      case 'WAIT': { this.expr(); while (this.eatCh(',')) this.expr(); out.push({ s: 'NOP' }); return; }
      case 'DRAW': case 'XDRAW': { this.expr(); if (this.eatKw('AT')) { this.expr(); this.wantCh(','); this.expr(); } out.push({ s: 'NOP' }); return; }
      case 'DEF': { this.wantKw('FN'); const id = this.next(); if (!id || id.k !== 'id') fail('SN'); this.wantCh('('); const par = this.next(); if (!par || par.k !== 'id') fail('SN'); this.wantCh(')'); this.wantKw('='); out.push({ s: 'DEF', name: id.v, par: par.v, e: this.expr() }); return; }
      default: fail('SN');
    }
  }
}
export const parse = bytes => new Parser(lex(bytes)).line();
const DOSCMD = /^\s*(CATALOG|CAT|PREFIX|LOAD|SAVE|RUN|DELETE|RENAME|UNLOCK|LOCK|FORMAT|-)(?![A-Z0-9=$%(])\s*(.*)$/i;

// io: { scr, vol(slot) -> Volume, hasDisk(slot), bell(), click(), paddle(n) }
export class Basic2 {
  constructor(io) { this.io = io; this.scr = io.scr; this.mem = new Uint8Array(65536); this.lines = []; this.slot = 6; this.rndSeed = (Date.now() & 0x7fffffff) || 1; this.reset(); }
  reset() {
    this.vars = new Map(); this.arrs = new Map(); this.fns = new Map(); this.gosub = []; this.fors = []; this.dataAt = 0; this.dataItems = null;
    this.onErr = null; this.errPc = null; this.errCode = 0; this.errLine = 0; this.cont = null; this.pc = { li: -1, si: 0 }; this.direct = [];
    this.state = 'ready'; this.edit = ''; this.ahead = []; this.latch = 0; this.dosLine = null; this.lineStart = true; this.dtok = null; this.color = 0; this.hcolor = 3; this.last = [0, 0]; this.lastRnd = 0.5;
  }
  clearVars() { this.vars.clear(); this.arrs.clear(); this.fns.clear(); this.gosub = []; this.fors = []; this.dataAt = 0; this.dataItems = null; this.onErr = null; this.cont = null; }
  // ------------------------------------------------ the screen
  out(c) {
    if (this.dosLine !== null) { if (c === 13) { const cmd = this.dosLine; this.dosLine = null; this.lineStart = true; this.dos(cmd, true); } else this.dosLine += String.fromCharCode(c); return; }
    if (c === 4 && this.lineStart) { this.dosLine = ''; return; }
    if (c === 7) { if (this.io.bell) this.io.bell(); return; }
    this.lineStart = c === 13; this.scr.put(c);
  }
  print(s) { for (let i = 0; i < s.length; i++) this.out(s.charCodeAt(i)); }
  fresh() { if (this.scr.ch !== 0) this.out(13); }
  prompt() { this.fresh(); this.state = 'ready'; this.edit = ''; this.scr.style = 0; this.out(93); this.pc = { li: -1, si: 0 }; while (this.ahead.length && this.state === 'ready') this.key(this.ahead.shift()); }
  // ------------------------------------------------ keys
  key(c) {
    if (c === 3 || c === 27) { this.breakKey(); return; }
    if (this.state === 'get') { const st = this.getSt; this.state = 'run'; try { const ch = String.fromCharCode(c); this.setVar(st.v, st.v.ty === '$' ? ch : (parseFloat(ch) || 0)); } catch (e) { this.caught(e); } return; }
    // a running program sees one key at a time (the keyboard's latch); keys typed while a direct command is still busy are kept
    if (this.state === 'run' || this.state === 'disk' || this.state === 'list' || this.state === 'idle') { if (this.pc.li >= 0 && this.state !== 'list') this.latch = c | 0x80; else if (this.ahead.length < 240) this.ahead.push(c); return; }
    if (c === 13) { const s = this.edit; this.edit = ''; this.out(13); if (this.state === 'input') this.inputLine(s); else this.enter(s); return; }
    if (c === 8 || c === 127) { if (this.edit.length) { this.edit = this.edit.slice(0, -1); this.scr.put(8); this.scr.put(32); this.scr.put(8); } return; }
    if (c >= 32 && c < 127 && this.edit.length < 239) { const ch = String.fromCharCode(c).toUpperCase(); this.edit += ch; this.out(ch.charCodeAt(0)); }
  }
  breakKey() {
    if (this.state === 'run' || this.state === 'input' || this.state === 'get' || this.state === 'list' || this.state === 'disk') {
      const li = this.pc.li; this.dtok = null; this.dosLine = null; if (li >= 0 && this.state !== 'list') this.cont = { ...this.cur };
      this.fresh(); this.print(li >= 0 && this.state !== 'list' ? `\rBREAK IN ${this.lines[li].n}\r` : '\r'); this.prompt();
    }
  }
  get cursor() { return this.state === 'ready' || this.state === 'input' || this.state === 'get'; }
  // ------------------------------------------------ lines
  boot() {
    this.reset(); this.lines = []; this.scr.setMode('text'); this.scr.home(); this.scr.cv = 0; this.scr.ch = 11; this.print('MAGNETONE DISK BASIC\r');
    this.state = 'ready';
    this.wait(async () => { for (const slot of [6, 5]) { if (!this.io.hasDisk(slot)) continue; this.slot = slot; try { return await this.io.vol(slot).load('STARTUP'); } catch (e) { if (e && e.fs && e.message === 'PATH NOT FOUND') return null; throw e; } } return null; },
      f => { if (f && f.type === 0xFC) { this.fromImage(f.bytes); this.runFrom(null); } }, false);
  }
  enter(s) {
    const m = /^\s*(\d+)\s?(.*)$/.exec(s);
    if (m) { this.storeLine(+m[1], m[2]); this.state = 'ready'; this.out(93); return; }
    if (!s.trim()) { this.out(93); return; }
    this.pc = { li: -1, si: 0 }; this.cur = null;
    const d = DOSCMD.exec(s);
    if (d && !(d[1].toUpperCase() === 'RUN' && /^\d*$/.test(d[2].trim()))) { try { this.dos(s, false); } catch (e) { this.caught(e); } return; }   // RUN alone, or RUN 100, is BASIC's own
    try { this.direct = parse(crunch(s)); } catch (e) { this.caught(e); return; }
    this.state = 'run';
  }
  storeLine(n, text) {
    if (n > 63999) return;
    const b = crunch(text), i = this.lines.findIndex(l => l.n >= n), has = i >= 0 && this.lines[i].n === n;
    if (!b.length) { if (has) this.lines.splice(i, 1); } else if (has) this.lines[i] = { n, b, st: null }; else this.lines.splice(i < 0 ? this.lines.length : i, 0, { n, b, st: null });
    this.cont = null;
  }
  image() { const out = []; let addr = START; for (const l of this.lines) { addr += 5 + l.b.length; out.push(addr & 255, addr >> 8, l.n & 255, l.n >> 8, ...l.b, 0); } out.push(0, 0); return Uint8Array.from(out); }
  fromImage(bytes) {
    const lines = []; let p = 0;
    while (p + 4 <= bytes.length && (bytes[p] | bytes[p + 1])) { const n = bytes[p + 2] | (bytes[p + 3] << 8); let q = p + 4; while (q < bytes.length && bytes[q]) q++; lines.push({ n, b: bytes.slice(p + 4, q), st: null }); p = q + 1; }
    this.lines = lines; this.clearVars();
  }
  stmtsOf(li) { const l = this.lines[li]; if (!l.st) l.st = parse(l.b); return l.st; }
  lineIndex(n) { let lo = 0, hi = this.lines.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1, v = this.lines[m].n; if (v === n) return m; if (v < n) lo = m + 1; else hi = m - 1; } return -1; }
  jump(n) { const li = this.lineIndex(n); if (li < 0) fail('UL'); this.pc = { li, si: 0 }; }
  runFrom(n) { this.clearVars(); this.scr.style = 0; if (!this.lines.length) { if (this.state !== 'idle') this.prompt(); return; } if (n === null) this.pc = { li: 0, si: 0 }; else this.jump(n); this.state = 'run'; }
  // ------------------------------------------------ running
  tick(budget) {
    if (this.state === 'list') { for (let k = 0; k < 2 && this.state === 'list'; k++) { const l = this.lines[this.listAt.i]; if (!l || l.n > this.listAt.to) { this.prompt(); break; } this.print(` ${l.n} ${listing(l.b)}\r`); this.listAt.i++; } return; }
    for (let k = 0; k < budget && this.state === 'run'; k++) this.step();
  }
  step() {
    let stmts;
    try {
      stmts = this.pc.li < 0 ? this.direct : this.stmtsOf(this.pc.li);
      if (this.pc.si >= stmts.length) {
        if (this.pc.li < 0 || this.pc.li + 1 >= this.lines.length) { if (this.pc.li >= 0) this.cont = null; this.prompt(); return; }
        this.pc = { li: this.pc.li + 1, si: 0 }; return;
      }
      this.cur = { li: this.pc.li, si: this.pc.si };
      this.exec(stmts[this.pc.si++], stmts);
    } catch (e) { if (!this.cur || stmts === undefined) this.cur = { ...this.pc }; this.caught(e); }
  }
  caught(e) {
    const dosErr = e && e.fs, basErr = e instanceof BErr;
    if (!dosErr && !basErr) { console.error(e); }
    const li = this.cur && this.state !== 'ready' && this.state !== 'idle' ? this.cur.li : this.pc.li, code = basErr ? ERRS[e.code][1] : dosErr ? ({ 'PATH NOT FOUND': 6, 'I/O ERROR': 8, 'NO DEVICE CONNECTED': 3, 'WRITE PROTECTED': 4, 'DISK FULL': 9, 'FILE LOCKED': 10, 'FILE TYPE MISMATCH': 13 }[e.message] || 11) : 255;
    this.dosLine = null;
    if (this.onErr !== null && li >= 0) { this.errCode = code; this.errLine = this.lines[li].n; this.errPc = { ...this.cur }; this.state = 'run'; try { this.jump(this.onErr); return; } catch (e2) { /* fall through to report */ } }
    if (this.io.bell) this.io.bell();
    this.fresh(); this.print(basErr ? `\r?${ERRS[e.code][0]} ERROR` : `\r${dosErr ? e.message : 'SYSTEM ERROR'}`); if (li >= 0 && this.lines[li]) this.print(` IN ${this.lines[li].n}`);
    this.out(13); this.cont = null; this.prompt();
  }
  // something on a drive: the program waits until it is done
  // resume: carry on with the program afterwards. prog: a running program asked (so its ONERR can catch a failure).
  wait(run, done, resume, prog = resume) {
    const tok = this.dtok = {}; this.state = 'disk';
    const fin = (r, err) => {
      if (this.dtok !== tok) return;
      this.dtok = null; this.state = resume ? 'run' : 'idle';
      try { if (err) throw err; if (done) done(r); if (this.state === 'idle') this.prompt(); } catch (e) { if (prog && this.cur) this.state = 'run'; else { this.state = 'ready'; this.pc = { li: -1, si: 0 }; } this.caught(e); }
    };
    Promise.resolve().then(run).then(r => fin(r, null), e => fin(null, e || new Error('disk')));
  }
  // ------------------------------------------------ values
  num(x) { if (typeof x !== 'number') fail('TM'); return x; }
  str(x) { if (typeof x !== 'string') fail('TM'); return x; }
  int(x) { x = Math.floor(this.num(x)); if (x < -32767 || x > 32767) fail('IQ'); return x; }
  chk(x) { if (!isFinite(x) || Math.abs(x) > 1.7e38) fail('OV'); return x; }
  store(ty, x) { if (ty === '$') return this.str(x); this.num(x); if (ty === '%') return this.int(x); return x; }
  arr(v) {
    const key = v.name, idx = v.idx.map(e => { const k = Math.floor(this.num(this.ev(e))); if (k < 0) fail('IQ'); return k; });
    let a = this.arrs.get(key); if (!a) { a = this.dim(key, idx.map(() => 10), v.ty); }
    if (a.dims.length !== idx.length) fail('BS');
    let o = 0; for (let k = 0; k < idx.length; k++) { if (idx[k] > a.dims[k]) fail('BS'); o = o * (a.dims[k] + 1) + idx[k]; }
    return [a, o];
  }
  dim(key, dims, ty) { if (this.arrs.has(key)) fail('DD'); let n = 1; for (const d of dims) n *= d + 1; if (n > 20000) fail('OM'); const a = { dims, data: new Array(n).fill(ty === '$' ? '' : 0) }; this.arrs.set(key, a); return a; }
  getVar(v) { if (v.idx) { const [a, o] = this.arr(v); return a.data[o]; } const x = this.vars.get(v.name); return x === undefined ? (v.ty === '$' ? '' : 0) : x; }
  setVar(v, x) { x = this.store(v.ty, x); if (v.idx) { const [a, o] = this.arr(v); a.data[o] = x; } else this.vars.set(v.name, x); }
  rnd() { this.rndSeed = (this.rndSeed * 16807) % 2147483647; return (this.lastRnd = (this.rndSeed - 1) / 2147483646); }
  ev(e) {
    switch (e.t) {
      case 'n': case 's': return e.v;
      case 'v': return this.getVar(e);
      case 'u': return e.op === '-' ? -this.num(this.ev(e.a)) : (this.num(this.ev(e.a)) === 0 ? 1 : 0);
      case 'fn': { const f = this.fns.get(e.name); if (!f) fail('UF'); const x = this.num(this.ev(e.a)), old = this.vars.get(f.par); this.vars.set(f.par, x); try { return this.num(this.ev(f.e)); } finally { if (old === undefined) this.vars.delete(f.par); else this.vars.set(f.par, old); } }
      case 'f': return this.fn(e.name, e.args);
      default: {
        const a = this.ev(e.a), b = this.ev(e.b);
        if (e.op === 'AND') return this.num(a) !== 0 && this.num(b) !== 0 ? 1 : 0;
        if (e.op === 'OR') return this.num(a) !== 0 || this.num(b) !== 0 ? 1 : 0;
        if (typeof a !== typeof b) fail('TM');
        switch (e.op) {
          case '+': if (typeof a === 'string') { if (a.length + b.length > 255) fail('LS'); return a + b; } return this.chk(a + b);
          case '-': return this.chk(this.num(a) - b);
          case '*': return this.chk(this.num(a) * b);
          case '/': if (this.num(b) === 0) fail('DZ'); return this.chk(a / b);
          case '^': this.num(a); if (a < 0 && b !== Math.floor(b)) fail('IQ'); if (a === 0 && b < 0) fail('DZ'); return this.chk(a ** b);
          case 'EQ': return a === b ? 1 : 0; case 'NE': return a !== b ? 1 : 0; case 'LT': return a < b ? 1 : 0; case 'GT': return a > b ? 1 : 0; case 'LE': return a <= b ? 1 : 0; default: return a >= b ? 1 : 0;
        }
      }
    }
  }
  fn(name, args) {
    const A = i => (i < args.length ? this.ev(args[i]) : fail('SN')), N = i => this.num(A(i)), S = i => this.str(A(i));
    switch (name) {
      case 'SGN': return Math.sign(N(0));
      case 'INT': return Math.floor(N(0));
      case 'ABS': return Math.abs(N(0));
      case 'SQR': { const x = N(0); if (x < 0) fail('IQ'); return Math.sqrt(x); }
      case 'LOG': { const x = N(0); if (x <= 0) fail('IQ'); return Math.log(x); }
      case 'EXP': return this.chk(Math.exp(N(0)));
      case 'COS': return Math.cos(N(0)); case 'SIN': return Math.sin(N(0)); case 'TAN': return Math.tan(N(0)); case 'ATN': return Math.atan(N(0));
      case 'RND': { const x = N(0); if (x > 0) return this.rnd(); if (x < 0) { this.rndSeed = (Math.floor(Math.abs(x) * 7919) % 2147483646) + 1; return this.rnd(); } return this.lastRnd; }
      case 'PEEK': return this.peekAt(this.addr(N(0)));
      case 'POS': N(0); return this.scr.ch;
      case 'FRE': A(0); return Math.max(0, 36863 - this.image().length);
      case 'USR': N(0); return 0;
      case 'PDL': N(0); return this.io.paddle ? this.io.paddle(N(0)) : 128;
      case 'SCRN(': { const x = this.int(N(0)), y = this.int(N(1)); if (x < 0 || x > 39 || y < 0 || y > 47) fail('IQ'); return this.scr.scrn(x, y); }
      case 'LEN': return S(0).length;
      case 'STR$': return fmt(N(0));
      case 'VAL': { const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?/i.exec(S(0).replace(/ /g, '')); return m ? parseFloat(m[0]) : 0; }
      case 'ASC': { const s = S(0); if (!s.length) fail('IQ'); return s.charCodeAt(0); }
      case 'CHR$': { const c = this.int(N(0)); if (c < 0 || c > 255) fail('IQ'); return String.fromCharCode(c); }
      case 'LEFT$': { const n = this.int(N(1)); if (n < 1 || n > 255) fail('IQ'); return S(0).slice(0, n); }
      case 'RIGHT$': { const s = S(0), n = this.int(N(1)); if (n < 1 || n > 255) fail('IQ'); return n >= s.length ? s : s.slice(s.length - n); }
      case 'MID$': { const s = S(0), p = this.int(N(1)); if (p < 1 || p > 255) fail('IQ'); return args.length > 2 ? s.substr(p - 1, this.int(N(2))) : s.slice(p - 1); }
      default: fail('SN');
    }
  }
  addr(x) { x = Math.floor(x); if (x < -65535 || x > 65535) fail('IQ'); return (x + 65536) & 0xffff; }
  peekAt(a) {
    switch (a) {
      case 0xC000: return this.latch;
      case 0xC010: { const v = this.latch; this.latch &= 0x7f; return v; }
      case 0xC030: if (this.io.click) this.io.click(); return 0;
      case 36: return this.scr.ch; case 37: return this.scr.cv; case 222: return this.errCode; case 218: return this.errLine & 255; case 219: return this.errLine >> 8;
      default: return a >= 0xC000 && a < 0xC100 ? 0 : this.mem[a];
    }
  }
  pokeAt(a, v) {
    const s = this.scr;
    switch (a) {
      case 0xC010: this.latch &= 0x7f; return;
      case 0xC050: if (s.mode === 'text') s.mode = 'gr'; return;
      case 0xC051: s.mode = 'text'; return;
      case 0xC052: s.mixed = false; return; case 0xC053: s.mixed = true; return;
      case 0xC056: if (s.mode !== 'text') s.mode = 'gr'; return; case 0xC057: if (s.mode !== 'text') s.mode = 'hgr'; return;
      case 36: s.ch = Math.min(39, v); return; case 37: s.cv = Math.min(23, v); return;
      case 216: if (!v) this.onErr = null; return;
      default: if (a < 0xC000) this.mem[a] = v;
    }
  }
  // ------------------------------------------------ statements
  exec(st, stmts) {
    const s = this.scr, I = e => this.int(this.ev(e));
    switch (st.s) {
      case 'DATA': case 'NOP': case 'TRACE': case 'NOTRACE': case 'SPEED=': case 'ROT=': case 'SCALE=': case 'IN#': case 'HIMEM:': case 'LOMEM:': if (st.e) this.ev(st.e); return;
      case 'LET': this.setVar(st.v, this.ev(st.e)); return;
      case 'PRINT': {
        let nl = true;
        for (const it of st.items) {
          if (it.sep === ';') { nl = false; continue; }
          if (it.sep === ',') { nl = false; if (this.dosLine !== null) this.out(44); else if (s.ch < 16) s.ch = 16; else if (s.ch < 32) s.ch = 32; else this.out(13); continue; }
          nl = true;
          if (it.tab) { const n = I(it.tab); if (n < 1 || n > 255) fail('IQ'); if (n - 1 > s.ch) { s.cv = Math.min(23, s.cv + Math.floor((n - 1) / 40)); s.ch = (n - 1) % 40; } }
          else if (it.spc) { const n = I(it.spc); if (n < 0 || n > 255) fail('IQ'); this.print(' '.repeat(n)); }
          else { const v = this.ev(it.e); this.print(typeof v === 'number' ? fmt(v) : v); if (this.state !== 'run') return; }
        }
        if (nl) this.out(13);
        return;
      }
      case 'INPUT': if (this.pc.li < 0) fail('ID'); this.inp = { st, vals: [] }; this.print(st.prompt !== null ? st.prompt : '?'); this.state = 'input'; this.edit = ''; return;
      case 'GET': this.getSt = st; if (this.latch & 0x80) { const c = this.latch & 0x7f; this.latch = 0; const ch = String.fromCharCode(c); this.setVar(st.v, st.v.ty === '$' ? ch : (parseFloat(ch) || 0)); } else this.state = 'get'; return;
      case 'READ': for (const v of st.vars) { const it = this.nextData(); if (v.ty === '$') this.setVar(v, it); else { const t = it.replace(/ /g, ''); if (t !== '' && !/^[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?$/i.test(t)) fail('SN'); this.setVar(v, t === '' ? 0 : parseFloat(t)); } } return;
      case 'RESTORE': this.dataAt = 0; return;
      case 'DIM': for (const v of st.arr) this.dim(v.name, v.idx.map(e => { const k = Math.floor(this.num(this.ev(e))); if (k < 0) fail('IQ'); return k; }), v.ty); return;
      case 'GOTO': this.jump(st.n); return;
      case 'GOSUB': if (this.gosub.length > 24 * 8) fail('OM'); this.gosub.push({ ...this.pc, fors: this.fors.length }); this.jump(st.n); return;
      case 'RETURN': case 'POP': { const r = this.gosub.pop(); if (!r) fail('RG'); if (st.s === 'RETURN') { this.fors.length = Math.min(this.fors.length, r.fors); this.pc = { li: r.li, si: r.si }; } return; }
      case 'ON': { const k = Math.floor(this.num(this.ev(st.e))); if (k < 0 || k > 255) fail('IQ'); if (k < 1 || k > st.list.length) return; if (st.sub) this.gosub.push({ ...this.pc, fors: this.fors.length }); this.jump(st.list[k - 1]); return; }
      case 'ONERR': this.onErr = st.n; return;
      case 'RESUME': if (!this.errPc) fail('SN'); this.pc = { ...this.errPc }; return;
      case 'IF': { const c = this.ev(st.e); if (typeof c === 'string' ? c.length === 0 : c === 0) this.pc.si = stmts.length; return; }
      case 'FOR': {
        const a = this.num(this.ev(st.a)), lim = this.num(this.ev(st.b)), step = st.c ? this.num(this.ev(st.c)) : 1, k = this.fors.findIndex(f => f.name === st.v.name);
        if (k >= 0) this.fors.length = k;
        this.setVar(st.v, a); this.fors.push({ v: st.v, name: st.v.name, lim, step, li: this.pc.li, si: this.pc.si, stmts: this.pc.li < 0 ? this.direct : null }); return;
      }
      case 'NEXT': {
        const names = st.vs.length ? st.vs : [null];
        for (const nm of names) {
          let k = this.fors.length - 1; if (nm !== null) while (k >= 0 && this.fors[k].name !== nm) k--;
          if (k < 0) fail('NF');
          this.fors.length = k + 1; const f = this.fors[k], x = this.getVar(f.v) + f.step; this.setVar(f.v, x);
          if (f.step >= 0 ? x <= f.lim : x >= f.lim) { this.pc = { li: f.li, si: f.si }; return; }
          this.fors.pop();
        }
        return;
      }
      case 'END': if (this.pc.li >= 0) this.cont = { ...this.pc }; this.prompt(); return;
      case 'STOP': { const li = this.pc.li; if (li >= 0) this.cont = { ...this.pc }; this.fresh(); this.print(li >= 0 ? `\rBREAK IN ${this.lines[li].n}\r` : '\r'); this.prompt(); return; }
      case 'CONT': if (!this.cont) fail('CN'); this.pc = { ...this.cont }; return;
      case 'NEW': this.lines = []; this.clearVars(); this.prompt(); return;
      case 'CLEAR': this.clearVars(); return;
      case 'RUN': this.runFrom(st.n); return;
      case 'LIST': { const i = this.lines.findIndex(l => l.n >= (st.a ?? 0)); this.listAt = { i: i < 0 ? this.lines.length : i, to: st.b ?? 63999 }; this.fresh(); this.out(13); this.state = 'list'; return; }
      case 'DEL': this.lines = this.lines.filter(l => l.n < st.a || l.n > st.b); this.prompt(); return;
      case 'HOME': s.home(); return;
      case 'TEXT': s.mode = 'text'; s.cv = 23; s.ch = 0; return;
      case 'GR': s.setMode('gr', true); this.color = 0; return;
      case 'HGR': s.setMode('hgr', true); return;
      case 'HGR2': s.setMode('hgr', false); return;
      case 'NORMAL': s.style = 0; return; case 'INVERSE': s.style = 1; return; case 'FLASH': s.style = 2; return;
      case 'HTAB': { const n = I(st.e); if (n < 1 || n > 255) fail('IQ'); s.cv = Math.min(23, s.cv + Math.floor((n - 1) / 40)); s.ch = (n - 1) % 40; return; }
      case 'VTAB': { const n = I(st.e); if (n < 1 || n > 24) fail('IQ'); s.cv = n - 1; return; }
      case 'COLOR=': { const n = I(st.e); if (n < 0 || n > 255) fail('IQ'); this.color = n & 15; return; }
      case 'HCOLOR=': { const n = I(st.e); if (n < 0 || n > 7) fail('IQ'); this.hcolor = n; return; }
      case 'PLOT': { const x = I(st.x), y = I(st.y); if (x < 0 || x > 39 || y < 0 || y > 47) fail('IQ'); s.plot(x, y, this.color); return; }
      case 'HLIN': case 'VLIN': {
        const a = I(st.a), b = I(st.b), at = I(st.at), h = st.s === 'HLIN', mx = h ? 39 : 47, mo = h ? 47 : 39;
        if (a < 0 || b < 0 || a > mx || b > mx || at < 0 || at > mo) fail('IQ');
        for (let k = Math.min(a, b); k <= Math.max(a, b); k++) if (h) s.plot(k, at, this.color); else s.plot(at, k, this.color);
        return;
      }
      case 'HPLOT': {
        let from = st.cont ? this.last : null;
        for (const [ex, ey] of st.pts) { const x = Math.floor(this.num(this.ev(ex))), y = Math.floor(this.num(this.ev(ey))); if (x < 0 || x > 279 || y < 0 || y > 191) fail('IQ'); if (from) s.hline(from[0], from[1], x, y, this.hcolor); else s.hplot(x, y, this.hcolor); from = this.last = [x, y]; }
        return;
      }
      case 'POKE': { const a = this.addr(this.num(this.ev(st.a))), v = I(st.b); if (v < 0 || v > 255) fail('IQ'); this.pokeAt(a, v); return; }
      case 'CALL': { const a = this.addr(this.num(this.ev(st.e))); if (a === 64600) s.home(); else if (a === 64668) s.clearEol(); else if (a === 64578) s.clearEos(); else if (a === 63542) s.lo.fill(0, 0, 1600); else if (a === 63538) s.lo.fill(0); else if (a === 62450) s.hi.fill(0); return; }
      case 'PR#': { const n = I(st.e); if (n === 5 || n === 6) { if (!this.io.hasDisk(n)) throw new FsError('NO DEVICE CONNECTED'); this.slot = n; this.wait(() => this.io.vol(n).load('STARTUP'), f => { if (f.type !== 0xFC) throw new FsError('FILE TYPE MISMATCH'); this.fromImage(f.bytes); this.runFrom(null); }, false); } return; }
      case 'DEF': this.fns.set(st.name, { par: st.par, e: st.e }); return;
      default: fail('SN');
    }
  }
  nextData() {
    if (!this.dataItems) {
      this.dataItems = [];
      for (let li = 0; li < this.lines.length; li++) for (const st of this.stmtsOf(li)) if (st.s === 'DATA') {
        let cur = '', q = false, had = false; const push = () => { this.dataItems.push(had ? cur : cur.trim()); cur = ''; had = false; };
        for (const ch of st.text) { if (ch === '"') { q = !q; had = true; continue; } if (ch === ',' && !q) { push(); continue; } if (!had && !q && ch === ' ' && cur === '') continue; cur += ch; }
        push();
      }
    }
    if (this.dataAt >= this.dataItems.length) fail('OD');
    return this.dataItems[this.dataAt++];
  }
  inputLine(text) {
    const { st, vals } = this.inp; let cur = '', q = false;
    for (const ch of text) { if (ch === '"') { q = !q; continue; } if (ch === ',' && !q) { vals.push(cur); cur = ''; continue; } cur += ch; } vals.push(cur);
    this.cur = { li: this.pc.li, si: this.pc.si - 1 };
    try {
      for (let k = 0; k < Math.min(vals.length, st.vars.length); k++) if (st.vars[k].ty !== '$' && vals[k].trim() !== '' && !/^[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?$/i.test(vals[k].replace(/ /g, ''))) { this.print('?REENTER\r'); this.inp.vals = []; this.print(st.prompt !== null ? st.prompt : '?'); return; }
      if (vals.length < st.vars.length) { this.print('??'); return; }
      st.vars.forEach((v, k) => this.setVar(v, v.ty === '$' ? vals[k] : (parseFloat(vals[k].replace(/ /g, '')) || 0)));
      if (vals.length > st.vars.length) this.print('?EXTRA IGNORED\r');
      this.state = 'run';
    } catch (e) { this.caught(e); }
  }
  // ------------------------------------------------ disk commands
  dos(text, fromProgram) {
    const m = DOSCMD.exec(text); if (!m) throw new FsError('SYNTAX ERROR');
    const cmd = m[1].toUpperCase().replace('CATALOG', 'CAT'), parts = m[2].split(',').map(x => x.trim().toUpperCase()), path = parts[0], rest = parts.slice(1), names = [];
    for (const p of rest) { if (/^S[1-7]$/.test(p)) { const n = +p[1]; if (n !== 5 && n !== 6) throw new FsError('NO DEVICE CONNECTED'); this.slot = n; } else if (!/^D[12]$/.test(p) && p) names.push(p); }
    const vol = () => this.io.vol(this.slot), need = () => { if (!path) throw new FsError('SYNTAX ERROR'); return path; };
    // a name with a volume in front (/GAMES/HANGMAN) picks the drive that holds that volume
    const resolve = async p => { const mm = /^\/([A-Z][A-Z0-9.]*)(\/(.*))?$/.exec(p); if (!mm) return p; for (const sl of [this.slot, this.slot === 6 ? 5 : 6]) { if (!this.io.hasDisk(sl)) continue; try { if ((await this.io.vol(sl).catalog()).name === mm[1]) { this.slot = sl; return mm[3] || ''; } } catch (e) { /* try the other drive */ } } throw new FsError('PATH NOT FOUND'); };
    const resume = fromProgram;
    switch (cmd) {
      case 'CAT': return this.wait(async () => { if (path) await resolve(path); return vol().catalog(); }, c => this.showCatalog(c), resume);
      case 'PREFIX': return this.wait(async () => { if (path) await resolve(path.replace(/\/$/, '')); return vol().catalog(); }, c => { if (!path) this.print(`/${c.name}/\r`); }, resume);
      case 'LOAD': case 'RUN': case '-': need(); return this.wait(async () => vol().load(await resolve(path)), f => { if (f.type !== 0xFC) throw new FsError('FILE TYPE MISMATCH'); this.fromImage(f.bytes); if (cmd !== 'LOAD') this.runFrom(null); }, false, fromProgram);
      case 'SAVE': { need(); const img = this.image(); return this.wait(async () => vol().save(await resolve(path), img, 0xFC, START), null, resume); }
      case 'DELETE': need(); return this.wait(async () => vol().del(await resolve(path)), null, resume);
      case 'RENAME': need(); if (!names.length) throw new FsError('SYNTAX ERROR'); return this.wait(async () => vol().rename(await resolve(path), names[0]), null, resume);
      case 'LOCK': case 'UNLOCK': need(); return this.wait(async () => vol().lock(await resolve(path), cmd === 'LOCK'), null, resume);
      case 'FORMAT': {
        const name = (path || 'BLANK').replace(/^\//, ''); this.fresh(); this.print('FORMATTING\r');
        return this.wait(() => vol().format(name, (t, side, ok) => { if (side === 0 || !ok) this.out(ok ? 46 : 88); }), r => { this.fresh(); this.print(`/${r.name}: ${r.free} BLOCKS FREE${r.bad ? `, ${r.bad} BAD` : ''}\r`); }, resume);
      }
      default: throw new FsError('SYNTAX ERROR');
    }
  }
  showCatalog(c) {
    this.fresh(); this.print(`\r/${c.name}\r\r NAME           TYPE  BLOCKS  MODIFIED\r\r`);
    for (const f of c.files) this.print(`${f.locked ? '*' : ' '}${f.name.padEnd(15)} ${f.typeName.padEnd(3)} ${String(f.blocks).padStart(7)}  ${f.date}\r`);
    this.print(`\rBLOCKS FREE:${String(c.free).padStart(5)}     BLOCKS USED:${String(c.total - c.free).padStart(5)}\r`);
  }
}
