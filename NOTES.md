# Notes

## The model (js/tape-core.js)

- Cells along the tape, one per audio sample (V / 48 kHz long), × layers through the coating × easy-axis angle bins (stratified
  quantiles of a normal tilt spread). Switching field log-normal. Astroid: a particle switches when |I|·S(θ, x, y) ≥ hk and takes
  the sign of the field along its axis.
- Record field: Karlqvist deep-gap head (gap, spacing, depth), audio + AC bias, evaluated at the bias turning points only.
- Exact infinite population per stratum: walk the cell's turning points backwards keeping the running maximum reach; each new
  maximum fixes the particles between the old and new reach (weight = hk CDF difference, sign = that step's). Stop when the reach
  passes the top of the hk distribution, or when nothing ahead (prefix max of |I| × suffix max of the field table) can beat it.
  Equivalent to the forward Preisach stack (pop ≤, push, merge equal signs), and cheaper.
- Bias-phase pair: each cell is recorded at two positions half a bias wavelength apart and averaged. The residual bias pattern
  changes sign over half a bias wavelength, so it cancels; otherwise one-point-per-sample sampling aliases it into the audio band
  (|fBias − k·48 kHz|: 4 kHz for 100 kHz bias). Optional random position within the cell (jitter).
- Noise: N particles per stratum from particle volume, packing fraction, track width, cell length and layer thickness, divided by
  the clump size. Variance per stratum ((1 − m²) + κ·m²) / N_eff: binomial sampling of the particle states plus a modulation term
  that grows with magnetisation.
- Playback by reciprocity: each layer through exp(−k·depth), the playback gap (sinc), minus a "wide gap" the length of the head
  (pole ends), so long wavelengths read zero and the head bump appears; azimuth loss sinc(w·tan α / λ). Remanence scales output.
- Loss make-up on the record side (real decks: playback corrects only its own gap; thickness and recording losses are made up by
  the record EQ, costing high-frequency headroom rather than adding noise). The prototype's playback-side make-up is kept for the
  Super 8 stripe and as an option. Making it up on playback lifts the deep layers' noise by up to 18 dB.
- Equalisation: IEC/NAB time constants as an exact pre/de-emphasis pair (treble shelf capped at 30×, bass at 10×); camera shelf for
  Super 8. Record EQ treble boost: a broad peak (Q 0.5) set during alignment.
- Transport: wow + flutter + low-passed random speed deviation at the format's weighted rms, applied by cubic resampling.

## The persistent tape (js/tape.js, recordTape in js/tape-core.js)

- A tape is its history of passes per track: erase-head passes, record passes (with the exact head current, bias and bias
  phase), bulk erasures. Reading a place on the tape walks that history newest → oldest with one running maximum per
  stratum: the last step to reach a particle sets it. An erase pass demagnetises everything up to its reach (its largest
  astroid reach on that stratum, from a wide-gap Karlqvist field); a saturating erase ends the walk. Untouched particles keep
  the factory bulk-erased state. A fresh take matches the single-pass engine exactly (`validation/tapetest.mjs`).
- Emerges: recording without erasing leaves the old take about 33 dB down (cassette, aligned bias); a worn erase head at 0.8×
  the median switching field leaves −42 dB, at 0.5× −7.5 dB; a healthy one erases completely. Punch in/out edges come from
  the bias running only while the pass runs.
- Per-place constants: the position within each cell and the density (modulation) part of the noise are hashed from the cell
  and the tape's seed; the binomial part is redrawn when a pass rewrites the cell.
- Shelf: the fraction of particles whose energy barrier (KV/kT log-normal, median 70, σ 0.45, scaled by 293 K / T) is crossed
  within the storage time (attempt rate 1e9 /s) forget their state and follow the field of the neighbouring wraps through the
  base: (1 − e^(−k·coating))·e^(−k·base). Pre-/post-echo one wrap away (reel geometry), louder pre-echo when stored rewound.
  Calibrated so 15 ips print-through is about −55 dB after a day at room temperature (−48.6 dB after a year); cassette's thin base
  is worse (`validation/printtest.mjs`). Shelf time is a pass in the history: the active fraction (a random subset, independent
  of switching field) and the neighbouring wraps' field at that moment. In the backward walk it claims its fraction of the
  particles no newer pass reached and weights everything older by (1 − fraction), so a later recording rewrites only what
  its bias reaches and the shelf life stays everywhere else, including the deep layers under an overdub without erasing.
  Shelving updates the read-out at once (the same thing, linear when it is the newest pass); history and quick versions agree
  to 0.6 dB (`validation/lifetest.mjs`).
- Wear: flaws at fixed places (Poisson along the tape; length and extra spacing log-normal), more with plays, each a spacing
  loss e^(−k·d) while it passes the playback head. Generated so that more wear only adds flaws.
- Flaws during recording: the flaws on the tape when a take is made, plus dust passing the head during that take, lift the
  tape off the record head. The tape rides up over a flaw and settles back (a half-sine lift across it), and at each cell the
  record field is recomputed at that greater distance: Karlqvist again, every layer d further from the gap, with its own
  astroid tables (cached per worker at spacings 1.4× apart, interpolated in log spacing: within 0.1 dB of 1.03× steps).
  Because the bias weakens and spreads along with the signal, a 1 µm flaw costs about 3.7 dB at 500 Hz, 2.8 dB at 2 kHz and
  about 2 dB at 5–8 kHz on cassette: the spot is effectively under-biased, which brightens it relative to the lows. Spacing at the record head is far gentler than at the playback head, where the same flaw
  is a full e^(−k·d) dropout. (An earlier version scaled the field by its strength at the gap centre and overstated the loss
  as about 7 dB.)
- Generations: dub the tape's output onto a fresh tape; A/B still compares with the first sound.

## Data on cassette (js/data.js)

- Bytes as FSK tones, as home computers did: 1200 Hz = 0, 2400 Hz = 1, at 300 baud (Kansas City standard) or 1200 baud;
  start bit, 8 data bits LSB first, 2 stop bits; a 1.5 s leader. The file goes in numbered 256-byte blocks, each with two
  sync bytes, STX, block number, length and a CRC-16 (CCITT), so a damaged load resynchronises and reports which blocks failed.
- Read back as the hardware did: band-limit, zero crossings with hysteresis, half-cycles called long (0) or short (1),
  a UART sampling the middle of each bit. A mono player sums the tracks.
- Round trips are clean on a fresh cassette, even 12 dB too hot (`validation/datatest.mjs`, `apppath.mjs`).

## Magnets (js/magnet.js)

- Field of a uniformly magnetised block in closed form (surface charge on its pole faces; matches a 40³ dipole sum to
  0.1 %, `validation/magnettest.mjs`); real magnets are sums of blocks: a fridge sheet's alternating 2 mm stripes, a
  speaker's ferrite ring, neodymium blocks, a weakly magnetised screwdriver tip.
- The tape's path through the field follows the wound pack (radius and angle along the take; tracks at their heights across
  the tape; the shell or flange between magnet and tape). The field (along, through, across the tape, in units of a ferric
  median switching field of 40 kA/m) acts on every particle through its 3-D astroid, as a pass in the tape's history: set
  down and lifted off (one step) or waved past (24 positions).
