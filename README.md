# TAPE ∞

Magnetic audio tape simulated particle by particle, in the browser. A sibling of GOLD ∞ (which develops film grain by grain).
Live at **https://linglab.org/tapeinfinity/**.

Instead of a saturation curve and some filters, TAPE ∞ models the oxide: Stoner–Wohlfarth single-domain particles in cells along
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
