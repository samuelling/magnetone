# Magnetone

Magnetic audio tape simulated particle by particle, in the browser. A sibling of GOLD ∞ (which develops film grain by grain).
Live at **https://linglab.org/magnetone/**.

Instead of a saturation curve and some filters, Magnetone models the oxide: Stoner–Wohlfarth single-domain particles in cells along
the tape and layers through the coating, a Karlqvist record field driven by the audio plus AC bias, playback by reciprocity, the
finite number of particles (noise), the head bump, azimuth, the standard tape EQs and the transport. Sound never leaves the browser;
the microphone is on only while recording.

- `index.html`, `style.css`, `js/app.js` — the guided flow (sound in → format → level & bias → record → listen, A/B, download) and
  the advanced workshop (every parameter, measurement plots, re-alignment)
- `js/tape-core.js` — the engine (runs in Web Workers and in Node)
- `js/worker.js`, `js/render.js` — the worker pool, record/playback electronics, transport
- `js/align.js` — per-format alignment written by `validation/calibrate.mjs`
- `validation/` — the comparison with the Python prototype and the calibration scripts; see its README
- `NOTES.md` — model notes, assumptions and what's next

## The software library

Ten new programs for the tape computer, on cassettes and on its Games disk: hangman, Snake, Breakout, Lunar Lander, Life, Mandelbrot, The Tape Vault (a small adventure), Kaleidoscope, and two in machine code: Daisy Bell (58 bytes of Z80 that sing through the cassette jack, where BASIC can only buzz) and Speed (the same jobs in BASIC and machine code side by side). `USR` runs real Z80 code; `OUT 255` drives an amplifier on the cassette jack.

## A real cassette recorder

The tape computer can use a real cassette recorder on the Mac's audio jacks: CSAVE (or *Play hangman out of the Mac*) records onto a real cassette, and CLOAD loads from it through the audio input, which is open only while loading. A conditioner and a flywheel data separator stand between the input and the computer's 1977 reader, so wrong polarity, speed error, hum, hiss and dropouts that would have sunk the original port still load.

## The disk computer

A fourth view, *Disk computer*: a 1983-style 6502 home computer with two drives, a 5¼-inch one (140K) and a 3½-inch one (800K). Its BASIC is new code in the 1978 floating-point dialect (the same tokens, so saved programs are the bytes that machine kept), with 40-column text, low- and high-resolution graphics, and the 1983 disk commands (`CATALOG`, `LOAD NAME`, `SAVE NAME`, `RUN NAME`, `DELETE`, `RENAME`, `LOCK`; `FORMAT` is this machine's own). Both disks are particle-modelled and group-coded: no clock on the disk, six data bits in each eight-bit disk byte. The 5¼-inch drive finds track 0 by knocking its head against the stop; the 3½-inch drive has two heads and changes speed in five zones. Disk images (.po, .dsk, 800K .2mg) go in and out. The 5¼-inch disks live in a flip-top disk box you can flip through. It comes with hangman, a maze to carve and walk, and a few graphics demos, all new.

## The disk drive

The tape computer has a 5¼-inch single-density disk drive (35 tracks, 10 sectors of 256 bytes, FM). The disk's coating is particle-modelled like the tapes: unoriented needles, saturation recording, read back through a peak detector, data separator and CRC. Nothing is known about a track until the drive reads it, and the page shows the surface as far as it has been read. `DIR`, `LOAD`, `SAVE`, `RUN "NAME"`, `KILL`, `FREE`, `FORMAT`; magnets; .dsk images in and out.

## The tape computer

A third view, *Tape computer*: a 1977-style Z80 home computer with a separate cassette recorder. Its BASIC is new code in the 1978 16K dialect; its tapes are 500-baud pulses on particle-modelled cassettes, read back the way the original ROM did. It comes with a new hangman game on cassette. You can load a ROM dump of your own (12 KB) to run the original BASIC on an emulated Z80 ([z80-emulator](https://github.com/lkesteloot/trs80), MIT). No ROM is included.