- Emerges (`validation/magnettape.mjs`): a fridge magnet on a cassette shell does nothing (0.7 kA/m at the tape); a speaker
  magnet on the shell wipes most of a Type I take; a small neodymium magnet wipes a patch on contact and nothing at 1 cm;
  metal tape (3× the switching field) loses at most a few dB where ferric is erased.
- Wow and flutter are one capstan's: the same speed deviation for every track (an earlier version gave each track its own,
  which smeared stereo and broke mono data loads by cancelling the tones).

## The tape computer (js/machine/)

- A 1977 Z80 home computer with 16 KB, a 64 × 16 screen (6 × 12 dot cells, 2 × 3 block graphics, 7-bit video memory so
  bit 6 follows bits 5 and 7), a keyboard matrix at 3800h, and a cassette port at FFh.
- Its BASIC (`basic.js`) is new code in the 1978 16K-ROM dialect: the same token values, so CSAVEd programs are
  byte-for-byte what that machine kept in memory from 42E9h (links, line numbers, crunched keywords, `'` as `:REM'`, ELSE as
  `:ELSE`); the same two-letter error codes; number printing to six significant digits; disk-only keywords answer ?L3.
  About 1,500 statements a second, near the original's pace.
- Tape format (`cassette.js`): every 2 ms bit cell opens with a clock pulse; a 1 adds a pulse 1 ms later. A pulse is the port
  high for 128 µs, low for 128 µs. A file is 256 zero bytes, A5, then (for BASIC) D3 D3 D3, a one-letter name, and the
  program image ending 00 00 00. Reading copies the ROM's method: a comparator sets a latch on a rising edge above a
  threshold; after a clock pulse the reader clears the latch at 0.47 ms and samples it at 1.34 ms.
