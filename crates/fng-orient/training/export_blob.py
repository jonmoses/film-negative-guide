"""Turn an fp32 ONNX export of the MobileNetV3-small orientation net (BatchNorm folded by the exporter)
into the flat weight file the Rust code reads, plus a reference ONNX whose weights are rounded the same way.
Blob: b"FNGO" u32 version=1, u32 stem channels, u32 last-conv channels, u32 n_blocks, then per block
6 u32 (expanded, out, kernel, squeeze-excite, hard-swish, stride); u32 n_tensors, then per tensor: u32 ndim, u32 dims[ndim],
u32 kind; then each tensor's data in the same order: kind 0 = values as little-endian f16; kind 1 = one
f32 scale per output channel (dims[0]) then int8 values (value = int8 * scale), used for weights of
rank >= 2 when quantizing. Tensors are Conv (W, B) and Gemm (W [out,in], B) in graph order.
usage: export_blob.py <arch> <in-fp32.onnx> <out.bin> <out-reference.onnx> [int8]"""
import struct, sys
import numpy as np, onnx
from onnx import numpy_helper

arch, src, out_bin, out_ref = sys.argv[1:5]
INT8 = len(sys.argv) > 5 and sys.argv[5] == "int8"
# torchvision's MobileNetV3 tables: (expanded, out, kernel, se, hard-swish, stride)
ARCH = {
    "mnv3s": (16, 576, [(16, 16, 3, 1, 0, 2), (72, 24, 3, 0, 0, 2), (88, 24, 3, 0, 0, 1), (96, 40, 5, 1, 1, 2),
                        (240, 40, 5, 1, 1, 1), (240, 40, 5, 1, 1, 1), (120, 48, 5, 1, 1, 1), (144, 48, 5, 1, 1, 1),
                        (288, 96, 5, 1, 1, 2), (576, 96, 5, 1, 1, 1), (576, 96, 5, 1, 1, 1)]),
    "mnv3l": (16, 960, [(16, 16, 3, 0, 0, 1), (64, 24, 3, 0, 0, 2), (72, 24, 3, 0, 0, 1), (72, 40, 5, 1, 0, 2),
                        (120, 40, 5, 1, 0, 1), (120, 40, 5, 1, 0, 1), (240, 80, 3, 0, 1, 2), (200, 80, 3, 0, 1, 1),
                        (184, 80, 3, 0, 1, 1), (184, 80, 3, 0, 1, 1), (480, 112, 3, 1, 1, 1), (672, 112, 3, 1, 1, 1),
                        (672, 160, 5, 1, 1, 2), (960, 160, 5, 1, 1, 1), (960, 160, 5, 1, 1, 1)]),
}
ARCH["mnv3l_slim"] = ARCH["mnv3l"]
stem, last, blocks = ARCH[arch]
m = onnx.load(src)
init = {t.name: t for t in m.graph.initializer}
alias = {n.output[0]: n.input[0] for n in m.graph.node if n.op_type == "Identity"}
producer = {o: n for n in m.graph.node for o in n.output}
consumers = {}
for n in m.graph.node:
    for i in n.input: consumers.setdefault(i, []).append(n)
se_weights = set()  # squeeze-excite convolutions (after GlobalAveragePool, before HardSigmoid) stay f16
for n in m.graph.node:
    if n.op_type == "Conv":
        src = producer.get(n.input[0])
        if (src is not None and src.op_type == "GlobalAveragePool") or any(c.op_type == "HardSigmoid" for c in consumers.get(n.output[0], [])):
            se_weights.add(alias.get(n.input[1], n.input[1]))
order = []
for n in m.graph.node:
    if n.op_type == "Conv":
        assert len(n.input) == 3, n.name
        order += [n.input[1], n.input[2]]
    elif n.op_type == "Gemm":
        attrs = {a.name: a.i for a in n.attribute}
        assert attrs.get("transB", 0) == 1 and attrs.get("transA", 0) == 0, n.name
        order += [n.input[1], n.input[2]]
    elif n.op_type == "MatMul" or n.op_type == "BatchNormalization":
        raise SystemExit(f"unexpected {n.op_type}")
header = [b"FNGO", struct.pack("<IIII", 1, stem, last, len(blocks))] + [struct.pack("<6I", *b) for b in blocks] + [struct.pack("<I", len(order))]
data = []
order = [alias.get(x, x) for x in order]
for name in order:
    a = numpy_helper.to_array(init[name]).astype(np.float32)
    # int8 only for pointwise (expand/project/last) convolutions and fully connected layers;
    # depthwise, stem and squeeze-excite weights stay f16 (they quantize badly).
    if INT8 and name not in se_weights and ((a.ndim == 2 and a.shape[1] >= 64) or (a.ndim == 4 and a.shape[2:] == (1, 1) and a.shape[1] >= 16)):
        flat = a.reshape(a.shape[0], -1)
        scale = (np.abs(flat).max(1) / 127.0).astype(np.float32)
        scale[scale == 0] = 1.0
        q = np.clip(np.round(flat / scale[:, None]), -127, 127).astype(np.int8)
        header.append(struct.pack("<I", a.ndim) + struct.pack(f"<{a.ndim}I", *a.shape) + struct.pack("<I", 1))
        data.append(scale.astype("<f4").tobytes() + q.tobytes())
        deq = (q.astype(np.float32) * scale[:, None]).reshape(a.shape)
    else:
        h = a.astype(np.float16)
        header.append(struct.pack("<I", a.ndim) + struct.pack(f"<{a.ndim}I", *a.shape) + struct.pack("<I", 0))
        data.append(h.tobytes())
        deq = h.astype(np.float32)
    init[name].CopyFrom(numpy_helper.from_array(deq, name))
with open(out_bin, "wb") as f:
    f.write(b"".join(header) + b"".join(data))
onnx.save(m, out_ref)
print(len(order), "tensors,", sum(numpy_helper.to_array(init[n]).size for n in order), "values")
