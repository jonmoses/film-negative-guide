"""Owner-sample protocol. prep: write 124 trial PNGs (+5 unjudged as stored). score: run `fng orient` output.
usage: eval_samples.py prep <pos_dir> <truth> <out_dir>
       eval_samples.py score <truth> <fng_output.txt> [threshold]"""
import os, sys
from collections import defaultdict
from PIL import Image

CW = {0: None, 90: Image.Transpose.ROTATE_270, 180: Image.Transpose.ROTATE_180, 270: Image.Transpose.ROTATE_90}
def cw(im, r):
    return im if r == 0 else im.transpose(CW[r])

def roll(name):
    return "kodakGold" if "kodakGold" in name else "lomography" if "lomography" in name else "35mm" if name.startswith("DSCF") else "?"

def truth(path):
    return dict((l.split()[0], int(l.split()[1])) for l in open(path) if l.strip())

if sys.argv[1] == "prep":
    pos, tr, out = sys.argv[2], truth(sys.argv[3]), sys.argv[4]
    os.makedirs(out, exist_ok=True)
    for f in sorted(os.listdir(pos)):
        if not f.endswith(".jpg") or f.endswith(".detect.jpg") or f == "contact.jpg":
            continue
        im = Image.open(os.path.join(pos, f)).convert("RGB")
        stem = f[:-4]
        if f in tr:
            up = cw(im, tr[f])
            for r in (0, 90, 180, 270):
                cw(up, r).save(os.path.join(out, f"T__{stem}__r{r}.png"))
        else:
            im.save(os.path.join(out, f"U__{stem}.png"))
    sys.exit()

tr = truth(sys.argv[2]); lines = [l.split() for l in open(sys.argv[3]) if l.strip()]
res = []  # (roll, correct?, conf)
unj = []
for name, turn, conf in lines:
    turn, conf = int(turn), float(conf)
    if name.startswith("U__"):
        unj.append((name[3:-4], turn, conf)); continue
    stem, r = name[3:-4].rsplit("__r", 1)
    want = (360 - int(r)) % 360
    res.append((roll(stem), turn == want, conf, name))
assert len(res) == 124, len(res)
def table(th):
    agg = defaultdict(lambda: [0, 0, 0])
    for rl, ok, c, _ in res:
        for k in (rl, "all"):
            agg[k][0] += 1
            if c >= th:
                agg[k][1] += 1; agg[k][2] += ok
    return agg
th0 = float(sys.argv[4]) if len(sys.argv) > 4 else 0.75
a = table(th0)
print(f"threshold {th0}: answered/right per roll (of trials)")
for k in ("all", "kodakGold", "lomography", "35mm"):
    n, ans, ok = a[k]; print(f"  {k:11s} {ans:3d}/{n} answered, {ok} right, {ans-ok} wrong")
print("threshold table (all): th answered right wrong")
for th in (0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 0.98, 0.99):
    n, ans, ok = table(th)["all"]; print(f"  {th:.2f} {ans:3d} {ok:3d} {ans-ok:2d}")
print("unanimous-ignoring top-1 accuracy:", sum(ok for _, ok, _, _ in res), "/ 124")
print("wrong answers (any conf):", sorted(((round(c, 3), n) for _, ok, c, n in res if not ok), reverse=True)[:12])
print("unjudged as stored:")
for s, t, c in unj: print(f"  {s} {t} {c:.3f}")