- The recorder: hum (60 Hz and its second harmonic), a 150 Hz – 7 kHz amplifier, a soft-clipping output stage, then the
  volume knob (about 4 dB a step). The record side has no automatic level (it flattened sparse pulses too far).
- What comes out of the physics: the played-back pulse is a sharpened doublet with ringing (record pre-emphasis, the
  head's gap and the playback EQ). Too low a volume misses pulses; too high, and the ringing after a data pulse and the hum
  cross the threshold after the read point and count as a clock pulse, and the rest of the load is garbage. On a fresh
  Type I cassette the hangman file loads from about 4 to 7 on the knob (`validation/pulsetape.mjs`).
- A ROM you own can run instead (on the MIT-licensed z80-emulator core, `vendor/z80.js`): the ROM sees the same keyboard
  matrix, video memory and cassette latch, and drives the recorder's motor through bit 2 of port FFh. No ROM ships here.
- Cassettes are particle tapes (Type I, 1⅞ ips) written at draft depth (4 × 4 strata); the hangman program is original,
  written for this machine.

## The deep model (depth: 'deep'; js/tape-core.js, checks in js/spin.js)

An optional, much slower particle model (a workshop setting). The fast model stays the default.

- **Easy axes in 3-D.** A polar tilt from the tape's length (Rayleigh, from the tilt spread) and an azimuth around it. The
  astroid is symmetric about the axis, so a field acts through its component along the axis and the rest of its length. The
  layers' perpendicular magnetisation is kept and read by the ring head through the Hilbert pair of its longitudinal response.
- **Particles feel their neighbours.** Each particle sits in a steady random field h′ along its axis (normal, 0.2 × the median
  switching field): Preisach's interaction field. A + step of reach S sets it if S ≥ hk − h′, a − step if S ≥ hk + h′. Walking
  back with the largest + reach A and − reach B, the unset share U(A, B) of a log-normal hk × normal h′ population is
  tabulated, so the interacting population is still walked exactly as one stratum. This is what gives a finite response to
  a steady field (anhysteretic susceptibility); without it the curve is a cliff. Sensitivity drops about 13 dB, and the
  signal current at MOL comes out 14–19 dB below the bias on cassettes, near real decks.
- **The coating's own field.** The magnetised coating is a grid of uniformly magnetised rectangles; the field at each cell
  and layer from all the others is exact in 2-D (edge charges), with the head's soft poles mirroring it while recording
  (image 0.9) and no head at rest. It is added to the head's field at every bias turning point, so the recorded pattern must be
  consistent with the field it makes: M = F(u·K·M). Solved by quasi-Newton steps: two extra walks measure each cell's
  susceptibility to a steady field along and through the tape, BiCGSTAB inverts (I − χ·u·K) with the kernel applied by FFT,
  and each step's residual is fed back (1 → 0.26 → 0.03 → 0.016 → 0.008). The perpendicular part's field is taken from the
  first walk (its own loop is left open). The field at rest acts as the newest step.
- What comes out (cassette, `validation/deeptest.mjs`): the coating's own field costs 3 dB at 300 Hz, 5 dB at 1 kHz, 13 dB at
  6 kHz and 18 dB at 12 kHz (self-demagnetisation grows as the wavelength approaches the coating thickness); without the
  head's mirror it would be 8, 12, 24 and 28 dB. Each format has its own deep alignment (`js/align-deep.js`, from
  `validation/calibrate_deep.mjs`): lower bias on the reels, much more record treble boost (38–48 dB peak), so treble
  saturates earlier than in the fast model.
