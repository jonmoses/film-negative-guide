"""Train a small 4-way orientation classifier (class k: turn 90*k degrees clockwise to make it upright).
usage: train.py --train LIST --val LIST --out DIR [--arch mnv3s] [--epochs N] [--pretrained 1]
LIST files: one "path<TAB>weight" per line (upright images)."""
import argparse, math, os, random, time
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
from PIL import Image
import torchvision

p = argparse.ArgumentParser()
p.add_argument("--train"); p.add_argument("--val"); p.add_argument("--out")
p.add_argument("--arch", default="mnv3s"); p.add_argument("--epochs", type=int, default=12)
p.add_argument("--pretrained", type=int, default=1); p.add_argument("--bs", type=int, default=128)
p.add_argument("--lr", type=float, default=2e-3); p.add_argument("--side", type=int, default=224)
p.add_argument("--teacher", default=""); p.add_argument("--kd", type=float, default=0.7); p.add_argument("--init", default="")
p.add_argument("--whole_p", type=float, default=0.0)
p.add_argument("--workers", type=int, default=8); p.add_argument("--epoch_size", type=int, default=0)
a, _ = p.parse_known_args()
os.makedirs(a.out, exist_ok=True) if a.out and not a.out.endswith(".pt") else None
# With a teacher, pictures are made at 416 px: the teacher sees the center 384, the student the
# whole picture resized to `a.side`.
S = 416 if a.teacher else a.side
dev = torch.device("mps" if torch.backends.mps.is_available() else "cpu")
MEAN = torch.tensor([0.485, 0.456, 0.406], device=dev).view(1, 3, 1, 1)
STD = torch.tensor([0.229, 0.224, 0.225], device=dev).view(1, 3, 1, 1)

