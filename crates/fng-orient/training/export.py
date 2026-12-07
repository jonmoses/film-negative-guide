"""Export a trained checkpoint to ONNX: batch 1, fp32 io, fp16 weights, no value_info.
usage: export.py <arch> <ckpt or 'none'> <side> <out_prefix>  -> <prefix>-fp32.onnx, <prefix>-fp16.onnx"""
import sys, torch, onnx, numpy as np
sys.argv, args = sys.argv[:1], sys.argv[1:]
import importlib.util, os
spec = importlib.util.spec_from_file_location("tr", os.path.join(os.path.dirname(__file__), "train.py"))
arch, ckpt, side, prefix = args[0], args[1], int(args[2]), args[3]
sys.argv = ["x"]
tr = importlib.util.module_from_spec(spec); spec.loader.exec_module(tr)
m = tr.build(arch, 0)
if ckpt != "none":
    m.load_state_dict(torch.load(ckpt, map_location="cpu"))
m.eval()
x = torch.randn(1, 3, side, side)
torch.onnx.export(m, x, prefix + "-fp32.onnx", input_names=["input"], output_names=["logits"], opset_version=17, dynamo=False)
mo = onnx.load(prefix + "-fp32.onnx")
from onnxconverter_common import float16
m16 = float16.convert_float_to_float16(mo, keep_io_types=True)
del m16.graph.value_info[:]
onnx.save(m16, prefix + "-fp16.onnx")
del mo.graph.value_info[:]
onnx.save(mo, prefix + "-fp32.onnx")
import onnxruntime as ort
for suf in ("fp32", "fp16"):
    s = ort.InferenceSession(prefix + f"-{suf}.onnx")
    print(suf, os.path.getsize(prefix + f"-{suf}.onnx"), np.abs(s.run(None, {"input": x.numpy()})[0] - m(x).detach().numpy()).max())
