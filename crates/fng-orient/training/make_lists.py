"""Build train/val lists from teacher scores: keep images the teacher calls upright with p >= KEEP.
Owner shoots named (one per line) in <owner_val_shoots.txt> are held out whole for validation.
usage: make_lists.py <work_dir> <owner_val_shoots.txt> [owner_weight]"""
import os, sys
T = sys.argv[1]; OW = float(sys.argv[3]) if len(sys.argv) > 3 else 4.0
KEEP = 0.9
OWNER_VAL = {l.strip() for l in open(sys.argv[2]) if l.strip()}
score = {}
for f in ("meta/teacher_train.tsv", "meta/teacher_vo.tsv"):
    for l in open(os.path.join(T, f)):
        p = l.rstrip("\n").split("\t"); score[p[0]] = float(p[1])
shoot = {}
for l in open(os.path.join(T, "data/owner/_manifest.tsv")):
    name, top, path = l.rstrip("\n").split("\t")
    parts = path.split("/")
    i = parts.index("Pictures")
    shoot["data/owner/" + name] = parts[i + 2] if parts[i + 1] == "Capture One Catalogs" else parts[i + 1]
tr, va = [], []
stats = {}
for f, p in sorted(score.items()):
    src = "oi_train" if "oi_train" in f else "oi_val" if "oi_val" in f else "owner"
    keep = p >= KEEP
    if src == "owner":
        src = "owner_val" if shoot[f] in OWNER_VAL else "owner_train"
    stats.setdefault(src, [0, 0]); stats[src][0] += 1; stats[src][1] += keep
    if not keep: continue
    if src == "oi_train": tr.append((f, 1.0))
    elif src == "owner_train": tr.append((f, OW))
    else: va.append((f, 1.0))
for name, items in (("train.tsv", tr), ("val.tsv", va)):
    with open(os.path.join(T, "meta", name), "w") as fo:
        for f, w in items: fo.write(f"{os.path.join(T, f)}\t{w}\n")
for k, (n, kept) in sorted(stats.items()): print(f"{k}: {n} scored, {kept} kept")
print("train", len(tr), "val", len(va))
