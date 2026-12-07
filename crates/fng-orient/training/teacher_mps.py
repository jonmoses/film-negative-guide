"""Teacher on MPS via onnx2torch, batched. Same preprocessing as teacher.py.
usage: teacher_mps.py <model.onnx> <out.tsv> <dir>..."""
import os, sys, time
import numpy as np, onnx, torch
from onnx2torch import convert
from PIL import Image
sys.path.insert(0, os.path.dirname(__file__))
model, out, dirs = sys.argv[1], sys.argv[2], sys.argv[3:]
MEAN = np.array([0.485, 0.456, 0.406], np.float32); STD = np.array([0.229, 0.224, 0.225], np.float32)
def crop_box(w, h):
    if w > 1.6 * h:
        cw = min(round(h * 1.5), w); return ((w - cw) // 2, 0, cw, h)
    if h > 1.6 * w:
        ch = min(round(w * 1.5), h); return (0, (h - ch) // 2, w, ch)
    return (0, 0, w, h)
class DS(torch.utils.data.Dataset):
    def __init__(s, files): s.files = files
    def __len__(s): return len(s.files)
    def __getitem__(s, i):
        im = Image.open(s.files[i]).convert("RGB")
        x, y, w, h = crop_box(*im.size)
        im = im.crop((x, y, x + w, y + h)).resize((416, 416), Image.BILINEAR)
        a = np.asarray(im, np.float32)[16:400, 16:400] / 255.0
        return torch.from_numpy(((a - MEAN) / STD).transpose(2, 0, 1).copy()), i
if __name__ == "__main__":
    m = onnx.load(model)
    for d in (m.graph.input[0].type.tensor_type.shape.dim[0], m.graph.output[0].type.tensor_type.shape.dim[0]):
        d.dim_param = "N"
    net = convert(m).eval().to("mps")
    done = set()
    if os.path.exists(out): done = {l.split("\t")[0] for l in open(out)}
    files = [f for f in sorted(os.path.join(d, f) for d in dirs for f in os.listdir(d) if f.endswith(".jpg")) if f not in done]
    dl = torch.utils.data.DataLoader(DS(files), batch_size=32, num_workers=6)
    t0 = time.time()
    with open(out, "a") as fo, torch.no_grad():
        for b, (x, idx) in enumerate(dl):
            p = torch.softmax(net(x.to("mps")).float(), 1).cpu().numpy()
            for i, pp in zip(idx.tolist(), p):
                fo.write(files[i] + "\t" + "\t".join(f"{v:.4f}" for v in pp) + "\n")
            if b % 20 == 0: print(b * 32, len(files), f"{time.time()-t0:.0f}s", flush=True)
    print("done", time.time() - t0, flush=True)