- **Not settled.** How much of this short-wavelength loss real decks show is uncertain: the model treats the tape still under
  the bias as carrying its eventual magnetisation (two-sided field), and takes the neighbours' field along the axis with unit
  weight. With the neighbours' field added as a true vector, discrete particles respond up to 0.12 less (of saturation). The
  workshop has knobs for the neighbours' spread, the own field's strength and the head's mirror.
- Cost: about six walks per stretch of tape plus the solve; roughly 50 times the fast model.

### Checks against more literal physics (workshop panels)

- **Landau–Lifshitz–Gilbert.** One particle's moment integrated in time (Heun, renormalised; damping 0.5): a slowly raised
  field flips it within 0.015 × the anisotropy field of the astroid at 13 angles. With a 0.11 ns rise and damping 0.05 it flips
  early by precession (0.41 against 0.50 at 45°). A moment precesses in about 0.1 ns and a cassette cell takes 0.25 ms to pass
  the head, so LLG through a real recording would need about 10⁹ steps per particle per sample: it is a check, not the engine.
- **Heat and time.** The same equation with Brown's thermal field (KV/kT = 70): the field that flips half of 20 runs falls
  with duration as Néel–Brown predicts (0.592 / 0.574, 0.536 / 0.531, 0.505 / 0.502 at 2 ns, 22 ns, 170 ns), the law the
  shelf model uses out to years.
- **Discrete particles.** 3,000 particles with their own switching field, 3-D axis, neighbours' field and barrier, taken
  forwards through the bias turning points with a steady field: within 0.02 of the population formula (sampling noise), and
  within 0.02 with Néel–Brown hops over the barrier at the bias half-cycle's duration.

## The software library (programs/*.bas)

- All new, written for the tape computer's 1978 BASIC: hangman, Snake, Breakout, Lunar Lander, Life, Mandelbrot, The
  Tape Vault (an adventure), Daisy Bell and Speed (machine code), Kaleidoscope. Each card on the page records it onto a
  cassette under its letter (`CLOAD"S"`); all are on the Games disk; the real-recorder panel plays any one, or all of
  them three seconds apart (a compilation tape), out of the Mac.
- The period tricks they use: the screen as the data structure (Snake PEEKs video memory for collisions); graphics
  drawn by PRINTing strings of graphics characters rather than SETting blocks (Breakout's bricks and paddle); two boards
  in one array, column sums and a rule table (Life: about 3.5 s a generation at 1×, 0.9 s at 4×); symmetry and the
  cardioid/bulb test (Mandelbrot: 102 s at 1×); a two-word parser reading three letters a word (Vault).
- Sound: OUT 255 sets the cassette jack's level, as on the original, and an amplifier on the jack plays it (the *Amp*
  button, on by default). From BASIC that is a buzz at whatever rate the loop runs.
- Machine code: `USR` runs Z80 code on the same emulator as ROM mode, from the address in 16526–16527, the period's
  convention. CALL 0A7FH fetches the argument into HL and JP 0A9AH hands HL back, as the ROM did; a plain RET returns the
  argument. A routine longer than about 11 ms pauses the program; the statement runs again when the code returns, so
  `X=USR(0)` on its own is the safe form. The cassette port's changes are timed in T-states, so pitches are exact: Daisy
  Bell's 58 bytes play every note within 4 cents (G5 at 782 Hz against 784), read back off the page's own amplifier.
