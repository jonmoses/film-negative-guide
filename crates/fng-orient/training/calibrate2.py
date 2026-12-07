"""Validation protocol for the threshold (round two): whole pictures as the app sees them (crop_box,
then squashed square), made at 416 px, film-like augmentation at 416 px (seeds 123 and 456), then
resized to each model's side (antialiased bilinear); four-way check. Prints accuracy, the threshold
table and the lowest threshold with a wrong-answer rate <= 0.5% among answered pictures, optionally
after temperature scaling fitted on the same pictures, and the same for the teacher if given.
usage: calibrate2.py <val.tsv> <arch:ckpt:side>... [--teacher model.onnx] [--temp] [--crops]"""
import sys, os
if "CAL2" not in os.environ:
    args = sys.argv[1:]
    os.environ["CAL2"] = "|".join(args)
    sys.argv = ["x", "--side", "416", "--train", args[0], "--val", args[0]]
    if "--crops" not in args:
        os.environ["VAL_WHOLE"] = "1"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np, torch, torch.nn.functional as F
import train as tr

def table(c, o, label):
    best = None
    rows = []
    for th in np.round(np.arange(0.40, 0.995, 0.01), 2):
        a = c >= th
        if a.sum() == 0: continue
        wr = (~o[a]).sum() / a.sum()
        if best is None and wr <= 0.005: best = th
        if round(th * 100) % 5 == 0 or th == best: rows.append(f"    {th:.2f} answered {a.mean()*100:5.1f}% wrong {wr*100:.2f}%")
    print(f"  {label}: four-way acc {o.mean():.4f}; threshold (<= 0.5% wrong) {best}" + (f", answered {(c >= best).mean()*100:.1f}%" if best else ""))
    print("\n".join(rows))
    return best

if __name__ == "__main__":
    args = os.environ["CAL2"].split("|")
    val = args[0]; temp = "--temp" in args
    teacher = args[args.index("--teacher") + 1] if "--teacher" in args else None
    specs = [s for s in args[1:] if s.count(":") == 2]
    nets = []
    for spec in specs:
        arch, ckpt, side = spec.split(":")
        m = tr.build(arch, 0); m.load_state_dict(torch.load(ckpt, map_location="cpu")); nets.append((spec, m.to(tr.dev).eval(), int(side)))
    if teacher:
        import onnx
        from onnx2torch import convert
        tm = onnx.load(teacher)
        for d in (tm.graph.input[0].type.tensor_type.shape.dim[0], tm.graph.output[0].type.tensor_type.shape.dim[0]):
            d.dim_param = "N"
        nets.append(("teacher", convert(tm).eval().to(tr.dev), 384))
    items = tr.read_list(val)
    dl = torch.utils.data.DataLoader(tr.DS(items, False), batch_size=64, num_workers=0)
    logits = {n[0]: [] for n in nets}; ks = []; src = []
    for seed in (123, 456):
        g = torch.Generator(device=tr.dev); g.manual_seed(seed)
        with torch.no_grad():
            for x, k, idx in dl:
                x = tr.gpu_aug(x.to(tr.dev).float() / 255, g); k = k.to(tr.dev); xr = tr.rot(x, k)
                ks.append(k.cpu()); src += ["owner" if "/owner/" in items[i][0] else "oi" for i in idx.tolist()]
                for name, net, side in nets:
                    per = []
                    for s in range(4):
                        y = torch.rot90(xr, s, dims=(2, 3))
                        y = y[:, :, 16:400, 16:400] if name == "teacher" else F.interpolate(y, size=(side, side), mode="bilinear", antialias=True, align_corners=False)
                        per.append(net((y - tr.MEAN) / tr.STD).float().cpu())
                    logits[name].append(torch.stack(per, 1))  # [B, 4 turns, 4 classes]
    k = torch.cat(ks); src = np.array(src)
    print(f"n = {len(k)} (two augmented passes over {len(items)} pictures; owner pictures {int((src=='owner').sum()/2)})")
    for name in logits:
        L = torch.cat(logits[name])
        temps = [1.0]
        if temp and name != "teacher":
            # temperature fitted by NLL of the single-pass predictions on the same pictures
            tgt = torch.stack([(k + s) % 4 for s in range(4)], 1)  # copy turned ccw by s needs cw (k + s)
            best_t, best_nll = 1.0, 1e9
            for t in np.arange(0.5, 3.01, 0.05):
                nll = F.cross_entropy((L / t).reshape(-1, 4), tgt.reshape(-1)).item()
                if nll < best_nll: best_t, best_nll = float(t), nll
            temps.append(round(best_t, 2))
        for t in temps:
            P = F.softmax(L / t, 2)
            avg = sum(torch.roll(P[:, s], -s, 1) for s in range(4)) / 4
            c, am = avg.max(1)
            c, o = c.numpy(), (am == k).numpy()
            print(f"{name} (temperature {t}), owner four-way acc {o[src=='owner'].mean():.4f}")
            table(c, o, "all")