def crop_box(w, h):
    if w > 1.6 * h:
        cw = min(round(h * 1.5), w); return ((w - cw) // 2, 0, cw, h)
    if h > 1.6 * w:
        ch = min(round(w * 1.5), h); return (0, (h - ch) // 2, w, ch)
    return (0, 0, w, h)

def read_list(path):
    out = []
    for l in open(path):
        f, w = l.rstrip("\n").split("\t"); out.append((f, float(w)))
    return out

class DS(torch.utils.data.Dataset):
    """Geometric part on the CPU: random crop / aspect, optional film border, crop_box, squash to S x S."""
    def __init__(self, items, train):
        self.items, self.train = items, train
    def __len__(self): return len(self.items)
    def __getitem__(self, i):
        f = self.items[i][0]
        im = Image.open(f).convert("RGB")
        w, h = im.size
        rng = random.Random() if self.train else random.Random(i)
        whole = (not self.train and os.environ.get("VAL_WHOLE")) or (self.train and rng.random() < a.whole_p)
        if not whole:  # VAL_WHOLE=1: validate on whole pictures; --whole_p: share of whole pictures in training
            area = rng.uniform(0.45, 1.0) if self.train else rng.uniform(0.6, 1.0)
            ar = math.exp(rng.uniform(math.log(1 / 1.9), math.log(1.9)))
            cw = min(w, int(round(math.sqrt(area * w * h * ar)))); ch = min(h, int(round(math.sqrt(area * w * h / ar))))
            x = rng.randint(0, w - cw); y = rng.randint(0, h - ch)
            im = im.crop((x, y, x + cw, y + ch)); w, h = cw, ch
        if rng.random() < 0.3:  # film rebate / scanner holder border on some sides
            col = tuple([rng.randint(0, 40)] * 3) if rng.random() < 0.8 else tuple(rng.randint(150, 255) for _ in range(3))
            t = [int(rng.uniform(0, 0.08) * (w if k % 2 == 0 else h)) if rng.random() < 0.6 else 0 for k in range(4)]
            canvas = Image.new("RGB", (w + t[0] + t[2], h + t[1] + t[3]), col)
            canvas.paste(im, (t[0], t[1])); im = canvas; w, h = im.size
        x, y, cw, ch = crop_box(w, h)
        im = im.crop((x, y, x + cw, y + ch)).resize((S, S), Image.BILINEAR)
        k = rng.randrange(4)
        return torch.from_numpy(np.asarray(im).copy()).permute(2, 0, 1), k, i

def gpu_aug(x, gen=None):
    """Film-like photometric augmentation on a float batch 0..1, (B,3,S,S)."""
    B = x.shape[0]
    def U(lo, hi, *shape): return torch.rand(B, *shape, device=dev, generator=gen) * (hi - lo) + lo
    def P(pr): return (torch.rand(B, 1, 1, 1, device=dev, generator=gen) < pr).float()
    # exposure / gamma
    x = x.clamp(1e-4, 1) ** torch.exp(U(-0.5, 0.5, 1, 1, 1))
    x = x * U(0.6, 1.4, 1, 1, 1)
    # color cast: per-channel gain and offset
    x = x * (1 + P(0.7) * U(-0.25, 0.25, 3, 1, 1)) + P(0.5) * U(-0.08, 0.08, 3, 1, 1)
    # saturation (incl. some black and white)
    g = x.mean(1, keepdim=True)
    sat = U(0.3, 1.5, 1, 1, 1) * (1 - P(0.1))
    x = g + (x - g) * sat
    # contrast + fade / fog: lifted blacks, lowered whites
    m = x.mean((1, 2, 3), keepdim=True)
    x = m + (x - m) * U(0.5, 1.3, 1, 1, 1)
    fade = P(0.4)
    lo, hi = U(0, 0.3, 1, 1, 1) * fade, 1 - U(0, 0.25, 1, 1, 1) * fade
    x = lo + (hi - lo) * x
    fog = P(0.15) * U(0.1, 0.5, 1, 1, 1)
    x = x * (1 - fog) + fog * U(0.5, 1.0, 3, 1, 1).mean(1, keepdim=True)
    # blur
    if True:
        sig = U(0.3, 1.8, 1, 1, 1).view(B) * P(0.3).view(B)
        r = torch.arange(-3, 4, device=dev).float()
        ker = torch.exp(-r[None] ** 2 / (2 * sig[:, None].clamp(min=1e-3) ** 2)); ker = ker / ker.sum(1, keepdim=True)
        xb = x.reshape(1, B * 3, S, S)
        kh = ker.repeat_interleave(3, 0).view(B * 3, 1, 1, 7); kv = kh.view(B * 3, 1, 7, 1)
        xb = F.conv2d(F.pad(xb, (3, 3, 0, 0), mode="replicate"), kh, groups=B * 3)
        xb = F.conv2d(F.pad(xb, (0, 0, 3, 3), mode="replicate"), kv, groups=B * 3)
        x = xb.view(B, 3, S, S)
    # grain: luminance + some chroma noise, partly coarse
    amp = U(0, 0.09, 1, 1, 1) * P(0.7)
    n = torch.randn(B, 1, S, S, device=dev, generator=gen) * 0.7 + torch.randn(B, 3, S, S, device=dev, generator=gen) * 0.3
    coarse = F.interpolate(torch.randn(B, 1, S // 2, S // 2, device=dev, generator=gen), size=(S, S), mode="bilinear")
    x = x + amp * (n + coarse * P(0.5))
    return x.clamp(0, 1)

def rot(x, k):
    """Turn each image counterclockwise by 90*k[i] (so turning it clockwise by 90*k makes it upright)."""
    out = torch.empty_like(x)
    for r in range(4):
        idx = (k == r).nonzero().flatten()
        if len(idx): out[idx] = torch.rot90(x[idx], r, dims=(2, 3))
    return out

def build(arch, pretrained):
    if arch == "mnv3s":
        m = torchvision.models.mobilenet_v3_small(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier = nn.Sequential(nn.Linear(576, 256), nn.Hardswish(), nn.Dropout(0.2), nn.Linear(256, 4))
    elif arch == "mnv3l":
        m = torchvision.models.mobilenet_v3_large(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier = nn.Sequential(nn.Linear(960, 256), nn.Hardswish(), nn.Dropout(0.2), nn.Linear(256, 4))
    elif arch == "mnv3l_slim":
        m = torchvision.models.mobilenet_v3_large(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier = nn.Sequential(nn.Dropout(0.2), nn.Linear(960, 4))
    elif arch == "shuf05":
        m = torchvision.models.shufflenet_v2_x0_5(weights="IMAGENET1K_V1" if pretrained else None); m.fc = nn.Linear(1024, 4)
    elif arch == "shuf10":
        m = torchvision.models.shufflenet_v2_x1_0(weights="IMAGENET1K_V1" if pretrained else None); m.fc = nn.Linear(1024, 4)
    elif arch == "mnv2":
        m = torchvision.models.mobilenet_v2(weights="IMAGENET1K_V1" if pretrained else None)
        m.classifier = nn.Sequential(nn.Dropout(0.2), nn.Linear(1280, 4))
    else:
        raise SystemExit(arch)
    return m

if __name__ == "__main__":
    torch.manual_seed(0); random.seed(0)
    tr, va = read_list(a.train), read_list(a.val)
    w = torch.tensor([x[1] for x in tr], dtype=torch.double)
    n_ep = a.epoch_size or len(tr)
    sampler = torch.utils.data.WeightedRandomSampler(w, n_ep, replacement=True)
    dl = torch.utils.data.DataLoader(DS(tr, True), batch_size=a.bs, sampler=sampler, num_workers=a.workers, drop_last=True, persistent_workers=True, prefetch_factor=4)
    vdl = torch.utils.data.DataLoader(DS(va, False), batch_size=256, num_workers=a.workers)
    model = build(a.arch, a.pretrained)
    if a.init: model.load_state_dict(torch.load(a.init, map_location="cpu"))
    model = model.to(dev)
    tnet = None
    if a.teacher:
        import onnx
        from onnx2torch import convert
        tm = onnx.load(a.teacher)
        for d in (tm.graph.input[0].type.tensor_type.shape.dim[0], tm.graph.output[0].type.tensor_type.shape.dim[0]):
            d.dim_param = "N"
        tnet = convert(tm).eval().to(dev)
    def student_in(x):
        if x.shape[-1] != a.side:
            x = F.interpolate(x, size=(a.side, a.side), mode="bilinear", antialias=True, align_corners=False)
        return (x - MEAN) / STD
    print("params", sum(p.numel() for p in model.parameters()), flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=a.lr, weight_decay=0.02)
    steps = a.epochs * len(dl); warm = 300
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: min(1, (s + 1) / warm) * 0.5 * (1 + math.cos(math.pi * min(1, s / steps))))
    log = open(os.path.join(a.out, "log.txt"), "a"); t0 = time.time(); best = 0
    for ep in range(a.epochs):
        model.train(); tl = tc = tn = 0
        for it, (x, k, _) in enumerate(dl):
            x = x.to(dev).float() / 255; k = k.to(dev)
            x = rot(gpu_aug(x), k)
            out = model(student_in(x)); loss = F.cross_entropy(out, k, label_smoothing=0.05)
            if tnet is not None:
                with torch.no_grad():
                    tp = F.softmax(tnet((x[:, :, 16:400, 16:400] - MEAN) / STD).float(), 1)
                loss = (1 - a.kd) * loss + a.kd * F.kl_div(F.log_softmax(out, 1), tp, reduction="batchmean")
            opt.zero_grad(set_to_none=True); loss.backward(); opt.step(); sched.step()
            tl += loss.item() * len(k); tc += (out.argmax(1) == k).sum().item(); tn += len(k)
            if it % 100 == 0:
                print(f"ep {ep} it {it}/{len(dl)} loss {tl/tn:.4f} acc {tc/tn:.4f} {time.time()-t0:.0f}s", flush=True)
        # validation: deterministic film-like aug, all four turns, four-way average
        model.eval(); g = torch.Generator(device=dev); g.manual_seed(123)
        single = four = n = 0
        with torch.no_grad():
            for x, k, _ in vdl:
                x = gpu_aug(x.to(dev).float() / 255, g); k = k.to(dev)
                xr = rot(x, k)
                probs = [F.softmax(model(student_in(torch.rot90(xr, s, dims=(2, 3)))), 1) for s in range(4)]
                # copy turned counterclockwise s more: class c votes for (c - s) mod 4 of xr
                avg = sum(torch.roll(pp, -s, 1) for s, pp in enumerate(probs)) / 4
                single += (probs[0].argmax(1) == k).sum().item(); four += (avg.argmax(1) == k).sum().item(); n += len(k)
        msg = f"epoch {ep} train_loss {tl/tn:.4f} train_acc {tc/tn:.4f} val_single {single/n:.4f} val_four {four/n:.4f} time {time.time()-t0:.0f}s"
        print(msg, flush=True); log.write(msg + "\n"); log.flush()
        torch.save(model.state_dict(), os.path.join(a.out, "last.pt"))
