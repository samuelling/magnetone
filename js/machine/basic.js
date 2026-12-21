// A BASIC written fresh for the tape computer: it speaks the 1978 16K ROM dialect — the same keywords, tokens, error codes,
// screen and tape format — so programs typed in, CSAVEd and CLOADed are byte-for-byte what that machine kept in memory.
// None of the original ROM's code is used.
import { PROG_START, basicFile, PulseReader } from './cassette.js';

export const TOKENS = [
  'END', 'FOR', 'RESET', 'SET', 'CLS', 'CMD', 'RANDOM', 'NEXT', 'DATA', 'INPUT', 'DIM', 'READ', 'LET', 'GOTO', 'RUN', 'IF',
  'RESTORE', 'GOSUB', 'RETURN', 'REM', 'STOP', 'ELSE', 'TRON', 'TROFF', 'DEFSTR', 'DEFINT', 'DEFSNG', 'DEFDBL', 'LINE', 'EDIT', 'ERROR', 'RESUME',
  'OUT', 'ON', 'OPEN', 'FIELD', 'GET', 'PUT', 'CLOSE', 'LOAD', 'MERGE', 'NAME', 'KILL', 'LSET', 'RSET', 'SAVE', 'SYSTEM', 'LPRINT',
  'DEF', 'POKE', 'PRINT', 'CONT', 'LIST', 'LLIST', 'DELETE', 'AUTO', 'CLEAR', 'CLOAD', 'CSAVE', 'NEW', 'TAB(', 'TO', 'FN', 'USING',
  'VARPTR', 'USR', 'ERL', 'ERR', 'STRING$', 'INSTR', 'POINT', 'TIME$', 'MEM', 'INKEY$', 'THEN', 'NOT', 'STEP', '+', '-', '*',
  '/', '[', 'AND', 'OR', '>', '=', '<', 'SGN', 'INT', 'ABS', 'FRE', 'INP', 'POS', 'SQR', 'RND', 'LOG',
  'EXP', 'COS', 'SIN', 'TAN', 'ATN', 'PEEK', 'CVI', 'CVS', 'CVD', 'EOF', 'LOC', 'LOF', 'MKI$', 'MKS$', 'MKD$', 'CINT',
  'CSNG', 'CDBL', 'FIX', 'LEN', 'STR$', 'VAL', 'ASC', 'CHR$', 'LEFT$', 'RIGHT$', 'MID$',
];
const K = {}; TOKENS.forEach((t, i) => { K[t] = 0x80 + i; });
const REMQ = 0xFB;
// keywords that need the disk system: the 16K ROM answers ?L3 ERROR
const DISK = new Set(['OPEN', 'FIELD', 'GET', 'PUT', 'CLOSE', 'MERGE', 'NAME', 'LSET', 'RSET', 'LINE', 'DEF', 'FN',
  'INSTR', 'TIME$', 'CVI', 'CVS', 'CVD', 'EOF', 'LOC', 'LOF', 'MKI$', 'MKS$', 'MKD$'].map(k => K[k]));
export const ERR = { 1: 'NF', 2: 'SN', 3: 'RG', 4: 'OD', 5: 'FC', 6: 'OV', 7: 'OM', 8: 'UL', 9: 'BS', 10: 'DD', 11: '/0', 12: 'ID', 13: 'TM', 14: 'OS', 15: 'LS', 16: 'ST', 17: 'CN', 18: 'NR', 19: 'RW', 20: 'UE', 21: 'MO', 22: 'FD', 23: 'L3' };
const ERRN = Object.fromEntries(Object.entries(ERR).map(([n, c]) => [c, +n]));
class BasicError extends Error { constructor(code) { super(code); this.code = code; } }
const fail = c => { throw new BasicError(c); };

// ------------------------------------------------------------------ crunch (text → tokens) and list (tokens → text)
export function crunch(text) {
  const out = []; let i = 0;
  while (i < text.length) {
    let ch = text.charCodeAt(i);
    if (ch >= 0x61 && ch <= 0x7a) ch -= 0x20;
    if (ch === 0x27) { out.push(0x3A, K.REM, REMQ); i++; break; }
    if (ch === 0x22) { out.push(ch); i++; while (i < text.length) { const c = text.charCodeAt(i++); out.push(c); if (c === 0x22) break; } continue; }
    if (ch === 0x3F) { out.push(K.PRINT); i++; continue; }      // ? is PRINT
    if (ch === 0x5E) { out.push(K['[']); i++; continue; }       // ^ typed on a modern keyboard is the up-arrow key
    let tok = -1;
    for (let k = 0; k < TOKENS.length; k++) { const t = TOKENS[k]; if (text.substr(i, t.length).toUpperCase() === t) { tok = 0x80 + k; break; } }
    if (tok < 0) { out.push(ch); i++; continue; }
    if (tok === K.ELSE && out[out.length - 1] !== 0x3A) out.push(0x3A);
    out.push(tok); i += TOKENS[tok - 0x80].length;
    if (tok === K.REM) break;
    if (tok === K.DATA) { let q = false; while (i < text.length) { const c = text.charCodeAt(i); if (c === 0x22) q = !q; else if (c === 0x3A && !q) break; out.push(c); i++; } }
  }
  while (i < text.length) out.push(text.charCodeAt(i++));
  return Uint8Array.from(out);
}
export function list(b) {
  let s = '', q = false;
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (c === 0x22) q = !q;
    if (!q && c === 0x3A && b[i + 1] === K.REM && b[i + 2] === REMQ) { s += "'"; i += 2; continue; }
    if (!q && c === 0x3A && b[i + 1] === K.ELSE) continue;
    if (!q && c >= 0x80 && c < 0x80 + TOKENS.length) { s += TOKENS[c - 0x80]; if (c === K.REM) { q = true; } continue; }
    s += String.fromCharCode(c);
  }
  return s;
}

// ------------------------------------------------------------------ numbers as the 1978 BASIC prints them
const f32 = Math.fround;
export function fmtNum(v, dbl = false) {
  if (!isFinite(v)) return ' 1.70141E+38';
  const sign = v < 0 ? '-' : ' ', a = Math.abs(v), digits = dbl ? 16 : 6;
  if (a === 0) return ' 0';
  let s;
  if (a >= (dbl ? 1e-2 : f32(0.01)) && a < 10 ** digits) {
    s = (+a.toPrecision(digits)).toString();
    if (s.includes('e')) s = a.toFixed(digits);
    if (s.startsWith('0.')) s = s.slice(1);
    if (+s >= 10 ** digits) s = null;
  }
  if (!s) {
    let [m, e] = a.toExponential(digits - 1).split('e');
    m = m.replace(/\.?0+$/, ''); const en = +e;
    s = m + (dbl ? 'D' : 'E') + (en < 0 ? '-' : '+') + String(Math.abs(en)).padStart(2, '0');
  }
  return sign + s;
}
function parseNum(s) { const v = parseFloat(s.replace(/D/i, 'E')); return isNaN(v) ? 0 : v; }

