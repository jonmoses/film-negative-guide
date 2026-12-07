"""Reference logits for the Rust unit test `net_matches_reference_logits`: onnxruntime on the
reference ONNX (same f16-rounded weights as orientation.bin) for two synthetic inputs,
x[i] = 2 sin(0.001 i) and x[i] = 1.5 cos(0.0007 i), i over the flattened [1, 3, 224, 224] input.
usage: ref_logits.py <reference.onnx>"""
import sys, numpy as np, onnxruntime as ort
s = ort.InferenceSession(sys.argv[1])
i = np.arange(3 * 224 * 224, dtype=np.float64)
for x in (2 * np.sin(0.001 * i), 1.5 * np.cos(0.0007 * i)):
    out = s.run(None, {s.get_inputs()[0].name: x.astype(np.float32).reshape(1, 3, 224, 224)})[0][0]
    print("[" + ", ".join(f"{v:.6}" for v in out) + "]")
