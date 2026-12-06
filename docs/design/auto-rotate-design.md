# Auto-rotate: turn frames upright at import

## Behavior (owner's choices)
- No default rotation. Each frame is judged on its own picture content.
- At import (roll or loose frames), after a frame is detected and converted, the detector looks at the positive. When it is confident, the frame's `geometry.rotation` is set to the upright turn. When it is not, the frame is left as scanned and marked "Check rotation".
- Frame screen, More menu: "Auto-rotate roll" runs the detector again on every frame of the roll except those the photographer turned by hand.
- The mark shows as a small amber "Check rotation" chip on the Frame screen for the current frame and an amber dot on its filmstrip thumbnail. Turning the frame by hand (either rotate button), or the More menu item "Rotation is right", clears it.

## Detector
- Model: DuarteBarbosa "deep-image-orientation-detection" (EfficientNetV2-S, 4 classes), MIT code and weights (https://huggingface.co/DuarteBarbosa/deep-image-orientation-detection), converted to fp16 with batch fixed at 1. File: `/private/tmp/claude-501/s/668397674886/scratchpad/orient/variants/dib_fp16_b1.onnx`, 40 MB, sha256 `7c7b090d72e9976b738dd4a42e3455cfe1f9d52d8bd4fdf1ce0f507b6a1128ce`. Copy it to `crates/fng-orient/model/orientation-fp16.onnx` and commit it, with `crates/fng-orient/model/NOTICE.md` (source URL, upstream commit bca0eea, MIT text and copyright "Copyright (c) 2025 Duarte Barbosa", how the fp16 file was made, the sha256).
- Runtime: `tract-onnx` (pure Rust; must build on Windows MSVC with no native library). A working probe is at `/private/tmp/claude-501/s/668397674886/scratchpad/orient/tractprobe/` (read its `src/main.rs` and `Cargo.toml`); the measuring scripts are in `/private/tmp/claude-501/s/668397674886/scratchpad/orient/scripts/`.
- Preprocessing (must match exactly): RGB 8-bit; if the image is wider than 1.6:1 or taller than 1:1.6, crop the center to 3:2 (or 2:3) first; resize to 416x416 ignoring aspect (bilinear/triangle), crop the center 384x384; divide by 255; normalize with mean 0.485, 0.456, 0.406 and std 0.229, 0.224, 0.225; NCHW float32 `[1,3,384,384]`. Output: 4 logits, softmax; class k means "turn 90*k degrees clockwise to make it upright".
- Four-way check: run the model on the image turned 0, 90, 180 and 270 degrees clockwise; for the copy turned by r, class k votes for upright turn `(k + r/90) mod 4` of the original; average the four re-aligned probability vectors. `turn` is the best class times 90, `confidence` its averaged probability.
- Rule: act only when `confidence >= 0.75` (`ORIENT_MIN_CONFIDENCE`; in practice all four copies agree). Measured on the owner's samples: 112 of 124 trials answered, all right.

## Parts
| Part | Where | Job |
|---|---|---|
| `fng-orient` | new crate `crates/fng-orient` | `pub struct Orienter` (model loaded and optimized once from `include_bytes!`), `Orienter::shared() -> Result<&'static Orienter, String>` (OnceLock), `fn judge(&self, rgb: &[u8], width: u32, height: u32) -> Result<Verdict, String>`, `pub struct Verdict { pub turn: u16, pub confidence: f32 }`, `pub fn decide(v: &Verdict) -> Option<u16>`, `pub const ORIENT_MIN_CONFIDENCE: f32 = 0.75`. Pure functions `preprocess`, `realign` unit-tested without the model. |
| `Geometry.orientation` | `fng-library` model (and TypeScript `Geometry`) | New field, `#[serde(default)]`, values `"unset"` (default, older rolls), `"auto"` (detector turned or confirmed it), `"unsure"` (left as scanned, show the mark), `"manual"` (photographer turned or confirmed it). |
| Import | `app/src-tauri/src/pipeline.rs` `process_pending` | After analysis, render the converted positive of the extracted proxy frame with rotation 0, no flips and zero adjustments, at most 768 px on the long edge, 8-bit sRGB; `judge`; set `rotation` + `orientation`. A detector error marks the frame `unsure` and import carries on. |
| Command | `auto_rotate_roll(roll_id) -> Roll` | Same judgment for every ready frame whose `orientation` is not `"manual"`, from the stored proxy. Refused while an import or export runs (same rule and message style as other jobs). |
| UI | `FrameStep.tsx`, filmstrip, More menu, `api/{types,tauri,mock}.ts` | Chip, dot, "Auto-rotate roll", "Rotation is right". Rotating by hand sets `orientation: "manual"`. "Apply geometry to roll" copies `rotation` and sets the targets `manual`. Redetecting a frame's corners keeps rotation and orientation. |
| CLI | `fng orient <image>...` | Prints `<file> <turn> <confidence>` per image, for measuring. |

## Rules
- The detector sees the picture before rotation and flips; `geometry.rotation` is set so the frame shows upright. Verify the direction of `Geometry.rotation` in the engine (which way is 90) with a test that renders, do not assume. A frame stored with `flip_h` or `flip_v` already set (auto-rotate roll): judge the picture with the flips applied and rotation 0, then set rotation.
- Import must not slow to a crawl in debug builds or tests: `tract` in a debug profile is very slow, so add `[profile.dev.package."*"] opt-level = 2` (or name the tract crates) in the workspace `Cargo.toml`, and let the pipeline take the judge through a small trait or function pointer in `AppState`/arguments so existing pipeline tests use a stub (fixed verdict) and do not load the model. The real model is exercised by `fng-orient`'s own tests.
- The model call is CPU-heavy (about 0.3 s per frame for the four copies); run it inside the existing per-frame work, one judgment at a time is fine (a Mutex or just the shared plan; confirm `tract` plans can be run from several threads, otherwise guard it).
- Interface rules in `CLAUDE.md` apply: one typeface, no italics or uppercase, amber is `--amber`, less-used commands in the More menu.

## Test cases
- `realign`: probabilities `[0,1,0,0]` from the copy turned 90 vote for turn 180; from the copy turned 270 vote for turn 0.
- `preprocess`: a 3000x1000 image is cropped to 1500x1000 at the center before resizing; output length 3*384*384; a mid-gray image gives the expected normalized values per channel.
- `decide`: 0.74 gives None; 0.75 gives Some(turn).
- Model test (in `fng-orient`, runs in CI): a small upright test photo committed under `crates/fng-orient/tests/` (make one that is yours to commit: render a simple synthetic scene is NOT reliable for this model, so instead use a public-domain/CC0 photo under 200 KB and record its source and license in the NOTICE; if none can be fetched with a clear license, mark this test `#[ignore]` and say so) is judged turn 0, and its three rotated copies 90, 180, 270 as the turns that undo them, each with confidence >= 0.75.
- Measurement, not committed: `fng orient` over the 31 files in `/private/tmp/claude-501/s/668397674886/scratchpad/truth.txt` (images in `/private/tmp/claude-501/s/668397674886/scratchpad/pos/`): every frame it answers (confidence >= 0.75) matches the truth; report the count answered. The spike got 28 of 31 as stored answered at this threshold, none wrong; a different count needs explaining.
- Library: a `roll.json` without `orientation` loads as `unset`.
- Pipeline with a stub judge: verdict (90, 0.9) stores rotation 90 and `auto`; verdict (180, 0.5) stores rotation 0 and `unsure`; a judge error stores `unsure`; `auto_rotate_roll` skips a `manual` frame and changes an `unsure` one; refused during an import.
- UI: chip and dot show only for `unsure`; rotate button sets `manual` and hides them; "Rotation is right" sets `manual`; "Auto-rotate roll" calls the command and shows the returned roll; the mock backend implements all of it.
