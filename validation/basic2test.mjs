// The disk computer's BASIC, headless, against a volume held in memory.
import { Basic2, fmt, crunch, listing } from '../js/dm/basic2.js';
import { Screen2 } from '../js/dm/screen2.js';
import { Volume, buildVolume } from '../js/dm/volume.js';
export async function machine(files = []) {
  const scr = new Screen2(), ram = await buildVolume(280, 'TEST', files), vol = new Volume(ram);
  const b = new Basic2({ scr, vol: () => vol, hasDisk: s => s === 6 });
  const settle = async () => { for (let i = 0; i < 4000; i++) { b.tick(2000); await new Promise(r => setTimeout(r, 0)); if (b.state === 'ready' || b.state === 'input' || b.state === 'get') break; } };
  const type = async s => { for (const ch of s) { b.key(ch === '\n' ? 13 : ch.charCodeAt(0)); if (ch === '\n') await settle(); } };
  b.boot(); await settle();
  return { b, scr, type, settle, vol };
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const { b, scr, type } = await machine();
  console.log([1, .5, 1e6, 999999999, 1234567890, 1e-3, .01, -3.25, 1 / 3, 100, 2 ** 31, 1.5e-10].map(fmt).join(' | '));
  console.log(listing(crunch('for i=1 to 10:if a<>b then print "x";at:hlin 0,39 at y:score=1:atn(x):rem hi there')));
  await type('10 FOR I=1 TO 3:PRINT I;" ";I*I,:NEXT:PRINT\n20 A$="HELLO":B$=LEFT$(A$,2)+MID$(A$,3,2)+RIGHT$(A$,1):PRINT B$;LEN(B$)\n');
  await type('30 DIM A(5):FOR J=0 TO 5:A(J)=J^2:NEXT:PRINT A(5);A(2)\n40 DEF FN SQ(X)=X*X:PRINT FN SQ(7);-2^2;NOT 0;3>2;2>3\n50 READ X,Y$,Z:PRINT X;Y$;Z:DATA 4,"A,B",-7.5\n');
  await type('60 GOSUB 100:PRINT "BACK":ON 2 GOTO 70,80\n70 PRINT "NO"\n80 PRINT 1/3;" ";1E10;" ";VAL("12AB");STR$(5)+"!"\n90 IF 1=2 THEN PRINT "BAD":PRINT "BAD2"\n95 PRINT "TAB";TAB(10);"X";SPC(3);"Y":END\n100 PRINT "SUB":RETURN\nRUN\n');
  console.log(scr.dump());
  await type('NEW\nHOME\n10 ONERR GOTO 50\n20 PRINT 1/0\n30 END\n50 PRINT "ERR";PEEK(222);" LINE";PEEK(218)+256*PEEK(219):POKE 216,0\n60 INPUT "NAME? ";N$,K\n70 PRINT N$;K+1:NEXT\nRUN\n');
  await type('BOB,X\nBOB,41\nLIST\nPRINT FRE(0)>0:GOTO 999\nSAVE DEMO\nNEW\nCATALOG\nRUN DEMO\nJO,1\nLOAD NOPE\n?CHR$(4);"CATALOG,S5"\n');
  console.log('-----\n' + scr.dump());
  await type('NEW\nHOME\n10 GR:COLOR=9:PLOT 3,4:HLIN 0,5 AT 6:PRINT SCRN(3,4);SCRN(5,6);SCRN(0,0)\n20 HGR:HCOLOR=3:HPLOT 0,0 TO 279,159:TEXT:HOME\n30 D$=CHR$(4):PRINT D$;"SAVE GFX":PRINT "SAVED":PRINT D$"RENAME GFX,GFX2":PRINT D$"LOCK GFX2":PRINT D$"DELETE GFX2"\nRUN\nCAT\n');
  console.log('-----\n' + scr.dump()); console.log('hi-res dots set:', scr.hi.reduce((a, v) => a + (v ? 1 : 0), 0));
}
