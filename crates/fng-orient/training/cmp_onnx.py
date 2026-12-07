"""Compare a runner's logits with onnxruntime's on random inputs. The runner is a small binary
`<runner> <model> <side> <inputs.f32>` printing one line of logits per input (a wrapper around
fng-orient's `net.rs`); RUNNER_MODEL gives it a different model file (the .bin).
usage: cmp_onnx.py <runner> <model.onnx> <side> [n]"""
import subprocess, sys, numpy as np, onnxruntime as ort, tempfile
probe, model, side = sys.argv[1], sys.argv[2], int(sys.argv[3]); n = int(sys.argv[4]) if len(sys.argv) > 4 else 4
x = np.random.default_rng(0).normal(size=(n, 1, 3, side, side)).astype(np.float32)
f = tempfile.NamedTemporaryFile(suffix=".f32", delete=False); f.write(x.tobytes()); f.close()
import os
r = subprocess.run([probe, os.environ.get("RUNNER_MODEL", model), str(side), f.name], capture_output=True, text=True)
if r.returncode: print(r.stderr); sys.exit(1)
t = np.array([[float(v) for v in l.split()] for l in r.stdout.splitlines()])
s = ort.InferenceSession(model)
o = np.concatenate([s.run(None, {s.get_inputs()[0].name: xi})[0] for xi in x])
print("max abs diff", np.abs(t - o).max(), r.stderr.strip())