- Speed: filling the screen takes 1.4 s in BASIC and 12 ms in machine code; one frame of the wave pattern takes about
  1.5 s in BASIC and 44 ms in machine code.
- The interpreter runs 1,500 statements a second at 1×. That is a modelling choice, not a measurement of the 1978 ROM
  (which varied a great deal with the statement); the Z80 runs at its true 1.774 MHz.

## A real cassette recorder (js/machine/linein.js)

- With *Use a real recorder* on, the tape computer's CSAVE plays its pulses out of the browser's audio output, and CLOAD
  listens to an audio input (opened only for the load, or for a level test, and closed when the page goes to the
  background). *Play hangman out of the Mac* plays the hangman file without loading it first; it can also be downloaded
  as a WAV.
- Into the computer, the sound goes through a conditioner (band-pass 400 Hz to 6 kHz, two poles each side; full-wave
  rectified so polarity does not matter; scaled by the highest point of the last 5 ms so the trigger level follows the
  tape) and then a data separator: it locks onto the leader, follows the clock pulse every bit cell like a flywheel, puts
  back a clock lost in a dropout, and counts a data pulse if it lands mid-cell at least half as high as the clocks around
  it. The computer's own reader (the 1977 timing windows) then reads clean pulses. *Bare port* skips the separator.
- `validation/realtape.mjs` puts a simulated deck between the two (band limits, speed error, wow and flutter, hiss, hum,
  dropouts, level, polarity, tape saturation) and loads the 51-second hangman file. With the separator, every byte
  loads for: a decent deck; polarity inverted; 3 % fast; 4 % slow with heavy wow; pulses at −34 dBFS; a clipping input;
  a 2.5 kHz top end; hiss 30 and 20 dB under the pulses; hum a third of a pulse; a dropout every two seconds; a cheap
  portable (150 Hz to 6 kHz, 2 % fast, inverted). Three dropouts a second costs 1 to 4 bytes; hiss 12 dB under the
  pulses fails. The bare port fails every dropout case (one lost clock shifts every bit after it). Same results with
  three different random decks.
- In the browser, a recording of a simulated portable deck fed through Web Audio into the page loaded hangman with every
  byte right. Chrome's fake microphone in the headless test box dropped about 0.4 s of samples over 52 s (under CPU
  load), and a load cannot survive missing samples: bits are simply gone. Not yet tried with a real recorder and a real
  audio interface.

## The disk drive (js/disk-core.js, js/machine/floppy.js, js/machine/dos.js)

- A 5¼-inch single-sided, single-density drive for the tape computer: 35 tracks at 48 to the inch, 10 sectors of 256
  bytes, FM at 125 kbit/s, 300 rpm. A track is 400,000 cells of 0.5 µs (0.90 µm of travel on the outer track, 0.62 µm on
  the inner one); a bit cell is 16 of them.
- The coating is the tape engine's particles with two differences. The needles lie in the plane with no preferred
  direction (a disk has to read the same all the way round), so angle bins cover the half circle. And there is no bias:
  the write current is a square wave, full one way or full the other, which is what you can do when all you need back is
  where the reversals are.
- Writing (`renderM`): between reversals the head current is steady, so a particle's history under one pass is a short
  list of steady fields. For each stretch the engine needs the largest field along the particle's axis the particle saw
  before leaving, and takes it from a range-maximum table over the head field instead of walking samples. The current
  takes 0.3 µs to turn round, entered as a few steps. As with tape, a track is kept as its passes (each sector write, each
  format, each magnet) and read back newest pass first.
- Reading (`renderE`, `detectPulses`, `separate`): the head voltage by reciprocity, the preamp's noise, a 350 kHz low-pass,
  a peak detector with a threshold, then an FM data separator working from the intervals between pulses (short-short for a
  1, long for a 0) and following the disk's speed. Address marks are the usual FM bytes with missing clocks (FE with clock
  C7 before a sector's header, FB before its data); headers and data carry a CRC-16.
