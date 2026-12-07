"""Copy the owner's photos (read-only source) into the scratch dir as 512 px JPEGs, upright per EXIF.
RAF: the embedded JPEG (offset/length at 84/88, big-endian). Excludes film scans and test rolls.
usage: extract_owner.py <pictures_root> <outdir> [skip_folders.txt]
skip_folders.txt: names of further top-level folders to leave out (one per line), e.g. app libraries,
wallpapers or anything that is not the owner's own photographs."""
import hashlib, io, os, struct, sys
from PIL import Image, ImageOps
try:
    import pillow_heif; pillow_heif.register_heif_opener()
except ImportError:
    pass

root, out = sys.argv[1], sys.argv[2]
os.makedirs(out, exist_ok=True)
EXCL_DIRS = ["Film Negative Guide", "FilmNegatives", "Film scans", "Film", "FilmScans"]
if len(sys.argv) > 3:
    EXCL_DIRS += [l.strip() for l in open(sys.argv[3]) if l.strip()]
BAD = ["kodak", "fuji", "120", "lomography", "megaexpired", "portra", "ektar", "ilford", "negative", "film"]
EXT = {".jpg", ".jpeg", ".heic", ".png", ".tif", ".tiff", ".raf"}
items = {}
for top in sorted(os.listdir(root)):
    p = os.path.join(root, top)
    if not os.path.isdir(p) or top in EXCL_DIRS or any(b in top.lower() for b in BAD):
        continue
    for dp, dns, fns in os.walk(p):
        rel = os.path.relpath(dp, root)
        low = rel.lower()
        if "/cache" in low or "/adjustments" in low or "thumbs" in low or any(b in low for b in ["filmscans", "film scans", "negative"]):
            continue
        if ".cocatalog" in low and "/originals" not in low:
            continue
        for fn in fns:
            stem, ext = os.path.splitext(fn)
            if ext.lower() not in EXT or any(b in fn.lower() for b in ["kodakgold200_notthebest", "lomography92_120film", "megaexpiredfilm"]):
                continue
            # one per (shoot, stem): prefer a JPEG/HEIC over the RAF of the same frame
            shoot = top
            key = (shoot, stem.lower())
            pref = 0 if ext.lower() != ".raf" else 1
            full = os.path.join(dp, fn)
            if key not in items or pref < items[key][0]:
                items[key] = (pref, full, shoot)
print(len(items), "candidates", flush=True)

def load(path):
    if path.lower().endswith(".raf"):
        with open(path, "rb") as f:
            head = f.read(100)
            off, ln = struct.unpack(">II", head[84:92])
            f.seek(off); data = f.read(ln)
        return Image.open(io.BytesIO(data))
    return Image.open(path)

n = 0
with open(os.path.join(out, "_manifest.tsv"), "w") as man:
    for (shoot, stem), (_, path, _) in sorted(items.items()):
        try:
            im = load(path)
            im.draft("RGB", (1024, 1024))
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.thumbnail((512, 512), Image.BICUBIC)
            name = hashlib.sha1(path.encode()).hexdigest()[:16] + ".jpg"
            im.save(os.path.join(out, name), "JPEG", quality=92)
            man.write(f"{name}\t{shoot}\t{path}\n")
            n += 1
        except Exception as e:
            print("skip", path, e, flush=True)
print("wrote", n)