// ------------------------------------------------------------------ lexer over a crunched line
function lex(b) {
  const t = []; let i = 0;
  const isD = c => c >= 0x30 && c <= 0x39, isA = c => c >= 0x41 && c <= 0x5A;
  while (i < b.length) {
    const c = b[i];
    if (c === 0x20) { i++; continue; }
    if (c === 0x22) { let j = i + 1; while (j < b.length && b[j] !== 0x22) j++; t.push({ k: 'str', v: String.fromCharCode(...b.subarray(i + 1, j)) }); i = j + 1; continue; }
    if (c >= 0x80) {
      if (c === K.REM) { t.push({ k: 'kw', v: c, rest: String.fromCharCode(...b.subarray(i + 1)) }); break; }
      if (c === K.DATA) { let j = i + 1, q = false; while (j < b.length && (q || b[j] !== 0x3A)) { if (b[j] === 0x22) q = !q; j++; } t.push({ k: 'kw', v: c, rest: String.fromCharCode(...b.subarray(i + 1, j)) }); i = j; continue; }
      t.push({ k: 'kw', v: c }); i++; continue;
    }
    if (isD(c) || (c === 0x2E && isD(b[i + 1]))) {
      let j = i; while (j < b.length && (isD(b[j]) || b[j] === 0x2E || b[j] === 0x20)) j++;
      if ((b[j] === 0x45 || b[j] === 0x44) && (isD(b[j + 1]) || ((b[j + 1] === K['+'] || b[j + 1] === K['-'] || b[j + 1] === 0x2B || b[j + 1] === 0x2D) && isD(b[j + 2])))) {
        j += 2; while (j < b.length && isD(b[j])) j++;
      }
      let s = ''; for (let k = i; k < j; k++) { const x = b[k]; if (x === 0x20) continue; s += x === K['+'] ? '+' : x === K['-'] ? '-' : String.fromCharCode(x); }
      let dbl = /D/.test(s);
      if (b[j] === 0x25 || b[j] === 0x21 || b[j] === 0x23) { dbl = b[j] === 0x23; j++; }
      const digitsOnly = /^\d+$/.test(s);
      t.push({ k: 'num', v: parseNum(s), dbl, raw: s, line: digitsOnly });
      i = j; continue;
    }
    if (isA(c)) {
      let j = i; while (j < b.length && (isA(b[j]) || isD(b[j]))) j++;
      let name = String.fromCharCode(...b.subarray(i, j)).slice(0, 2), ty = '';
      if (b[j] === 0x24 || b[j] === 0x25 || b[j] === 0x21 || b[j] === 0x23) { ty = String.fromCharCode(b[j]); j++; }
      t.push({ k: 'id', name, ty }); i = j; continue;
    }
    t.push({ k: 'ch', v: String.fromCharCode(c) }); i++;
  }
  return t;
}

// ------------------------------------------------------------------ parser: a line → a flat list of statements
class P {
  constructor(toks) { this.t = toks; this.i = 0; }
  peek() { return this.t[this.i]; }
  next() { return this.t[this.i++]; }
  isKw(v) { const x = this.peek(); return x && x.k === 'kw' && x.v === v; }
  isCh(c) { const x = this.peek(); return x && x.k === 'ch' && x.v === c; }
  eatKw(v) { if (this.isKw(v)) { this.i++; return true; } return false; }
  eatCh(c) { if (this.isCh(c)) { this.i++; return true; } return false; }
  wantKw(v) { if (!this.eatKw(v)) fail('SN'); }
  wantCh(c) { if (!this.eatCh(c)) fail('SN'); }
  atEnd() { const x = this.peek(); return !x || (x.k === 'ch' && x.v === ':') || (x.k === 'kw' && x.v === K.ELSE); }
  // expressions, lowest to highest precedence
  expr() { return this.orE(); }
  orE() { let a = this.andE(); while (this.eatKw(K.OR)) a = { op: 'OR', a, b: this.andE() }; return a; }
  andE() { let a = this.notE(); while (this.eatKw(K.AND)) a = { op: 'AND', a, b: this.notE() }; return a; }
  notE() { if (this.eatKw(K.NOT)) return { op: 'NOT', a: this.notE() }; return this.rel(); }
  rel() {
    let a = this.add();
    for (;;) {
      let op = '';
      while (true) { if (this.eatKw(K['<'])) op += '<'; else if (this.eatKw(K['>'])) op += '>'; else if (this.eatKw(K['='])) op += '='; else break; }
      if (!op) return a;
      const n = { '<': '<', '>': '>', '=': '=', '<>': '<>', '><': '<>', '<=': '<=', '=<': '<=', '>=': '>=', '=>': '>=' }[op]; if (!n) fail('SN');
      a = { op: n, a, b: this.add() };
    }
  }
  add() { let a = this.mul(); for (;;) { if (this.eatKw(K['+'])) a = { op: '+', a, b: this.mul() }; else if (this.eatKw(K['-'])) a = { op: '-', a, b: this.mul() }; else return a; } }
  mul() { let a = this.neg(); for (;;) { if (this.eatKw(K['*'])) a = { op: '*', a, b: this.neg() }; else if (this.eatKw(K['/'])) a = { op: '/', a, b: this.neg() }; else return a; } }
  neg() { if (this.eatKw(K['-'])) return { op: 'neg', a: this.neg() }; if (this.eatKw(K['+'])) return this.neg(); return this.pow(); }
  pow() { let a = this.atom(); while (this.eatKw(K['['])) a = { op: '^', a, b: this.powR() }; return a; }
  powR() { if (this.eatKw(K['-'])) return { op: 'neg', a: this.powR() }; return this.atom(); }
  atom() {
    const x = this.next(); if (!x) fail('SN');
    if (x.k === 'num') return { op: 'num', v: x.dbl ? x.v : f32(x.v) };
    if (x.k === 'str') return { op: 'str', v: x.v };
    if (x.k === 'ch' && x.v === '(') { const e = this.expr(); this.wantCh(')'); return e; }
    if (x.k === 'id') { const v = { op: 'var', name: x.name, ty: x.ty }; if (this.eatCh('(')) { v.idx = this.args(); } return v; }
    if (x.k === 'kw') {
      if (DISK.has(x.v)) fail('L3');
      const name = TOKENS[x.v - 0x80];
      if (name === 'INKEY$' || name === 'MEM' || name === 'ERL' || name === 'ERR') return { op: 'fn', name, args: [] };
      if (name === 'POINT') { this.wantCh('('); const a = this.expr(); this.wantCh(','); const b = this.expr(); this.wantCh(')'); return { op: 'fn', name, args: [a, b] }; }
      if (name === 'USR' || name === 'VARPTR') { this.wantCh('('); const a = this.expr(); this.wantCh(')'); return { op: 'fn', name, args: [a] }; }
      if (/^(SGN|INT|ABS|FRE|INP|POS|SQR|RND|LOG|EXP|COS|SIN|TAN|ATN|PEEK|CINT|CSNG|CDBL|FIX|LEN|STR\$|VAL|ASC|CHR\$|LEFT\$|RIGHT\$|MID\$|STRING\$)$/.test(name)) {
        this.wantCh('('); const args = this.args(); return { op: 'fn', name, args };
      }
    }
    fail('SN');
  }
  args() { const a = [this.expr()]; while (this.eatCh(',')) a.push(this.expr()); this.wantCh(')'); return a; }
  lvalue() { const x = this.next(); if (!x || x.k !== 'id') fail('SN'); const v = { op: 'var', name: x.name, ty: x.ty }; if (this.eatCh('(')) v.idx = this.args(); return v; }
  lineNum() { const x = this.next(); if (!x || x.k !== 'num' || !x.line) fail('SN'); return x.v; }

