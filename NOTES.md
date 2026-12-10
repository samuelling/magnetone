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

## Assumed values

Head gaps, spacings, coating thicknesses, particle sizes and packing fractions are typical figures, not measurements. The alignment
rule (overbias at 10 kHz, 3 dB on reels and 2 dB on cassettes) and the global clump size (2) are choices. Cassette S/N comes out a
few dB below published deck specs; the relative ordering of formats is physical.

## Next

- Dropouts and asperity noise; print-through; layer-to-layer (demagnetising) interaction; self-demagnetisation at short wavelengths.
- Erase head and multiple generations (dub of a dub).
- WebGPU for the cell loop; an iOS version (with the microphone off whenever the app is in the background).
- An optical soundtrack exposed and developed through GOLD ∞'s grain engine (Charles & Mitasik, SMPTE 1978).
