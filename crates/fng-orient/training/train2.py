"""Round two: train the student on cached teacher-labelled views (precompute_views.py), mixing the
teacher's soft labels with the hard turn label; EMA weights; validation on whole pictures.
usage: train2.py --views a/views.tsv[,b/views.tsv] --val val.tsv --out DIR --arch mnv3s --side 288
                 --epochs N [--kd 0.7] [--lr 2e-3] [--init ckpt] [--bs 128]"""
import argparse, math, os, sys, time
p = argparse.ArgumentParser()
p.add_argument("--views"); p.add_argument("--val"); p.add_argument("--out"); p.add_argument("--arch", default="mnv3s")
p.add_argument("--side", type=int, default=224); p.add_argument("--epochs", type=int, default=10)
p.add_argument("--kd", type=float, default=0.7); p.add_argument("--lr", type=float, default=2e-3)
p.add_argument("--init", default=""); p.add_argument("--bs", type=int, default=128); p.add_argument("--workers", type=int, default=8)
p.add_argument("--ema", type=float, default=0.9995); p.add_argument("--epoch_views", type=int, default=0); p.add_argument("--pretrained", type=int, default=1)
a, _ = p.parse_known_args()
os.environ["VAL_WHOLE"] = "1"
sys.argv = ["x", "--side", "416", "--train", a.val, "--val", a.val]  # validation pictures made at 416, as calibrate2.py
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image
import train as tr
dev = tr.dev

class ViewDS(torch.utils.data.Dataset):
    def __init__(s, rows): s.rows = rows
    def __len__(s): return len(s.rows)
    def __getitem__(s, i):
        path, w, k, *pp = s.rows[i]
        x = torch.from_numpy(np.asarray(Image.open(path).convert("RGB")).copy()).permute(2, 0, 1)
        return x, int(k), torch.tensor([float(v) for v in pp])

def build(arch, pretrained):
    if arch == "mnv3l_slim":
        import torchvision
        m = torchvision.models.mobilenet_v3_large(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier = nn.Sequential(nn.Dropout(0.2), nn.Linear(960, 4))
        return m
    return tr.build(arch, pretrained)

def to_student(x, side):
    if x.shape[-1] != side:
        x = F.interpolate(x, size=(side, side), mode="bilinear", antialias=True, align_corners=False)
    return (x - tr.MEAN) / tr.STD

def validate(model, vdl, side):
    model.eval(); g = torch.Generator(device=dev); g.manual_seed(123)
    conf, ok = [], []
    with torch.no_grad():
        for x, k, _ in vdl:
            x = tr.gpu_aug(x.to(dev).float() / 255, g); k = k.to(dev); xr = tr.rot(x, k)
            avg = sum(torch.roll(F.softmax(model(to_student(torch.rot90(xr, s, dims=(2, 3)), side)), 1), -s, 1) for s in range(4)) / 4
            c, am = avg.max(1); conf += c.tolist(); ok += (am == k).tolist()
    c, o = np.array(conf), np.array(ok)
    th = next((t for t in np.round(np.arange(0.4, 0.99, 0.01), 2) if (c >= t).sum() > 0 and (~o[c >= t]).sum() <= 0.005 * (c >= t).sum()), None)
    ans = (c >= th).mean() if th is not None else 0
    return o.mean(), th, ans

if __name__ == "__main__":
    torch.manual_seed(0)
    os.makedirs(a.out, exist_ok=True)
    def load_rows():
        rows = []
        for f in a.views.split(","):
            if os.path.exists(f):
                rows += [l.rstrip("\n").split("\t") for l in open(f) if l.count("\t") == 6]
        return rows
    def loader(rows):
        w = torch.tensor([float(r[1]) for r in rows], dtype=torch.double)
        n = a.epoch_views or len(rows)
        sampler = torch.utils.data.WeightedRandomSampler(w, n, replacement=True)
        return torch.utils.data.DataLoader(ViewDS(rows), batch_size=a.bs, sampler=sampler, num_workers=a.workers, drop_last=True, prefetch_factor=2)
    rows = load_rows()
    dl = loader(rows)
    vdl = torch.utils.data.DataLoader(tr.DS(tr.read_list(a.val), False), batch_size=64, num_workers=0)
    model = build(a.arch, a.pretrained)
    if a.init: model.load_state_dict(torch.load(a.init, map_location="cpu"))
    model = model.to(dev)
    ema = build(a.arch, 0).to(dev); ema.load_state_dict(model.state_dict()); ema.eval()
    for q in ema.parameters(): q.requires_grad_(False)
    print("params", sum(q.numel() for q in model.parameters()), "views", len(rows), flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.02)
    steps = a.epochs * len(dl); warm = 500
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
    log = open(os.path.join(a.out, "log.txt"), "a"); t0 = time.time(); step = 0
    for ep in range(a.epochs):
        if ep > 0:  # pick up views written since the last epoch (another precompute may still be running)
            rows = load_rows(); dl = loader(rows)
        print(f"epoch {ep}: {len(rows)} views", flush=True)
        model.train(); tl = tc = tn = 0
        for it, (x, k, pt) in enumerate(dl):
            x = x.to(dev).float() / 255; k = k.to(dev); pt = pt.to(dev)
            flip = torch.rand(len(k), device=dev) < 0.5
            x = torch.where(flip.view(-1, 1, 1, 1), x.flip(3), x)
            k = torch.where(flip, (4 - k) % 4, k)
            pt = torch.where(flip.view(-1, 1), pt[:, [0, 3, 2, 1]], pt)
            out = model(to_student(tr.rot(x, k), a.side))
            loss = (1 - a.kd) * F.cross_entropy(out, k, label_smoothing=0.05) + a.kd * F.kl_div(F.log_softmax(out, 1), pt, reduction="batchmean")
            opt.zero_grad(set_to_none=True); loss.backward(); opt.step(); sched.step(); step += 1
            with torch.no_grad():
                d = min(a.ema, (1 + step) / (10 + step))
                for pe, pm in zip(ema.state_dict().values(), model.state_dict().values()):
                    if pe.dtype.is_floating_point: pe.mul_(d).add_(pm.detach(), alpha=1 - d)
                    else: pe.copy_(pm)
            tl += loss.item() * len(k); tc += (out.argmax(1) == k).sum().item(); tn += len(k)
            if it % 200 == 0:
                print(f"ep {ep} it {it}/{len(dl)} loss {tl/tn:.4f} acc {tc/tn:.4f} {time.time()-t0:.0f}s", flush=True)
        torch.save(model.state_dict(), os.path.join(a.out, "last.pt")); torch.save(ema.state_dict(), os.path.join(a.out, "ema.pt"))
        acc, th, ans = validate(ema, vdl, a.side)
        msg = f"epoch {ep} train_loss {tl/tn:.4f} train_acc {tc/tn:.4f} ema_val_four {acc:.4f} th {th} answered {ans:.3f} time {time.time()-t0:.0f}s"
        print(msg, flush=True); log.write(msg + "\n"); log.flush()
