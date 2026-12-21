# Validation: the JS engine against the Python particle prototype

The prototype is `tools/tape/particle_tape.py` in GoldInfinityApp (branch `edges`): Stoner–Wohlfarth particles stored one by one,
recorded at the bias turning points, played back by reciprocity. `py_reference.py` runs its own `tone_test` with three head/tape
geometries; `compare.mjs` runs the JS engine (`js/tape-core.js`) with the same geometry, 4 layers × 6 angle bins, no particle noise,
no position jitter, no bias-phase pair, the prototype's playback EQ (losses made up on playback, ≤ 18 dB) and its 40 Hz low end.
Drive G = 0.25, bias B = 3 unless swept. Tones are 60 ms; the last 40 ms are analysed with a Hann window, as the prototype does.

```
python3 py_reference.py <GoldInfinityApp>/tools/tape super8 200 > py_super8.json   # also cassette, reel15
node compare.mjs
```

**Result.** Output level agrees within 0.03 dB; frequency response within 0.2 dB up to 10 kHz; the bias curves (rise, peak, treble
erasure past the peak) within 0.2 dB; the no-bias dead zone is the same; THD agrees at medium and high drive.

**Two expected differences.**

- *THD at low drive.* The prototype's particles are a finite set of switching-field quantiles, so its magnetisation is a staircase
  and small signals pick up quantisation distortion. The JS engine integrates the exact switching-field distribution. Raising the
  prototype's particle count makes its low-drive THD converge towards the JS value (Super 8 geometry, drive 0.1):
  50 particles/bin 9.1 %, 200: 2.3 %, 800: 0.69 %, 3200: 0.32 % → JS 0.09 % (`py_convergence.py`).
- *Super 8 at 12 kHz* (0.9 dB): with 60 kHz bias and one point per 48 kHz sample, the residual bias left on the tape aliases to
  exactly 12 kHz in the prototype and adds to the measured tone. The JS engine (in the app) records each cell as a pair half a bias
  wavelength apart, which cancels that residue; `spur.mjs` shows the spur (e.g. 4 kHz for 100 kHz bias) and its removal.

The engine is also about 30× faster at the same settings, and needs no particle storage: within a stratum (cell, layer, easy-axis
angle) all particles see the same field, so the state is a Preisach staircase in switching field. Read backwards, the last step to
reach each particle sets it, so a running maximum of the reach and the switching-field CDF give the exact magnetisation.

### Super 8 stripe geometry

| | Python (200 particles/bin) | JS (exact population) |
|---|---|---|
| 1 kHz output, drive 0.2 | 0.1090 | 0.1086 |
| response 250 Hz re 1 kHz | -0.59 dB | -0.55 dB |
| response 2 kHz re 1 kHz | 0.37 dB | 0.38 dB |
| response 5 kHz re 1 kHz | -0.38 dB | -0.40 dB |
| response 8 kHz re 1 kHz | -5.20 dB | -5.39 dB |
| response 10 kHz re 1 kHz | -10.96 dB | -10.93 dB |
| response 12 kHz re 1 kHz | -10.69 dB | -11.56 dB |
| bias 1: 1 kHz / 10 kHz (dB re 1 kHz peak) | -12.1 / -13.9 | -11.9 / -13.9 |
| bias 2: 1 kHz / 10 kHz (dB re 1 kHz peak) | -5.2 / -10.1 | -5.0 / -10.0 |
| bias 3: 1 kHz / 10 kHz (dB re 1 kHz peak) | -2.6 / -13.3 | -2.5 / -13.3 |
| bias 4: 1 kHz / 10 kHz (dB re 1 kHz peak) | -1.0 / -17.2 | -0.9 / -17.0 |
| bias 6: 1 kHz / 10 kHz (dB re 1 kHz peak) | 0.0 / -24.3 | 0.0 / -24.6 |
| THD at drive 0.1 | 2.28 % | 0.09 % |
| THD at drive 0.4 | 2.00 % | 1.52 % |
| THD at drive 0.7 | 4.22 % | 4.11 % |
| THD at drive 1.4 | 12.92 % | 12.98 % |
| run time | 29 s | 0.9 s |

### Cassette geometry

| | Python (200 particles/bin) | JS (exact population) |
|---|---|---|
| 1 kHz output, drive 0.2 | 0.3608 | 0.3607 |
| response 250 Hz re 1 kHz | 0.07 dB | 0.09 dB |
| response 2 kHz re 1 kHz | -0.56 dB | -0.58 dB |
| response 5 kHz re 1 kHz | -4.24 dB | -4.36 dB |
| response 8 kHz re 1 kHz | -9.26 dB | -9.18 dB |
| response 10 kHz re 1 kHz | -15.10 dB | -15.14 dB |
| response 12 kHz re 1 kHz | -21.54 dB | -21.65 dB |
| bias 1: 1 kHz / 10 kHz (dB re 1 kHz peak) | -9.0 / -9.1 | -9.0 / -9.1 |
| bias 2: 1 kHz / 10 kHz (dB re 1 kHz peak) | -3.1 / -9.3 | -3.1 / -9.4 |
| bias 3: 1 kHz / 10 kHz (dB re 1 kHz peak) | -0.8 / -15.1 | -0.8 / -15.1 |
| bias 4: 1 kHz / 10 kHz (dB re 1 kHz peak) | 0.0 / -20.2 | 0.0 / -20.5 |
| bias 6: 1 kHz / 10 kHz (dB re 1 kHz peak) | -1.0 / -52.0 | -1.0 / -48.6 |
| THD at drive 0.1 | 1.43 % | 1.00 % |
| THD at drive 0.4 | 6.34 % | 6.12 % |
| THD at drive 0.7 | 15.75 % | 15.67 % |
| THD at drive 1.4 | 26.69 % | 26.77 % |
| run time | 66 s | 2.2 s |