- What comes out of the physics: the inner tracks pack the same bits into 69 % of the length, so their pulses crowd and
  the short-interval signal drops to 0.78 of the long-interval one on track 34, against 0.92 on track 0. Write current
  three times the particles' median switching field saturates the whole 2.5 µm coating. Single density is forgiving of flaws: the shortest
  wavelength on the disk is 14 µm or more, so a speck lifting the head 2 µm costs nothing; one lifting it 4 µm costs a
  sector its CRC, and FORMAT locks that track out. Disks get about one flaw in three disks, 1.5 to 6 µm high.
- The drive (`floppy.js`): motor spin-up (0.5 s), 40 ms a step, 15 ms to settle, the disk's angle from the computer's
  clock, so a sector read waits for the sector to come round. A sector is written the way the controller did it: find the
  header, wait 11 byte times, then switch the write current on for exactly the data field. Nothing on a track is computed
  until the drive reads it; the picture of the surface is what has been read so far.
- The filing system (`dos.js`) keeps the 1978 disk layout: the directory on track 17 (a granule map, a hash table of
  names, then 32-byte entries), files in granules of five sectors, extents in the entry. A .dsk image (35 × 10 × 256
  bytes, track by track) written to a disk here, or read off one, is in that layout. Directory sectors carry the old
  "deleted data" mark, as that system's did.
- BASIC gains `SAVE "NAME/EXT"` (`,A` for text), `LOAD` (`,R` to run), `RUN "NAME"`, `KILL`, and the words `DIR`, `FREE`
  and `FORMAT` (also as `CMD"DIR"`). Tokenised files start with FFh. The drive works with the built-in BASIC only; a ROM
  you load still sees only the cassette port.
- Magnets (`Disk.addMagnet`): the same block-magnet fields as for tape, at the coating 0.4 mm under the jacket's face,
  projected along each track. Measured here (`validation/disktest.mjs magnet`, sectors lost of 40 on four tracks): fridge
  magnet on the jacket 10, 2 mm off 0; small neodymium on the jacket 8, 10 mm off 2, 25 mm off 0; speaker magnet on the
  jacket 16, 30 mm off 0; magnetised screwdriver 0.
- Not modelled: the track's edges. Each track is one line of particles as wide as the head, so there is no fringe
  writing, no head slightly off-track, no tunnel erase, and writing over old data leaves no trace of it (measured residue
  below −60 dB), where a real drive leaves −30 dB or so. No wear, no dust under the head, no speed drift with temperature.

## The disk computer (js/dm/)

- A 1983-style 6502 home computer with a 5¼-inch drive in slot 6 and a 3½-inch drive in slot 5.
- BASIC (`basic2.js`) is new code in the 1978 floating-point dialect: the same one-byte tokens, so a saved program is the
  bytes that machine kept from 0801h; keywords are found anywhere in a line, so a variable cannot contain one; two
  significant letters in a name; nine-digit numbers printed that machine's way; its error messages; ONERR GOTO and
  RESUME; GR, PLOT, HLIN, VLIN, SCRN, HGR, HGR2, HPLOT; the usual PEEKs, POKEs and CALLs for the keyboard latch, the
  speaker, the cursor and clearing. Not there: machine code (any other CALL does nothing), shape tables, the cassette
  commands, and high-resolution colour by column (a dot here is whatever colour it was plotted in).
- Disk commands are the 1983 system's: CATALOG, PREFIX, LOAD, SAVE, RUN name, DELETE, RENAME, LOCK, UNLOCK, with `,S6` or
  `,S5` to pick the drive, and from a program as a PRINT line starting with CHR$(4). FORMAT is this machine's own. A
  program called STARTUP runs when the computer is reset.
- The filing system (`volume.js`) is that system's block layout: a volume directory from block 2, a free-block map, files
  as one block (seedling) or an index block and its data (sapling); tree files can be read. No subdirectories. A 5¼-inch
  block is two sectors, in that system's interleave. Images go in and out as .po (block order); .dsk in the older sector
  order is recognised going in.
