// A BASIC listing saved to a virtual cassette as tones and loaded back.
import * as T from '../js/tape-core.js';
import * as D from '../js/data.js';
const listing = new TextEncoder().encode(D.basicListing());
const id = process.argv[2] || 'cass1', baud = process.argv[3] || 'b1200', lvl = +(process.argv[4] || 0);
const scheme = D.SCHEMES[baud], fr = D.frame(listing, 'DEMO.BAS');
// pure tones straight into the decoder (no tape): must be perfect
const tones = D.modulate(fr.stream, scheme);
const clean = D.readBack(tones, { scheme, nBlocks: fr.nBlocks, data: listing });
console.log(`${scheme.name}: ${listing.length} bytes, ${fr.nBlocks} blocks, ${(tones.length / T.FS).toFixed(1)} s of tape. No tape: ${clean.wrong} bytes wrong, blocks ${clean.blocks.join(',')}`);
const p = T.defaultParams(T.formatById(id), { layers: 4, bins: 4, levelDb: lvl });
const m = T.buildModel(p);
const t0 = Date.now();
let y = T.renderShort(p, m, tones);
y = y.map(v => v * p.outGain);
const r = D.readBack(y, { scheme, nBlocks: fr.nBlocks, data: listing });
console.log(`${id} at level ${lvl >= 0 ? '+' : ''}${lvl} dB: ${r.wrong} bytes wrong, ${r.framing} framing errors, blocks ${r.blocks.join(',')} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
