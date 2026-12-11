// The machine's BASIC, headless: type lines in, run them, read the screen.
import { Basic, crunch, list, fmtNum } from '../js/machine/basic.js';
export function machine() {
  const mem = new Uint8Array(65536); mem.fill(0x20, 0x3C00, 0x4000);
  const b = new Basic({ mem, mode32() {}, relay() {} });
  b.boot(); type(b, '\r');
  return b;
}
export function type(b, s) { for (const ch of s) b.key(ch === '\n' ? 13 : ch.charCodeAt(0)); for (let i = 0; i < 2000 && (b.keys.length || b.state === 'run' || b.state === 'list'); i++) b.tick(5000); }
export function screen(b) {
  const out = [];
  for (let r = 0; r < 16; r++) { let s = ''; for (let c = 0; c < 64; c++) { const v = b.mem[0x3C00 + r * 64 + c]; s += v >= 0x80 ? '#' : String.fromCharCode(v < 32 ? v + 64 : v); } out.push(s.trimEnd()); }
  return out.join('\n');
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const b = machine();
  type(b, `10 FOR I=1 TO 3: PRINT I;: NEXT I
20 A$="HELLO": PRINT LEFT$(A$,2);MID$(A$,2,3);RIGHT$(A$,1);LEN(A$)
30 IF 2>1 THEN PRINT "YES" ELSE PRINT "NO"
40 IF 1>2 THEN PRINT "YES" ELSE PRINT "NO"
50 GOSUB 100: PRINT 1/3, 1E6, 123456, .001, -2.5, 2^10
60 READ X,Y$: PRINT X;Y$: DATA 7,"A,B"
70 PRINT STR$(5);VAL("3.5E2");ASC("A");CHR$(66);STRING$(3,"*");INT(-2.5);ABS(-3)
80 SET(0,0): SET(1,1): PRINT POINT(0,0); POINT(1,0)
90 END
100 PRINT "SUB": RETURN
RUN
`);
  console.log(screen(b));
  type(b, 'CLS\rLIST 10-30\r');
  console.log('----\n' + screen(b));
  type(b, `CLS\rNEW\r10 INPUT "NAME";N$\r20 PRINT "HI ";N$\r30 X=1/0\rRUN\rSAM\r`);
  console.log('----\n' + screen(b));
  const t = crunch(`IF A=1 THEN PRINT "X" ELSE 20 ' NOTE`); console.log([...t].map(v => v.toString(16)).join(' '), '|', list(t));
  console.log([1, 0.5, 1e6, 999999, 1234567, 0.001, 0.01, -3.25, 1 / 3, 2 ** 31].map(v => `[${fmtNum(Math.fround(v))}]`).join(''));
}
