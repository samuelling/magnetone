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

## The tape computer

A third view, *Tape computer*: a 1977-style Z80 home computer with a separate cassette recorder. Its BASIC is new code in the 1978 16K dialect; its tapes are 500-baud pulses on particle-modelled cassettes, read back the way the original ROM did. It comes with a new hangman game on cassette. You can load a ROM dump of your own (12 KB) to run the original BASIC on an emulated Z80 ([z80-emulator](https://github.com/lkesteloot/trs80), MIT). No ROM is included.
