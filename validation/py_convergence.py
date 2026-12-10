import sys, json
sys.path.insert(0, sys.argv[1]); import particle_tape as pt
out = {}
for per_bin in [50, 200, 800, 3200]:
    pop = pt.Population(4, 6, per_bin, random=False)
    out[per_bin] = {a: pt.tone_test(0.25, 3.0, pop, f0=1000, amp=a)[1] for a in [0.1, 0.2]}
    print(per_bin, out[per_bin], flush=True)
