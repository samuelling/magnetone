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

## Assumed values

Head gaps, spacings, coating thicknesses, particle sizes and packing fractions are typical figures, not measurements. The alignment
rule (overbias at 10 kHz, 3 dB on reels and 2 dB on cassettes) and the global clump size (2) are choices. Cassette S/N comes out a
few dB below published deck specs; the relative ordering of formats is physical.

## Next

- Layer-to-layer (demagnetising) interaction; self-demagnetisation at short wavelengths; asperity noise.
- WebGPU for the cell loop; an iOS version (with the microphone off whenever the app is in the background).
- An optical soundtrack exposed and developed through GOLD ∞'s grain engine (Charles & Mitasik, SMPTE 1978).
