"""Download a random CC BY 2.0, rotation-0 subset of Open Images V4/V5 (boxable train or validation)
from the public CVDF S3 bucket, downscaled to 512 px on the long edge.
usage: download_oi.py <csv> <split> <count> <outdir> <seed> [offset]
(offset: skip that many of the shuffled list, to add images that do not overlap an earlier run)"""
import csv, io, os, random, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

csv_path, split, count, out, seed = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4], int(sys.argv[5])
offset = int(sys.argv[6]) if len(sys.argv) > 6 else 0
os.makedirs(out, exist_ok=True)
rows = []
with open(csv_path, newline="") as f:
    for r in csv.DictReader(f):
        if r["License"] == "https://creativecommons.org/licenses/by/2.0/" and r["Rotation"] == "0.0":
            rows.append(r["ImageID"])
rows.sort()
random.Random(seed).shuffle(rows)
ids = rows[offset:offset + count]
print(f"{len(rows)} eligible, taking {len(ids)}", flush=True)
with open(os.path.join(out, "_ids.txt"), "w") as f:
    f.write("\n".join(ids) + "\n")

def fetch(i):
    dst = os.path.join(out, i + ".jpg")
    if os.path.exists(dst):
        return 1
    for attempt in range(3):
        try:
            data = urllib.request.urlopen(f"https://open-images-dataset.s3.amazonaws.com/{split}/{i}.jpg", timeout=30).read()
            im = Image.open(io.BytesIO(data))
            im.draft("RGB", (512, 512))
            im = im.convert("RGB")
            im.thumbnail((512, 512), Image.BICUBIC)
            im.save(dst + ".tmp", "JPEG", quality=92)
            os.rename(dst + ".tmp", dst)
            return 1
        except Exception as e:
            err = e
            time.sleep(1)
    print("fail", i, err, flush=True)
    return 0

t0 = time.time(); done = 0
with ThreadPoolExecutor(48) as ex:
    for k, ok in enumerate(ex.map(fetch, ids)):
        done += ok
        if k % 1000 == 0:
            print(f"{k} {done} {time.time()-t0:.0f}s", flush=True)
print("finished", done, time.time() - t0, flush=True)
