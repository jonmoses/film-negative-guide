# Training the orientation model

These scripts made `../model/orientation.bin`. They are kept for reproducing or retraining it;
no images, lists of the owner's photos, cached views or checkpoints are committed.

Python: always through uv (the system Python is not used), for example

```
UV="uv run --no-project --python 3.12 --managed-python --with torch --with torchvision --with onnx --with onnxruntime --with onnxconverter-common --with onnx2torch --with numpy --with pillow --with pillow-heif python -I"
```

Work in a scratch folder `$W` outside the repository (about 40 GB with room to spare). The teacher
is the previous 40 MB model, `model/orientation-fp16.onnx` in git history (before this model
replaced it; see `../model/NOTICE.md`). Times are for an Apple M2 Pro (MPS), 16 GB.

1. Data
   - Open Images (V4/V5 "boxable" train and the validation split): download the metadata
     `https://storage.googleapis.com/openimages/2018_04/train/train-images-boxable-with-rotation.csv`
     and `.../validation/validation-images-with-rotation.csv` to `$W/meta/`, then
     `$UV download_oi.py $W/meta/train-rot.csv train 70000 $W/data/oi_train 1`,
     `$UV download_oi.py $W/meta/train-rot.csv train 130000 $W/data/oi_train2 1 70000` (the next
     130,000 of the same shuffled order, so no overlap) and
     `$UV download_oi.py $W/meta/val-rot.csv validation 6000 $W/data/oi_val 2`.
     Only rows whose License is `https://creativecommons.org/licenses/by/2.0/` and whose Rotation
     is `0.0` are eligible. Images are stored at 512 px on the long edge; each folder's `_ids.txt`
     lists its image IDs.
   - The owner's photographs (optional): `$UV extract_owner.py <Pictures folder> $W/data/owner [skip.txt]`
     copies them upright (EXIF orientation applied; RAF files through their embedded JPEG) at
     512 px, skipping film scans, the app's library and the three test rolls.
2. Teacher filter: `$UV teacher_mps.py <teacher.onnx> $W/meta/teacher_train.tsv $W/data/oi_train`,
   the same into `$W/meta/teacher_vo.tsv` for `$W/data/oi_val $W/data/owner` and into
   `$W/meta/teacher_train2.tsv` for `$W/data/oi_train2`. Only pictures the teacher calls upright
   with probability >= 0.9 are kept.
3. Lists: `python3 -I make_lists.py $W <owner_val_shoots.txt> 4` writes `$W/meta/train.tsv` and
   `$W/meta/val.tsv` (Open Images validation plus whole held-out shoots of the owner's photos;
   nothing in it is trained on; the owner's training photos weigh four times an Open Images photo).
   The second download goes into `$W/meta/train_new.tsv`: `awk -F'\t' '$2 >= 0.9 {print "'$W'/"$1"\t1.0"}' $W/meta/teacher_train2.tsv`.
4. Cached views (offline distillation, about 75 views/s):
   `$UV precompute_views.py <teacher.onnx> $W/meta/train.tsv $W/views1 2 11` and
   `$UV precompute_views.py <teacher.onnx> $W/meta/train_new.tsv $W/views2 2 12`. Each picture gets
   two film-like augmented views at 416 px (half whole pictures, half crops at 1:1.9 to 1.9:1; film
   borders, exposure, color casts, fading, fog, blur, grain, black and white; see `train.py`), a
   random quarter turn and the teacher's four probabilities for that turned view.
5. Train (`train2.py`: loss 0.3 x cross-entropy with label smoothing 0.05 on the turn + 0.7 x KL to
   the teacher's probabilities; random mirror; AdamW, cosine schedule; EMA weights; validation on
   whole pictures each epoch):
   `$UV train2.py --views $W/views1/views.tsv,$W/views2/views.tsv --val $W/meta/val.tsv --out $W/runs/l224 --arch mnv3l_slim --side 224 --epochs 5 --epoch_views 200000 --lr 1e-3 --bs 64 --kd 0.7 --workers 3`
   (about 17 minutes an epoch alone on the GPU), then four more epochs from its `ema.pt` with
   `--init $W/runs/l224/ema.pt --epochs 4 --lr 4e-4 --workers 4 --out $W/runs/l224b`. The shipped
   weights are `$W/runs/l224b/ema.pt`.
6. Threshold: `$UV calibrate2.py $W/meta/val.tsv mnv3l_slim:$W/runs/l224b/ema.pt:224 [--teacher <teacher.onnx>]`
   prints four-way validation accuracy and the lowest confidence threshold whose wrong-answer
   rate among answered pictures is at most 0.5%. Protocol: whole pictures as the app sees them
   (`crop_box`, squashed square), film-like augmentation with fixed seeds, two passes, four-way
   check. `ORIENT_MIN_CONFIDENCE` must also give zero wrong on the owner's samples (step 8).
7. Export: `$UV export.py mnv3l_slim $W/runs/l224b/ema.pt 224 $W/models/m` (ONNX, BatchNorm folded), then
   `$UV export_blob.py mnv3l_slim $W/models/m-fp32.onnx ../model/orientation.bin $W/models/m-ref.onnx`
   writes the weight file and a reference ONNX with the same f16-rounded weights.
   `$UV ref_logits.py $W/models/m-ref.onnx` prints the logits for the unit test
   `net_matches_reference_logits` (the Rust forward pass must match onnxruntime within 1e-3).
   `cmp_onnx.py` does the same on random inputs, given a small binary that wraps `net.rs`.
8. Owner samples (the test, never trained on or used for training decisions): `eval_samples.py prep`
   writes the 124 turned copies of the 31 judged frames and the 5 unjudged ones;
   `cargo run --release -p fng-cli -- orient <files>` judges them; `eval_samples.py score` prints
   the tables per roll.