  // statements; IF and ELSE become jumps within the flat list
  statements(out) {
    for (;;) {
      if (!this.peek()) return;
      if (this.eatCh(':')) continue;
      if (this.isKw(K.ELSE)) return;
      this.statement(out);
      if (this.peek() && !this.isCh(':') && !this.isKw(K.ELSE)) fail('SN');
    }
  }
  statement(out) {
    const x = this.peek();
    if (x.k === 'id') { out.push({ s: 'LET', v: this.lvalue(), e: (this.wantKw(K['=']), this.expr()) }); return; }
    if (x.k !== 'kw') fail('SN');
    this.i++;
    const kw = TOKENS[x.v - 0x80];
    if (DISK.has(x.v)) fail('L3');
    switch (kw) {
      case 'REM': out.push({ s: 'REM' }); return;
      case 'DATA': out.push({ s: 'DATA' }); return;
      case 'LET': out.push({ s: 'LET', v: this.lvalue(), e: (this.wantKw(K['=']), this.expr()) }); return;
      case 'PRINT': case 'LPRINT': {
        const st = { s: 'PRINT', items: [], lp: kw === 'LPRINT' };
        if (this.eatCh('@')) { st.at = this.expr(); this.eatCh(','); }
        if (this.eatKw(K.USING)) { st.using = this.expr(); this.eatCh(';'); }
        while (!this.atEnd()) {
          if (this.eatCh(';')) { st.items.push({ sep: ';' }); continue; }
          if (this.eatCh(',')) { st.items.push({ sep: ',' }); continue; }
          if (this.eatKw(K['TAB('])) { const e = this.expr(); this.wantCh(')'); st.items.push({ tab: e }); continue; }
          st.items.push({ e: this.expr() });
        }
        out.push(st); return;
      }
      case 'INPUT': {
        const st = { s: 'INPUT', prompt: null, vars: [] };
        if (this.peek() && this.peek().k === 'str') { st.prompt = this.next().v; if (!this.eatCh(';')) this.wantCh(','); }
        st.vars.push(this.lvalue()); while (this.eatCh(',')) st.vars.push(this.lvalue());
        out.push(st); return;
      }
      case 'READ': { const st = { s: 'READ', vars: [this.lvalue()] }; while (this.eatCh(',')) st.vars.push(this.lvalue()); out.push(st); return; }
      case 'RESTORE': out.push({ s: 'RESTORE' }); return;
      case 'DIM': { const st = { s: 'DIM', arr: [] }; do { const v = this.lvalue(); if (!v.idx) fail('SN'); st.arr.push(v); } while (this.eatCh(',')); out.push(st); return; }
      case 'GOTO': out.push({ s: 'GOTO', n: this.lineNum() }); return;
      case 'GOSUB': out.push({ s: 'GOSUB', n: this.lineNum() }); return;
      case 'RETURN': out.push({ s: 'RETURN' }); return;
      case 'ON': {
        if (this.eatKw(K.ERROR)) { this.wantKw(K.GOTO); out.push({ s: 'ONERR', n: this.lineNum() }); return; }
        const e = this.expr(); const g = this.eatKw(K.GOSUB) ? 'GOSUB' : (this.wantKw(K.GOTO), 'GOTO');
        const ns = [this.lineNum()]; while (this.eatCh(',')) ns.push(this.lineNum());
        out.push({ s: 'ON', e, g, ns }); return;
      }
      case 'IF': {
        const st = { s: 'IF', e: this.expr() }; out.push(st);
        if (this.eatKw(K.GOTO)) { out.push({ s: 'GOTO', n: this.lineNum() }); }
        else {
          this.wantKw(K.THEN);
          if (this.peek() && this.peek().k === 'num') out.push({ s: 'GOTO', n: this.lineNum() });
          else this.statements(out);
        }
        if (this.isCh(':') && this.t[this.i + 1] && this.t[this.i + 1].k === 'kw' && this.t[this.i + 1].v === K.ELSE) this.i++;
        if (this.eatKw(K.ELSE)) {
          const el = { s: 'ELSE' }; out.push(el); st.elseAt = out.length; st.hasElse = true;
          if (this.peek() && this.peek().k === 'num') out.push({ s: 'GOTO', n: this.lineNum() }); else this.statements(out);
          el.to = out.length;
        } else st.elseAt = out.length;
        st.end = out.length; return;
      }
      case 'ELSE': fail('SN'); return;
      case 'FOR': {
        const v = this.lvalue(); if (v.idx) fail('SN'); this.wantKw(K['=']);
        const a = this.expr(); this.wantKw(K.TO); const b = this.expr(); const st = this.eatKw(K.STEP) ? this.expr() : null;
        out.push({ s: 'FOR', v, a, b, step: st }); return;
      }
      case 'NEXT': { const vs = []; if (!this.atEnd()) { vs.push(this.lvalue()); while (this.eatCh(',')) vs.push(this.lvalue()); } out.push({ s: 'NEXT', vs }); return; }
      case 'END': out.push({ s: 'END' }); return;
      case 'STOP': out.push({ s: 'STOP' }); return;
      case 'CLS': out.push({ s: 'CLS' }); return;
      case 'SET': case 'RESET': { this.wantCh('('); const a = this.expr(); this.wantCh(','); const b = this.expr(); this.wantCh(')'); out.push({ s: kw, a, b }); return; }
      case 'POKE': { const a = this.expr(); this.wantCh(','); out.push({ s: 'POKE', a, b: this.expr() }); return; }
      case 'OUT': { const a = this.expr(); this.wantCh(','); out.push({ s: 'OUT', a, b: this.expr() }); return; }
      case 'RANDOM': out.push({ s: 'RANDOM' }); return;
      case 'CLEAR': out.push({ s: 'CLEAR', e: this.atEnd() ? null : this.expr() }); return;
      case 'DEFSTR': case 'DEFINT': case 'DEFSNG': case 'DEFDBL': {
        const ty = { DEFSTR: '$', DEFINT: '%', DEFSNG: '!', DEFDBL: '#' }[kw], ranges = [];
        do { const a = this.next(); if (!a || a.k !== 'id') fail('SN'); let b = a; if (this.eatKw(K['-'])) { b = this.next(); if (!b || b.k !== 'id') fail('SN'); } ranges.push([a.name[0], b.name[0]]); } while (this.eatCh(','));
        out.push({ s: 'DEFT', ty, ranges }); return;
      }
      case 'ERROR': out.push({ s: 'ERROR', e: this.expr() }); return;
      case 'RESUME': {
        if (this.eatKw(K.NEXT)) out.push({ s: 'RESUME', next: true });
        else out.push({ s: 'RESUME', n: this.atEnd() ? 0 : this.lineNum() });
        return;
      }
      case 'TRON': case 'TROFF': out.push({ s: kw }); return;
      case 'RUN': if (this.peek() && this.peek().k === 'str') { out.push({ s: 'LOAD', e: { op: 'str', v: this.next().v }, run: true }); return; }
        out.push({ s: 'RUN', n: this.atEnd() ? null : this.lineNum() }); return;
      case 'SAVE': case 'LOAD': {
        const e = this.expr(), want = kw === 'SAVE' ? 'A' : 'R'; let flag = false;
        if (this.eatCh(',')) { const a = this.next(); if (!a || a.k !== 'id' || a.name !== want) fail('SN'); flag = true; }
        out.push(kw === 'SAVE' ? { s: 'SAVE', e, ascii: flag } : { s: 'LOAD', e, run: flag }); return;
      }
      case 'KILL': out.push({ s: 'KILL', e: this.expr() }); return;
      case 'CMD': out.push({ s: 'CMD', e: this.expr() }); return;
      case 'LIST': case 'LLIST': case 'DELETE': {
        let a = null, b = null, dash = false;
        if (!this.atEnd()) {
          if (this.peek().k === 'num') a = this.lineNum();
          if (this.eatKw(K['-'])) { dash = true; if (this.peek() && this.peek().k === 'num') b = this.lineNum(); }
        }
        out.push({ s: kw === 'DELETE' ? 'DELETE' : 'LIST', a, b: dash ? b : a, dash }); return;
      }
      case 'NEW': out.push({ s: 'NEW' }); return;
      case 'CONT': out.push({ s: 'CONT' }); return;
      case 'CLOAD': {
        const st = { s: 'CLOAD', verify: false, name: null };
        if (this.eatCh('?')) st.verify = true; else if (this.eatKw(K.PRINT)) st.verify = true;
        if (this.peek() && this.peek().k === 'str') st.name = this.next().v[0] || null;
        out.push(st); return;
      }
      case 'CSAVE': { const e = this.expr(); out.push({ s: 'CSAVE', e }); return; }
      case 'AUTO': { let a = 10, b = 10; if (!this.atEnd()) { if (this.peek().k === 'num') a = this.lineNum(); if (this.eatCh(',')) b = this.lineNum(); } out.push({ s: 'AUTO', a, b }); return; }
      case 'EDIT': out.push({ s: 'EDIT', n: this.atEnd() ? null : this.lineNum() }); return;
      case 'SYSTEM': out.push({ s: 'SYSTEM' }); return;
      case 'LLIST': return;
    }
    fail('SN');
  }
}
export function parseLine(bytes) {
  const p = new P(lex(bytes)), out = [];
  p.statements(out);
  if (p.peek()) fail('SN');
  return out;
}