### 15 ips reel geometry

| | Python (200 particles/bin) | JS (exact population) |
|---|---|---|
| 1 kHz output, drive 0.2 | 0.2827 | 0.2822 |
| response 250 Hz re 1 kHz | 0.18 dB | 0.20 dB |
| response 2 kHz re 1 kHz | -0.36 dB | -0.38 dB |
| response 5 kHz re 1 kHz | -2.16 dB | -2.15 dB |
| response 8 kHz re 1 kHz | -4.64 dB | -4.74 dB |
| response 10 kHz re 1 kHz | -6.94 dB | -6.81 dB |
| response 12 kHz re 1 kHz | -8.71 dB | -9.12 dB |
| bias 1: 1 kHz / 10 kHz (dB re 1 kHz peak) | -5.1 / -4.4 | -5.1 / -4.4 |
| bias 2: 1 kHz / 10 kHz (dB re 1 kHz peak) | -0.4 / -4.3 | -0.4 / -4.2 |
| bias 3: 1 kHz / 10 kHz (dB re 1 kHz peak) | -0.4 / -7.1 | -0.4 / -7.0 |
| bias 4: 1 kHz / 10 kHz (dB re 1 kHz peak) | -1.9 / -10.3 | -1.9 / -10.1 |
| bias 6: 1 kHz / 10 kHz (dB re 1 kHz peak) | -5.5 / -16.2 | -5.4 / -16.0 |
| THD at drive 0.1 | 1.61 % | 0.14 % |
| THD at drive 0.4 | 2.47 % | 2.44 % |
| THD at drive 0.7 | 9.59 % | 9.46 % |
| THD at drive 1.4 | 22.41 % | 22.50 % |
| run time | 40 s | 1.2 s |


## Other checks

- `strata.mjs`: layers × angle bins convergence. 8 × 8 is within 0.1 dB of 16 × 12 up to 10 kHz (default “Fine”); 4 × 4 is the “Draft”.
- `calibrate.mjs`: aligns every format (bias by the overbias method at 10 kHz, record treble EQ for flat response, drive so a −6 dBFS
  sine reaches MOL at 3 % THD) and writes `js/align.js`. It also prints S/N. Noise comes from the particle count (size, packing,
  coating, track width) with no per-format noise knob. Unweighted / A-weighted S/N re MOL comes out as: cassette I 41 / 44.5,
  II 46 / 50, IV 51 / 55, 3¾ ips 52 / 56, 7½ ips 55 / 59, 15 ips 68 / 73 dB.

- `tapetest.mjs`: the persistent tape. A fresh take equals the single-pass engine; recording over without erasing leaves a ghost; erase-head strength sweep; thermally unstable fraction on the shelf.
- `printtest.mjs`: print-through level (pre-echo of a 1 kHz burst one wrap away) after a day, a year, 10 years and in a hot attic.
- `lifetest.mjs`: shelf time as a pass in the history (matches the quick version; survives re-recording elsewhere) and a flaw under the record head (a lasting dip only there, by frequency, with the record field recomputed at the greater distance).
- `datatest.mjs`, `apppath.mjs`: data saved as tones and loaded back (straight engine; the app's own Tape path).
- `magnettest.mjs`: the closed-form block field against a dipole sum. `magnettape.mjs`: magnets against a recorded cassette, Type I and IV.
- `datalife.mjs`: a saved picture through magnets, shelf and wear.
- `basictest.mjs`: the tape computer's BASIC, headless (typing, running, printing, errors).
- `pulsetape.mjs`: the hangman program as 500-baud pulses through a particle cassette, read back at each volume setting.
- `disktest.mjs`: the disk drive, headless. `files`: a disk laid down from sectors, then DIR, LOAD, SAVE, overwrite, KILL through the particle engine and the read chain. `format`: a brand-new disk formatted by the drive, flaws included, then used. `magnet`: magnets set on the jacket, and how many sectors survive.
- `usrtest.mjs`: machine code from the tape BASIC (USR on the Z80 emulator), with the cassette port's output collected so a program's tones can be read back.
- `realtape.mjs`: a simulated real cassette deck between CSAVE and CLOAD (band limits, speed, wow, hiss, hum, dropouts, level, polarity); loads hangman through the audio-input conditioner, with and without the data separator. An argument sets the random deck's seed.
- `gcrtest.mjs`: the disk computer's two disks. No argument: a formatted track of each, written and read back through the particle engine (sectors recovered, pulse heights, outer to inner). `files525`, `files35`: catalog, load, save, rename, lock, delete through each drive. `format525`, `format35`: a brand-new disk formatted by the drive, then used. `magnet`: magnets against both disks.
- `basic2test.mjs`: the disk computer's BASIC, headless (expressions, loops, errors, INPUT, graphics, disk commands from the keyboard and from a program).
- `deeptest.mjs`: the deep model (3-D axes, interacting particles, the coating's own field): limits, convergence, LLG against the astroid, thermal LLG against Néel–Brown, discrete particles against the population formula.
- `calibrate_deep.mjs`: the deep model's alignment per format (writes `align_deep_<format>.json`, collected into `js/align-deep.js`).