- Recording (`gcr.js`): group code. A bit cell (eight engine cells) holds a reversal or not; no more than two empty cells
  in a row; a disk byte starts with a 1 and the reader frames bytes by shifting until its top bit is set; ten-bit sync
  bytes bring a reader into step. Six data bits to a disk byte.
- 5¼-inch, 140K: the single-density disk's coating, tracks and speed; 4 µs bit cells; 16 sectors of 256 bytes, each an
  address field (4-and-4 coded, never rewritten) and a data field (342 six-bit values and a checksum). A track uses
  49,504 of its 50,000 bit cells. Pulse heights come out 0.96 on track 0, 0.76 on 17, 0.59 on 34.
- 3½-inch, 800K: 80 tracks a side at 135 to the inch, two sides (the upper side's tracks 1.5 mm nearer the centre), a
  650 Oe oxide 1.9 µm thick under a 1.2 µm gap, 2 µs bit cells. Five speed zones of 16 tracks (395, 429, 472, 526,
  588 rpm; 12 down to 8 sectors of 512 bytes), which keeps the shortest spacing between reversals near 3 µm everywhere:
  pulse heights 1.00 outermost, 0.82 innermost. The sector coding follows the period scheme's structure (the same 64
  disk bytes, 12 tag bytes, three running checksums that feed one another) but has not been checked byte for byte
  against a real drive, so flux written here is for this drive only.
- The drives (`gdrive.js`): the 5¼-inch one has no track-0 sensor (forty steps outward against the stop before the first
  read, and again after two failed reads) and no index hole (a format starts wherever the head is, so sectors on
  neighbouring tracks do not line up; it shows in the picture). The 3½-inch one steps faster, switches heads in no
  time, and waits 150 ms for the motor when it crosses a zone. Measured: formatting a new 5¼-inch disk takes 20 s of
  drive time; loading the 3,100-byte test program takes 0.5 s from the 3½-inch disk.
- Magnets (`validation/gcrtest.mjs magnet`; sectors lost on three tracks, or three tracks a side): a fridge magnet on the
  cover costs the 5¼-inch disk 12 of 48 sectors and the 3½-inch disk none (its shell keeps the magnet 1.4 mm off, where
  the striped field is down to 13 kA/m against particles that switch at 52). Small neodymium on the cover: 6 of 48 and
  12 of 60; 10 mm off: 3 and 0. Speaker magnet on the cover: 18 of 48 and 32 of 60. Magnetised screwdriver: none.
- The 5¼-inch disks are kept in a flip-top box (`diskbox.js`, CSS 3-D): the disks in front of the one you are looking at
  lean forward, the rest lean back. A disk is one object for the whole session, so what is saved on it is still there
  when it comes back out of the box; nothing is kept across a reload. One disk in the box has had a speaker magnet set
  on it 4 mm above the jacket (211 of its 560 sectors unreadable, the directory among them).
- Programs on the disks (all new): hangman; a maze (a depth-first carve of 22 × 12 cells drawn in high resolution as it
  goes, then walked with I, J, K, M); kaleidoscope, moiré, spiral, bounce. BASIC runs about 1,400 statements a second.
- Not modelled: half tracks (the stepper moves whole tracks), the edges of a track, write precompensation, the
  5¼-inch drive's analogue read amplifier in any detail (it shares the single-density drive's peak detector).

## Assumed values

Head gaps, spacings, coating thicknesses, particle sizes and packing fractions are typical figures, not measurements. The alignment
rule (overbias at 10 kHz, 3 dB on reels and 2 dB on cassettes) and the global clump size (2) are choices. Cassette S/N comes out a
few dB below published deck specs; the relative ordering of formats is physical.

## Next

- Layer-to-layer (demagnetising) interaction; self-demagnetisation at short wavelengths; asperity noise.
- WebGPU for the cell loop; an iOS version (with the microphone off whenever the app is in the background).
- An optical soundtrack exposed and developed through GOLD ∞'s grain engine (Charles & Mitasik, SMPTE 1978).