// ------------------------------------------------------------------ the machine's BASIC
const USR_PAUSE = { usr: true };   // thrown when machine code is still running at the end of a moment
export class Basic {
  constructor(io) {
    this.io = io; this.mem = io.mem;
    this.lines = [];            // [{ n, b }] sorted; b = crunched text without number or terminator
    this.reset();
  }
  reset() {
    this.vars = new Map(); this.arrs = new Map(); this.deftype = new Array(26).fill('!');
    this.forStack = []; this.gosub = []; this.dataPos = null; this.onErr = 0; this.errLine = 0; this.errCode = 0; this.inErr = false;
    this.state = 'boot'; this.pc = null; this.cont = null; this.trace = false; this.keys = []; this.lastKey = 0;
    this.edit = ''; this.auto = null; this.cursor = 0; this.mode32 = false;
    this.rnd = Math.random; this.pending = null; this.cload = null; this.csave = null;
    this.memTop = 0x7FFF;
  }
  // ------------------------------------------------ screen
  vram(i) { return this.mem[0x3C00 + i]; }
  poke(a, v) { this.mem[a & 0xffff] = v & 0xff; }
  cls() { this.mem.fill(0x20, 0x3C00, 0x4000); this.cursor = 0; if (this.mode32) this.setMode32(false); }
  setMode32(on) { this.mode32 = on; this.io.mode32(on); }
  scroll() { this.mem.copyWithin(0x3C00, 0x3C40, 0x4000); this.mem.fill(0x20, 0x3FC0, 0x4000); this.cursor -= 64; }
  putc(c) {
    if (c === 13 || c === 10) { this.cursor = (Math.floor(this.cursor / 64) + 1) * 64; if (this.cursor >= 1024) this.scroll(); return; }
    if (c === 8) { if (this.cursor > 0) { this.cursor--; this.mem[0x3C00 + this.cursor] = 0x20; } return; }
    if (c === 28) { this.cursor = 0; return; }
    if (c === 29) { this.cursor -= this.cursor % 64; return; }
    if (c === 30) { this.mem.fill(0x20, 0x3C00 + this.cursor, 0x3C00 + this.cursor - (this.cursor % 64) + 64); return; }
    if (c === 31) { this.mem.fill(0x20, 0x3C00 + this.cursor, 0x4000); return; }
    if (c === 23) { this.setMode32(true); return; }
    if (c === 24) { if (this.cursor > 0) this.cursor--; return; }
    if (c === 25) { if (this.cursor < 1023) this.cursor++; return; }
    if (c === 26) { this.cursor += 64; if (this.cursor >= 1024) this.cursor -= 64; return; }
    if (c === 27) { if (this.cursor >= 64) this.cursor -= 64; return; }
    if (c >= 0xC0) { for (let k = 0; k < c - 0xC0; k++) this.putc(32); return; }
    if (c < 32) return;
    if (c >= 0x61 && c <= 0x7A) c -= 0x20;
    this.mem[0x3C00 + this.cursor] = c; this.cursor++;
    if (this.mode32 && (this.cursor & 1)) this.cursor++;
    if (this.cursor >= 1024) this.scroll();
  }
  print(s) { for (let i = 0; i < s.length; i++) this.putc(s.charCodeAt(i)); }
  col() { return this.cursor % 64; }
  newlineIfNeeded() { if (this.col() !== 0) this.putc(13); }
  // ------------------------------------------------ keyboard
  key(c) {
    this.lastKey = c; this.keys.push(c); if (this.state === 'run' && this.keys.length > 4) this.keys.shift();
    if (c === 1) { this.breakKey(); return; }
  }
  breakKey() {
    const was = this.state;
    if (was === 'run' || was === 'input' || was === 'cload' || was === 'csave' || was === 'list' || was === 'disk' || was === 'usr') {
      this.usrResult = undefined;
      this.diskTok = null;
      const ln = this.pc && (was === 'run' || was === 'input') ? this.lineAt(this.pc.li) : -1;
      this.stopTape();
      this.cont = ln >= 0 ? { ...this.pc, si: Math.max(0, this.pc.si - (was === 'input' ? 1 : 0)) } : null;
      this.keys = []; this.state = 'ready'; this.newlineIfNeeded();
      this.print(ln >= 0 ? `BREAK IN ${ln}\r` : 'BREAK\r'); this.prompt();
    } else if (this.auto) { this.auto = null; this.edit = ''; this.newlineIfNeeded(); this.prompt(); }
  }
  lineAt(li) { return li === -1 ? -1 : this.lines[li] ? this.lines[li].n : -1; }
  // ------------------------------------------------ boot and prompt
  boot() {
    this.cls(); this.print('MEMORY SIZE? '); this.state = 'boot'; this.edit = '';
  }
  prompt() { this.print('READY\r'); this.state = 'ready'; this.edit = ''; this.lineStart = this.cursor; this.putc(62); this.lineStart = this.cursor; }
  // one frame of work: up to `budget` statements; returns nothing. Called by the machine every animation frame.
  tick(budget) {
    // typed keys first
    while (this.keys.length && (this.state === 'ready' || this.state === 'input' || this.state === 'boot')) this.typed(this.keys.shift());
    if (this.state === 'run') this.run(budget);
    else if (this.state === 'list') this.listStep(16);
  }
  typed(c) {
    if (c === 13) {
      const s = this.edit; this.edit = ''; this.putc(13);
      if (this.state === 'boot') { this.memTop = s.trim() ? Math.min(0x7FFF, Math.max(0x4400, +s || 0x7FFF)) : 0x7FFF; this.print('MAGNETONE BASIC\r'); this.prompt(); return; }
      if (this.state === 'input') { this.inputLine(s); return; }
      this.enter(s); return;
    }
    if (c === 8) { if (this.edit.length) { this.edit = this.edit.slice(0, -1); this.putc(8); } return; }
    if (c === 24) { while (this.edit.length) { this.edit = this.edit.slice(0, -1); this.putc(8); } return; }   // shift ← : cancel the line
    if (c === 31 && this.state === 'ready') { this.cls(); this.prompt(); return; }   // CLEAR
    if (c < 32 || c > 0x7E) return;
    if (this.edit.length >= 240) return;
    if (c >= 0x61 && c <= 0x7A) c -= 0x20;
    this.edit += String.fromCharCode(c); this.putc(c);
  }
  // a line typed at READY
  enter(s) {
    if (this.auto) {
      const n = this.auto.n; this.auto.n += this.auto.inc;
      if (s.trim() === '') { this.auto = null; this.prompt(); return; }
      this.storeLine(n, s.replace(/^\s/, '')); this.print(String(this.auto.n).padStart(5) + ' '); this.edit = ''; return;
    }
    const m = /^\s*(\d+)\s?(.*)$/.exec(s);
    if (m) {
      const n = +m[1]; if (n > 65529) { this.error('SN'); return; }
      if (m[2].trim() === '') this.deleteLines(n, n); else this.storeLine(n, m[2]);
      this.cont = null; this.lineStart = this.cursor; this.putc(62); this.state = 'ready'; return;
    }
    if (s.trim() === '') { this.putc(62); return; }
    let stmts;
    const w = s.trim().toUpperCase();
    if (/^(DIR|FREE|FORMAT(\s+[A-Z][A-Z0-9]*)?)$/.test(w)) stmts = [{ s: 'CMD', e: { op: 'str', v: w } }];   // the DOS's own words
    else try { stmts = parseLine(crunch(s)); } catch (e) { if (e instanceof BasicError) { this.error(e.code); return; } throw e; }
    this.direct = { n: -1, stmts };
    this.pc = { li: -1, si: 0 }; this.state = 'run';
  }
  storeLine(n, text) {
    const b = crunch(text), i = this.lines.findIndex(l => l.n >= n);
    const L = { n, b, stmts: null };
    if (i < 0) this.lines.push(L); else if (this.lines[i].n === n) this.lines[i] = L; else this.lines.splice(i, 0, L);
    this.clearVars();
  }
  deleteLines(a, b) { this.lines = this.lines.filter(l => l.n < a || l.n > b); this.clearVars(); }
  clearVars() { this.vars.clear(); this.arrs.clear(); this.forStack = []; this.gosub = []; this.dataPos = null; this.deftype.fill('!'); }
  // the program as it sits in memory from 42E9, with links
  image() {
    const parts = []; let addr = PROG_START;
    for (const l of this.lines) {
      const len = 4 + l.b.length + 1; addr += len;
      parts.push([addr & 0xff, addr >> 8, l.n & 0xff, l.n >> 8, ...l.b, 0]);
    }
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0) + 3); let k = 0;
    for (const p of parts) { out.set(p, k); k += p.length; }
    return out;   // ends 00 00 00 (null link and the end of the image)
  }
  // rebuild lines from memory, as the ROM does after a load: follow the lines by their terminators, re-make the links
  fromImage(bytes) {
    const lines = []; let i = 0;
    while (i + 4 <= bytes.length) {
      const link = bytes[i] | (bytes[i + 1] << 8); if (link === 0) break;
      const n = bytes[i + 2] | (bytes[i + 3] << 8); let j = i + 4;
      while (j < bytes.length && bytes[j] !== 0) j++;
      lines.push({ n, b: bytes.slice(i + 4, j), stmts: null }); i = j + 1;
    }
    this.lines = lines; this.clearVars();
  }
  // ------------------------------------------------ errors
  error(code) {
    if (this.state === 'run' && this.onErr && !this.inErr && this.pc && this.pc.li >= 0) {
      this.errCode = ERRN[code] || 0; this.errLine = this.lineAt(this.pc.li); this.errPc = { ...this.pc }; this.inErr = true;
      this.jump(this.onErr); return;
    }
    const ln = this.pc && this.pc.li >= 0 ? this.lineAt(this.pc.li) : -1;
    this.stopTape();
    this.newlineIfNeeded(); this.print(`?${code} ERROR${ln >= 0 && this.state === 'run' ? ' IN ' + ln : ''}\r`);
    this.cont = null; this.state = 'ready'; this.prompt();
  }
  // ------------------------------------------------ running
  lineStmts(li) {
    if (li === -1) return this.direct.stmts;
    const L = this.lines[li]; if (!L) return null;
    if (!L.stmts) L.stmts = parseLine(L.b);
    return L.stmts;
  }
  find(n) { const i = this.lines.findIndex(l => l.n === n); if (i < 0) fail('UL'); return i; }
  jump(n) { this.pc = { li: this.find(n), si: 0 }; }
  run(budget) {
    while (budget-- > 0 && this.state === 'run') {
      let st;
      try {
        const stmts = this.lineStmts(this.pc.li);
        if (!stmts) { this.end(); return; }
        if (this.pc.si >= stmts.length) { this.advanceLine(); continue; }
        if (this.trace && this.pc.si === 0 && this.pc.li >= 0) this.print(`<${this.lines[this.pc.li].n}>`);
        st = stmts[this.pc.si]; this.pc.si++; this.steps = (this.steps || 0) + 1;
        this.exec(st, stmts);
      } catch (e) {
        if (e === USR_PAUSE) { this.pc.si--; this.steps--; this.state = 'usr'; return; }
        if (e instanceof BasicError) this.error(e.code); else { this.error('SN'); console.error(e); }
        return;
      }
    }
  }
  advanceLine() {
    if (this.pc.li === -1) { this.end(); return; }
    this.pc = { li: this.pc.li + 1, si: 0 };
    if (this.pc.li >= this.lines.length) this.end();
  }
  end() { this.state = 'ready'; this.cont = null; this.newlineIfNeeded(); this.prompt(); }
  // ------------------------------------------------ variables
  typeOf(v) { return v.ty || this.deftype[v.name.charCodeAt(0) - 65]; }
  key2(v) { return v.name + this.typeOf(v); }
  getVar(v) {
    const ty = this.typeOf(v);
    if (v.idx) return this.arrRef(v, ty).get();
    const k = v.name + ty; if (this.vars.has(k)) return this.vars.get(k);
    return ty === '$' ? '' : 0;
  }
  setVar(v, x) {
    const ty = this.typeOf(v);
    x = this.coerce(x, ty);
    if (v.idx) { this.arrRef(v, ty).set(x); return; }
    this.vars.set(v.name + ty, x);
  }
  coerce(x, ty) {
    if (ty === '$') { if (typeof x !== 'string') fail('TM'); return x; }
    if (typeof x === 'string') fail('TM');
    if (ty === '%') { const r = Math.trunc(x); if (r < -32768 || r > 32767) fail('OV'); return r; }
    if (ty === '!') { if (Math.abs(x) > 1.70141e38) fail('OV'); return f32(x); }
    return x;
  }
  arrRef(v, ty) {
    const k = v.name + ty, idx = v.idx.map(e => this.int(this.eval(e)));
    let a = this.arrs.get(k);
    if (!a) { a = this.makeArr(k, idx.map(() => 10), ty); }
    if (idx.length !== a.dims.length) fail('BS');
    let off = 0; for (let i = 0; i < idx.length; i++) { if (idx[i] < 0 || idx[i] > a.dims[i]) fail('BS'); off = off * (a.dims[i] + 1) + idx[i]; }
    return { get: () => a.data[off], set: x => { a.data[off] = x; } };
  }
  makeArr(k, dims, ty) {
    if (this.arrs.has(k)) fail('DD');
    const n = dims.reduce((s, d) => s * (d + 1), 1); if (n > 20000) fail('OM');
    const a = { dims, data: new Array(n).fill(ty === '$' ? '' : 0) }; this.arrs.set(k, a); return a;
  }
  int(x) { if (typeof x !== 'number') fail('TM'); const r = Math.floor(x); if (r < -32768 || r > 65535) fail('FC'); return r; }
  num(x) { if (typeof x !== 'number') fail('TM'); return x; }
  str(x) { if (typeof x !== 'string') fail('TM'); return x; }
  bool(x) { return x ? -1 : 0; }
  // ------------------------------------------------ expressions
  eval(e) {
    switch (e.op) {
      case 'num': return e.v;
      case 'str': return e.v;
      case 'var': return this.getVar(e);
      case 'neg': return -this.num(this.eval(e.a));
      case 'NOT': return ~this.logic(this.eval(e.a));
      case 'AND': return this.logic(this.eval(e.a)) & this.logic(this.eval(e.b));
      case 'OR': return this.logic(this.eval(e.a)) | this.logic(this.eval(e.b));
      case 'fn': return this.fn(e.name, e.args);
    }
    const a = this.eval(e.a), b = this.eval(e.b);
    if (typeof a !== typeof b) fail('TM');
    switch (e.op) {
      case '+': if (typeof a === 'string') { if (a.length + b.length > 255) fail('LS'); return a + b; } return this.chk(a + b);
      case '-': return this.chk(this.num(a) - b);
      case '*': return this.chk(this.num(a) * b);
      case '/': if (this.num(b) === 0) fail('/0'); return this.chk(a / b);
      case '^': { this.num(a); if (a < 0 && b !== Math.floor(b)) fail('FC'); if (a === 0 && b < 0) fail('/0'); return this.chk(a ** b); }
      case '=': return this.bool(a === b);
      case '<>': return this.bool(a !== b);
      case '<': return this.bool(a < b);
      case '>': return this.bool(a > b);
      case '<=': return this.bool(a <= b);
      case '>=': return this.bool(a >= b);
    }
    fail('SN');
  }
  chk(x) { if (!isFinite(x) || Math.abs(x) > 1.70141e38) fail('OV'); return x; }
  logic(x) { const r = Math.trunc(this.num(x)); if (r < -32768 || r > 32767) fail('OV'); return r; }
  fn(name, args) {
    const A = i => this.eval(args[i]), N = i => this.num(A(i)), S = i => this.str(A(i));
    switch (name) {
      case 'SGN': return Math.sign(N(0));
      case 'INT': return Math.floor(N(0));
      case 'FIX': return Math.trunc(N(0));
      case 'ABS': return Math.abs(N(0));
      case 'SQR': { const x = N(0); if (x < 0) fail('FC'); return f32(Math.sqrt(x)); }
      case 'LOG': { const x = N(0); if (x <= 0) fail('FC'); return f32(Math.log(x)); }
      case 'EXP': return this.chk(f32(Math.exp(N(0))));
      case 'SIN': return f32(Math.sin(N(0)));
      case 'COS': return f32(Math.cos(N(0)));
      case 'TAN': return f32(Math.tan(N(0)));
      case 'ATN': return f32(Math.atan(N(0)));
      case 'RND': { const x = N(0); if (x === 0) return f32(this.rnd()); const n = Math.floor(x); if (n < 1) fail('FC'); return 1 + Math.floor(this.rnd() * n); }
      case 'CINT': { const r = Math.floor(N(0)); if (r < -32768 || r > 32767) fail('OV'); return r; }
      case 'CSNG': return f32(N(0));
      case 'CDBL': return N(0);
      case 'PEEK': { const a = this.int(N(0)) & 0xffff; return a < 0x3000 ? 0 : this.mem[a]; }
      case 'INP': return this.io.inp ? this.io.inp(this.int(N(0)) & 0xff) : 255;
      case 'POS': return this.col();
      case 'FRE': case 'MEM': return Math.max(0, this.memTop - PROG_START - this.image().length - 200);
      case 'USR': {
        // machine code: the address is where BASIC of the period kept it (16526-16527); the machine runs it and hands back
        // the answer. A routine that runs longer than a moment pauses the program (state 'usr') and the statement runs again
        // when it returns, picking the answer up here.
        const arg = this.int(N(0));
        if (this.usrResult !== undefined) { const r = this.usrResult; this.usrResult = undefined; return r; }
        const addr = this.mem[0x408E] | (this.mem[0x408F] << 8);
        if (!this.io.usr || addr < 0x4000) fail('FC');
        const r = this.io.usr(addr, arg);
        if (r !== null) return r;
        throw USR_PAUSE;
      }
      case 'VARPTR': return 0;
      case 'ERL': return this.errLine;
      case 'ERR': return (this.errCode - 1) * 2;
      case 'INKEY$': { const c = this.keys.length ? this.keys.shift() : 0; return c && c !== 1 ? String.fromCharCode(c) : ''; }
      case 'LEN': return S(0).length;
      case 'STR$': return fmtNum(N(0));
      case 'VAL': { const m = /^\s*[+-]?(\d+\.?\d*|\.\d+)([ED][+-]?\d+)?/i.exec(S(0)); return m ? f32(parseNum(m[0])) : 0; }
      case 'ASC': { const s = S(0); if (!s.length) fail('FC'); return s.charCodeAt(0); }
      case 'CHR$': { const c = this.int(N(0)); if (c > 255) fail('FC'); return String.fromCharCode(c); }
      case 'LEFT$': return S(0).slice(0, this.int(N(1)));
      case 'RIGHT$': { const s = S(0), n = this.int(N(1)); return n >= s.length ? s : s.slice(s.length - n); }
      case 'MID$': { const s = S(0), p = this.int(N(1)); if (p < 1) fail('FC'); return args.length > 2 ? s.substr(p - 1, this.int(N(2))) : s.slice(p - 1); }
      case 'STRING$': { const n = this.int(N(0)); if (n > 255) fail('FC'); const c = A(1); const ch = typeof c === 'string' ? (c[0] || fail('FC')) : String.fromCharCode(this.int(c)); return ch.repeat(n); }
      case 'POINT': { const x = this.int(N(0)), y = this.int(N(1)); if (x > 127 || y > 47) fail('FC'); const c = this.mem[0x3C00 + (y / 3 | 0) * 64 + (x >> 1)]; return (c & 0x80) && (c & (1 << ((y % 3) * 2 + (x & 1)))) ? -1 : 0; }
    }
    fail('SN');
  }
  // ------------------------------------------------ statements
  exec(st, stmts) {
    switch (st.s) {
      case 'REM': case 'DATA': return;
      case 'LET': this.setVar(st.v, this.eval(st.e)); return;
      case 'PRINT': return this.doPrint(st);
      case 'INPUT': return this.doInput(st);
      case 'READ': for (const v of st.vars) this.setVar(v, this.readData(this.typeOf(v) === '$')); return;
      case 'RESTORE': this.dataPos = null; return;
      case 'DIM': for (const v of st.arr) this.makeArr(this.key2(v), v.idx.map(e => this.int(this.eval(e))), this.typeOf(v)); return;
      case 'GOTO': this.jump(st.n); return;
      case 'GOSUB': if (this.gosub.length > 200) fail('OM'); this.gosub.push({ ...this.pc, fors: this.forStack.length }); this.jump(st.n); return;
      case 'RETURN': { const r = this.gosub.pop(); if (!r) fail('RG'); this.forStack.length = Math.min(this.forStack.length, r.fors); this.pc = { li: r.li, si: r.si }; return; }
      case 'ON': {
        const k = this.int(this.eval(st.e)); if (k < 0 || k > 255) fail('FC'); if (k < 1 || k > st.ns.length) return;
        if (st.g === 'GOSUB') this.gosub.push({ ...this.pc, fors: this.forStack.length });
        this.jump(st.ns[k - 1]); return;
      }
      case 'ONERR': this.onErr = st.n; return;
      case 'IF': { const c = this.eval(st.e); if (typeof c === 'string' ? c.length > 0 : c !== 0) return; this.pc.si = st.hasElse ? st.elseAt : stmts.length; return; }
      case 'ELSE': this.pc.si = stmts.length; return;
      case 'FOR': {
        const ty = this.typeOf(st.v); if (ty === '$') fail('TM');
        this.setVar(st.v, this.num(this.eval(st.a)));
        const lim = this.num(this.eval(st.b)), step = st.step ? this.num(this.eval(st.step)) : 1, k = this.key2(st.v);
        const i = this.forStack.findIndex(f => f.k === k); if (i >= 0) this.forStack.length = i;
        this.forStack.push({ k, v: st.v, lim, step, pc: { ...this.pc } }); return;
      }
      case 'NEXT': {
        const vs = st.vs.length ? st.vs : [null];
        for (let j = 0; j < vs.length; j++) {
          let i = this.forStack.length - 1;
          if (vs[j]) { const k = this.key2(vs[j]); while (i >= 0 && this.forStack[i].k !== k) i--; }
          if (i < 0) fail('NF');
          const f = this.forStack[i]; this.forStack.length = i + 1;
          const x = this.coerce(this.getVar(f.v) + f.step, this.typeOf(f.v)); this.setVar(f.v, x);
          if (f.step >= 0 ? x <= f.lim : x >= f.lim) { this.pc = { ...f.pc }; return; }
          this.forStack.pop();
        }
        return;
      }
      case 'END': this.cont = { ...this.pc }; this.end(); return;
      case 'STOP': this.cont = { ...this.pc }; this.state = 'ready'; this.newlineIfNeeded(); this.print(`BREAK IN ${this.lineAt(this.pc.li)}\r`); this.prompt(); return;
      case 'CLS': this.cls(); return;
      case 'SET': case 'RESET': {
        const x = this.int(this.eval(st.a)), y = this.int(this.eval(st.b)); if (x > 127 || y > 47) fail('FC');
        const a = 0x3C00 + (y / 3 | 0) * 64 + (x >> 1), bit = 1 << ((y % 3) * 2 + (x & 1));
        let c = this.mem[a]; if (!(c & 0x80)) c = 0x80;
        this.mem[a] = st.s === 'SET' ? c | bit : c & ~bit; return;
      }
      case 'POKE': { const a = this.int(this.eval(st.a)) & 0xffff, v = this.int(this.eval(st.b)); if (v > 255) fail('FC'); if (a >= 0x3C00 && a < 0x8000) this.mem[a] = v; return; }
      case 'OUT': { const p = this.int(this.eval(st.a)) & 0xff, v = this.int(this.eval(st.b)); if (p === 0xFF) { this.setMode32(!!(v & 8)); if (this.io.relay) this.io.relay(!!(v & 4)); if (this.io.cass) this.io.cass(v & 3, this.steps); } return; }
      case 'RANDOM': { let s = (Date.now() ^ 0x5bd1e995) >>> 0; this.rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; return; }
      case 'CLEAR': this.clearVars(); return;
      case 'DEFT': for (const [a, b] of st.ranges) for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) this.deftype[c - 65] = st.ty; return;
      case 'ERROR': { const n = this.int(this.eval(st.e)); fail(ERR[n] || 'UE'); return; }
      case 'RESUME': {
        if (!this.inErr) fail('RW'); this.inErr = false;
        if (st.next) { this.pc = { ...this.errPc }; return; }
        if (st.n) { this.jump(st.n); return; }
        this.pc = { li: this.errPc.li, si: this.errPc.si - 1 }; return;
      }
      case 'TRON': this.trace = true; return;
      case 'TROFF': this.trace = false; return;
      case 'RUN': this.clearVars(); this.onErr = 0; this.inErr = false; if (!this.lines.length) { this.end(); return; } this.pc = st.n !== null ? { li: this.find(st.n), si: 0 } : { li: 0, si: 0 }; this.newlineIfNeeded(); return;
      case 'LIST': { const i = this.lines.findIndex(l => l.n >= (st.a ?? 0)); this.listRange = { i: i < 0 ? this.lines.length : i, to: st.dash ? (st.b ?? 65535) : (st.a ?? 65535) }; this.state = 'list'; return; }
      case 'DELETE': { if (st.a === null) fail('FC'); this.deleteLines(st.dash ? (st.a ?? 0) : st.a, st.b ?? st.a); this.state = 'ready'; this.prompt(); return; }
      case 'NEW': this.lines = []; this.clearVars(); this.cont = null; this.state = 'ready'; this.prompt(); return;
      case 'CONT': if (!this.cont) fail('CN'); this.pc = { ...this.cont }; return;
      case 'SAVE': {
        const spec = this.str(this.eval(st.e)); let bytes;
        if (st.ascii) bytes = Uint8Array.from(this.lines.map(l => `${l.n} ${list(l.b)}\r`).join(''), c => c.charCodeAt(0) & 255);
        else { const im = this.image(); bytes = new Uint8Array(im.length); bytes[0] = 0xFF; bytes.set(im.subarray(0, im.length - 1), 1); }
        return this.diskOp(dos => dos.save(spec, bytes));
      }
      case 'LOAD': { const spec = this.str(this.eval(st.e)); return this.diskOp(dos => dos.load(spec), bytes => this.loaded(bytes, st.run)); }
      case 'KILL': { const spec = this.str(this.eval(st.e)); return this.diskOp(dos => dos.kill(spec)); }
      case 'CMD': {
        const c = this.str(this.eval(st.e)).trim().toUpperCase();
        if (c === 'DIR') return this.diskOp(dos => dos.dir(), d => this.showDir(d));
        if (c === 'FREE') return this.diskOp(dos => dos.dir(), d => this.print(`${d.free} GRANULES FREE (${d.free * 1280} BYTES)\r`));
        if (c.startsWith('FORMAT')) {
          this.newlineIfNeeded(); this.print('FORMATTING ');
          return this.diskOp(dos => dos.format(c.slice(6).trim() || 'MAGNETON', (ph, t, ok) => { if (ph === 'V' && t === 0) this.print('\rVERIFYING  '); this.print(ok ? '.' : 'X'); }),
            r => { this.print(`\rFORMATTED. ${r.free} GRANULES FREE${r.locked.length ? `, ${r.locked.length} BAD TRACK${r.locked.length > 1 ? 'S' : ''} LOCKED OUT` : ''}\r`); });
        }
        fail('FC'); return;
      }
      case 'CLOAD': return this.doCload(st);
      case 'CSAVE': return this.doCsave(st);
      case 'AUTO': this.auto = { n: st.a, inc: st.b }; this.state = 'ready'; this.print(String(st.a).padStart(5) + ' '); this.edit = ''; return;
      case 'EDIT': {
        const n = st.n ?? (this.lines.length ? this.lines[this.lines.length - 1].n : 0), i = this.find(n);
        this.state = 'ready'; const t = `${n} ${list(this.lines[i].b)}`; this.edit = ''; for (const ch of t) this.typed(ch.charCodeAt(0)); return;
      }
      case 'SYSTEM': this.newlineIfNeeded(); this.print('*? \r(MACHINE-CODE TAPES RUN ON THE ROM: LOAD YOUR OWN ROM FILE)\r'); this.state = 'ready'; this.prompt(); return;
    }
    fail('SN');
  }
  doPrint(st) {
    if (st.lp) return;
    if (st.at) { const p = this.int(this.eval(st.at)); if (p > 1023) fail('FC'); this.cursor = p; }
    let lastSep = null;
    if (st.using) return this.printUsing(st);
    for (const it of st.items) {
      lastSep = null;
      if (it.sep === ';') { lastSep = ';'; continue; }
      if (it.sep === ',') { lastSep = ','; const c = this.col(); const n = 16 - (c % 16); if (c >= 48) this.putc(13); else for (let k = 0; k < n; k++) this.putc(32); continue; }
      if (it.tab) { const n = this.int(this.eval(it.tab)) % 64; while (this.col() < n) this.putc(32); continue; }
      const v = this.eval(it.e);
      if (typeof v === 'string') this.print(v);
      else { const s = fmtNum(v) + ' '; if (this.col() + s.length > 64) this.putc(13); this.print(s); }
    }
    if (!lastSep) this.putc(13);
  }
  printUsing(st) {
    const f = this.str(this.eval(st.using)); const vals = st.items.filter(i => i.e).map(i => this.eval(i.e));
    let out = '', vi = 0, i = 0;
    while (vi < vals.length || i < f.length) {
      if (i >= f.length) { if (vi >= vals.length || vi === 0) break; i = 0; }
      const c = f[i];
      if (c === '#' || (c === '.' && f[i + 1] === '#')) {
        let j = i, intD = 0, dec = -1; while (j < f.length && (f[j] === '#' || f[j] === '.' || f[j] === ',')) { if (f[j] === '.') dec = 0; else if (f[j] === '#') { if (dec >= 0) dec++; else intD++; } j++; }
        const v = this.num(vals[vi++] ?? 0); let s = Math.abs(v).toFixed(Math.max(0, dec)); if (v < 0) s = '-' + s;
        const w = j - i; out += s.length > w ? '%' + s : s.padStart(w); i = j; continue;
      }
      if (c === '!') { out += (this.str(vals[vi++] ?? ''))[0] || ' '; i++; continue; }
      if (c === '%') { let j = i + 1; while (j < f.length && f[j] === ' ') j++; if (f[j] === '%') { const w = j - i + 1; out += this.str(vals[vi++] ?? '').padEnd(w).slice(0, w); i = j + 1; continue; } }
      out += c; i++;
      if (vi >= vals.length && i >= f.length) break;
    }
    this.print(out); const last = st.items[st.items.length - 1]; if (!last || !last.sep) this.putc(13);
  }
  readData(wantStr) {
    if (!this.dataPos) this.dataPos = { items: this.allData(), i: 0 };
    const d = this.dataPos; if (d.i >= d.items.length) fail('OD');
    const raw = d.items[d.i++];
    if (wantStr) return raw.q ? raw.v : raw.v.trim();
    const t = raw.v.trim(); if (raw.q || (t && !/^[+-]?(\d+\.?\d*|\.\d+)([ED][+-]?\d+)?$/i.test(t))) { this.pc = { li: raw.li, si: 0 }; fail('SN'); }
    return f32(parseNum(t || '0'));
  }
  allData() {
    const items = [];
    this.lines.forEach((l, li) => {
      const s = list(l.b); let q = false, i = 0;
      // find DATA statements outside strings
      const b = l.b;
      for (let k = 0; k < b.length; k++) {
        if (b[k] === 0x22) q = !q;
        if (!q && b[k] === K.REM) break;
        if (!q && b[k] === K.DATA) {
          let j = k + 1, cur = '', inq = false, wasQ = false;
          for (; j <= b.length; j++) {
            const c = j < b.length ? b[j] : 0x3A;
            if (c === 0x22) { inq = !inq; wasQ = true; continue; }
            if (!inq && c === 0x20 && (cur === '' || wasQ)) continue;   // spaces before an item, or after a quoted one, don't count
            if (!inq && (c === 0x2C || c === 0x3A)) { items.push({ v: cur, q: wasQ, li }); cur = ''; wasQ = false; if (c === 0x3A) break; continue; }
            cur += String.fromCharCode(c);
          }
          k = j;
        }
      }
      void s; void i;
    });
    return items;
  }
  doInput(st) {
    if (st.prompt !== null) this.print(st.prompt);
    this.print('? ');
    this.inputSt = st; this.inputVals = []; this.state = 'input'; this.edit = '';
  }
  inputLine(s) {
    const st = this.inputSt;
    if (s === '' && !this.inputVals.length) { this.state = 'run'; return; }   // ENTER alone leaves the variables as they were
    const vals = this.splitInput(s);
    const need = st.vars.length - this.inputVals.length;
    const got = [...this.inputVals, ...vals.slice(0, need)];
    // type check
    for (let i = this.inputVals.length; i < got.length; i++) {
      const v = st.vars[i], isS = this.typeOf(v) === '$', x = got[i];
      if (!isS && !/^\s*[+-]?(\d+\.?\d*|\.\d+)([ED][+-]?\d+)?\s*$/i.test(x.v) && x.v.trim() !== '') { this.print('?REDO\r'); this.doInput(st); return; }
    }
    this.inputVals = got;
    if (got.length < st.vars.length) { this.print('?? '); this.edit = ''; return; }
    try {
      st.vars.forEach((v, i) => { const isS = this.typeOf(v) === '$', x = got[i]; this.setVar(v, isS ? (x.q ? x.v : x.v.trim()) : f32(parseNum(x.v.trim() || '0'))); });
    } catch (e) { if (e instanceof BasicError) { this.state = 'run'; this.error(e.code); return; } throw e; }
    if (vals.length > need) this.print('?EXTRA IGNORED\r');
    this.state = 'run';
  }
  splitInput(s) {
    const out = []; let cur = '', q = false, wasQ = false;
    for (let i = 0; i <= s.length; i++) {
      const c = i < s.length ? s[i] : ',';
      if (c === '"' && (cur.trim() === '' || q)) { q = !q; wasQ = true; continue; }
      if (c === ',' && !q) { out.push({ v: cur, q: wasQ }); cur = ''; wasQ = false; continue; }
      cur += c;
    }
    return out;
  }
  listStep(n) {
    const r = this.listRange;
    while (n-- > 0) {
      if (r.i >= this.lines.length || this.lines[r.i].n > r.to) { this.state = 'ready'; this.prompt(); return; }
      const l = this.lines[r.i++]; this.print(`${l.n} ${list(l.b)}\r`);
    }
  }
  // ------------------------------------------------ disk
  // start something on the drive; the program waits (state 'disk') until it is done
  diskOp(run, done) {
    const dos = this.io.dos; if (!dos) fail('L3');
    const tok = this.diskTok = {}; this.state = 'disk';
    const fin = (r, err) => {
      if (this.diskTok !== tok) return;
      this.diskTok = null; this.state = 'run';
      try { if (err) throw err; if (done) done(r); } catch (e) {
        if (e instanceof BasicError) { this.error(e.code); return; }
        if (!(e && e.dos)) console.error(e);
        this.newlineIfNeeded(); this.print(`${e && e.dos ? e.message : 'DISK I/O ERROR'}\r`); this.cont = null; this.state = 'ready'; this.prompt();
      }
    };
    run(dos).then(r => fin(r, null), e => fin(null, e || new Error('disk')));
  }
  // a file read from disk becomes the program: tokenised (first byte FF) or plain text, one line per line
  loaded(bytes, run) {
    if (bytes[0] === 0xFF) this.fromImage(bytes.subarray(1));
    else {
      const text = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 60000))), keep = this.lines; this.lines = [];
      for (const ln of text.split(/[\r\n]+/)) {
        if (!ln.trim() || ln.charCodeAt(0) === 0x1A) continue;
        const m = /^\s*(\d+)\s?(.*)$/.exec(ln);
        if (!m || /[\x00-\x08\x80-\xff]/.test(ln)) { this.lines = keep; const e = new Error('NOT A BASIC PROGRAM'); Object.defineProperty(e, 'dos', { value: true }); throw e; }
        this.storeLine(+m[1], m[2]);
      }
    }
    this.clearVars(); this.cont = null;
    if (run && this.lines.length) { this.onErr = 0; this.inErr = false; this.pc = { li: 0, si: 0 }; this.newlineIfNeeded(); return; }
    this.state = 'ready'; this.prompt();
  }
  showDir(d) {
    const files = d.files.filter(f => !f.sys && !f.hidden);
    this.newlineIfNeeded(); this.print(`DISK: ${d.name}   ${d.date}\r`);
    files.forEach((f, i) => { this.print(`${f.name.padEnd(13)}${String(f.size).padStart(6)}  `); if (i % 3 === 2) this.putc(13); });
    this.newlineIfNeeded();
    this.print(`${files.length} FILE${files.length === 1 ? '' : 'S'}, ${d.free} GRANULES FREE (${d.free * 1280} BYTES)\r`);
  }
  // ------------------------------------------------ tape
  stopTape() { if (this.io.relay) this.io.relay(false); this.cload = null; this.csave = null; this.mem[0x3C3E] = 0x20; this.mem[0x3C3F] = 0x20; }
  doCload(st) {
    this.state = 'cload'; this.cloadSt = st;
    this.startReader();
    if (this.io.relay) this.io.relay(true);
  }
  startReader() {
    const r = new PulseReader({ thr: this.io.threshold ?? 0.35 });
    const st = this.cloadSt, got = [];
    let phase = 'head', zeros = 0, star = false, name = null;
    r.onSync = () => { this.mem[0x3C3E] = 0x2A; this.mem[0x3C3F] = 0x2A; };
    r.onByte = b => {
      if (phase === 'head') { if (b !== 0xD3) { this.startReader(); return; } got.push(b); if (got.length === 3) phase = 'name'; return; }
      if (phase === 'name') {
        name = String.fromCharCode(b);
        if (st.name && st.name !== name) { this.startReader(); return; }   // not the one asked for: keep listening
        phase = 'data'; got.length = 0; return;
      }
      got.push(b); zeros = b === 0 ? zeros + 1 : 0;
      if (got.length % 4 === 0) { star = !star; this.mem[0x3C3F] = star ? 0x20 : 0x2A; }
      if (zeros >= 3) this.finishLoad(Uint8Array.from(got), st.verify);
      if (got.length > this.memTop - PROG_START) { this.stopTape(); this.state = 'run'; this.error('OM'); }
    };
    this.cload = r;
  }
  finishLoad(bytes, verify) {
    this.stopTape();
    if (verify) {
      const mine = this.image(), ok = mine.length === bytes.length && mine.every((v, i) => v === bytes[i]);
      this.newlineIfNeeded(); if (!ok) this.print('BAD\r');
    } else this.fromImage(bytes);
    this.cont = null; this.state = 'ready'; this.prompt();
  }
  // the machine feeds the tape signal (after the recorder's volume) one sample at a time while the motor runs
  tapeSample(x) { if (this.cload) this.cload.feed(x); }
  doCsave(st) {
    const name = this.str(this.eval(st.e));
    if (!name.length) fail('FC');
    const file = basicFile(name[0], this.image());
    this.state = 'csave'; this.csave = { file, name: name[0] };
    if (this.io.relay) this.io.relay(true);
    if (this.io.save) this.io.save(file);   // the machine plays the pulses into the recorder, then calls saveDone()
    else this.saveDone();
  }
  saveDone() { if (this.state !== 'csave') return; this.stopTape(); this.state = 'ready'; this.prompt(); }
}
