"""Reference numbers from the Python particle prototype (GoldInfinityApp, branch edges, tools/tape).
Usage: python3 py_reference.py <path to tools/tape> <format> <per_bin> > out.json
Runs the prototype's own record() + playback() (tone_test) with the format's head/tape geometry.
"""
import sys, json, time
sys.path.insert(0, sys.argv[1])
import particle_tape as pt
import numpy as np

FMT = {
  'super8':   dict(V=0.0761, G_REC=2e-6, D_REC=0.3e-6, G_PB=1.2e-6, D_PB=1.0e-6, THICK=8e-6,  F_BIAS=60e3,  ZONE=12e-6),
  'cassette': dict(V=0.0476, G_REC=2e-6, D_REC=0.3e-6, G_PB=1.0e-6, D_PB=0.3e-6, THICK=5e-6,  F_BIAS=105e3, ZONE=15.75e-6),
  'reel15':   dict(V=0.381,  G_REC=8e-6, D_REC=0.2e-6, G_PB=3.0e-6, D_PB=0.3e-6, THICK=12e-6, F_BIAS=150e3, ZONE=40.5e-6),
}
fmt, per_bin = sys.argv[2], int(sys.argv[3])
for k, v in FMT[fmt].items(): setattr(pt, k, v)
pop = pt.Population(4, 6, per_bin, random=False)
G, B = 0.25, 3.0
out = dict(format=fmt, per_bin=per_bin, layers=4, bins=6, G=G, B=B)
t0 = time.time()
def tt(g, b, f, amp): h, thd = pt.tone_test(g, b, pop, f0=f, amp=amp); return [float(h), float(thd)]
out['response'] = {str(f): tt(G, B, f, 0.2) for f in [250, 1000, 2000, 5000, 8000, 10000, 12000]}
out['bias'] = {str(b): {'1000': tt(G, b, 1000, 0.3), '10000': tt(G, b, 10000, 0.3)} for b in [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6]}
out['thd'] = {str(a): tt(G, B, 1000, a) for a in [0.1, 0.2, 0.4, 0.7, 1.0, 1.4, 2.0]}
out['nobias'] = {str(a): tt(6 * G, 0.0, 1000, a) for a in [0.05, 0.1, 0.2, 0.4, 0.7]}
out['seconds'] = time.time() - t0
print(json.dumps(out))
