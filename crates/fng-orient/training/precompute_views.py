"""Offline distillation data: for each upright training picture, make V augmented views at 416 px
(geometry from train.DS with --whole_p, film-like photometric augmentation from train.gpu_aug), pick a
random quarter turn k for each, and record the teacher's softmax on the turned view (center 384 px,
as the teacher was trained). Views are stored unturned as JPEG; the student turns them by k.
usage: precompute_views.py <teacher.onnx> <train.tsv> <out_dir> <views_per_picture> <seed>
writes <out_dir>/views.tsv: path, weight, k, p0..p3 (appends; resumable by picture index)"""
import sys, os
if "PV_T" not in os.environ:
    teacher, lst, out, V, seed = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
    os.environ.update(PV_T=teacher, PV_OUT=out, PV_V=str(V), PV_SEED=str(seed))
    sys.argv = ["x", "--side", "416", "--train", lst, "--val", lst, "--whole_p", "0.5"]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import random, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np, torch, torch.nn.functional as F, onnx
from PIL import Image
import train as tr

class Views(torch.utils.data.Dataset):
    def __init__(s, items, V, seed): s.items, s.V, s.seed = items, V, seed; s.ds = tr.DS(items, True)
    def __len__(s): return len(s.items) * s.V
    def __getitem__(s, j):
        x, _, _ = s.ds[j // s.V]
        return x, j

if __name__ == "__main__":
    from onnx2torch import convert
    out, V, seed = os.environ["PV_OUT"], int(os.environ["PV_V"]), int(os.environ["PV_SEED"])
    os.makedirs(out, exist_ok=True)
    m = onnx.load(os.environ["PV_T"])
    for d in (m.graph.input[0].type.tensor_type.shape.dim[0], m.graph.output[0].type.tensor_type.shape.dim[0]):
        d.dim_param = "N"
    tnet = convert(m).eval().to(tr.dev)
    items = tr.read_list(tr.a.train)
    tsv = os.path.join(out, "views.tsv")
    done = 0
    if os.path.exists(tsv):
        done = sum(1 for _ in open(tsv))
    ds = Views(items, V, seed)
    idx = list(range(done, len(ds)))
    dl = torch.utils.data.DataLoader(torch.utils.data.Subset(ds, idx), batch_size=64, num_workers=8)
    g = torch.Generator(device=tr.dev); g.manual_seed(seed + done)
    pool = ThreadPoolExecutor(6); t0 = time.time()
    def save(arr, path): Image.fromarray(arr).save(path, "JPEG", quality=90)
    with open(tsv, "a") as fo, torch.no_grad():
        for b, (x, j) in enumerate(dl):
            x = tr.gpu_aug(x.to(tr.dev).float() / 255, g)
            k = torch.randint(0, 4, (len(j),), device=tr.dev, generator=g)
            xr = tr.rot(x, k)
            p = F.softmax(tnet((xr[:, :, 16:400, 16:400] - tr.MEAN) / tr.STD).float(), 1).cpu().numpy()
            imgs = (x * 255 + 0.5).clamp(0, 255).byte().permute(0, 2, 3, 1).cpu().numpy()
            futs = []
            lines = []
            for n, jj in enumerate(j.tolist()):
                path = os.path.join(out, f"{jj // 1000:04d}", f"{jj}.jpg")
                os.makedirs(os.path.dirname(path), exist_ok=True)
                futs.append(pool.submit(save, imgs[n], path))
                pp = p[n]
                lines.append(f"{path}\t{items[jj // V][1]}\t{int(k[n])}\t" + "\t".join(f"{v:.4f}" for v in pp) + "\n")
            for f in futs: f.result()
            fo.writelines(lines); fo.flush()
            if b % 50 == 0: print(done + (b + 1) * 64, len(ds), f"{time.time()-t0:.0f}s", flush=True)
    print("finished", time.time() - t0, flush=True)
