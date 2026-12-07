# Auto-rotate: turn frames upright at import

## Behavior (owner's choices)
- No default rotation. Each frame is judged on its own picture content.
- At import (roll or loose frames), after a frame is detected and converted, the detector looks at the positive. When it is confident, the frame's `geometry.rotation` is set to the upright turn. When it is not, the frame is left as scanned and marked "Check rotation".
- Frame screen, More menu: "Auto-rotate roll" runs the detector again on every frame of the roll except those the photographer turned by hand.
- The mark shows as a small amber "Check rotation" chip on the Frame screen for the current frame and an amber dot on its filmstrip thumbnail. Turning the frame by hand (either rotate button), or the More menu item "Rotation is right", clears it.

## Detector
- Model (since 2026-12-06): `crates/fng-orient/model/orientation.bin`, a MobileNetV3-large with a one-layer 4-class head (about 3 M weights, 5.9 MB as f16), trained for this project on CC BY 2.0 Open Images photographs and photographs supplied by the owner, distilled from the first model (DuarteBarbosa "deep-image-orientation-detection", EfficientNetV2-S, MIT, 40 MB, run with `tract-onnx`, which it replaced to cut about 58 MB from the app). Sources, licenses and sha256 in `crates/fng-orient/model/NOTICE.md`; scripts and steps in `crates/fng-orient/training/README.md`.
- Runtime: `crates/fng-orient/src/net.rs`, a hand-written forward pass in plain Rust (no dependency; builds on Windows MSVC with `+crt-static`). Its unit test checks it against onnxruntime's logits within 1e-3.
- Preprocessing (must match training): RGB 8-bit; if the image is wider than 1.6:1 or taller than 1:1.6, crop the center to 3:2 (or 2:3) first; resize to 224x224 ignoring aspect (triangle filter); divide by 255; normalize with mean 0.485, 0.456, 0.406 and std 0.229, 0.224, 0.225; NCHW float32 `[1,3,224,224]`. Output: 4 logits, softmax; class k means "turn 90*k degrees clockwise to make it upright". The picture is resized once and the small copy is turned for the four-way check.
- Four-way check: run the model on the image turned 0, 90, 180 and 270 degrees clockwise; for the copy turned by r, class k votes for upright turn `(k + r/90) mod 4` of the original; average the four re-aligned probability vectors. `turn` is the best class times 90, `confidence` its averaged probability.
- Rule: act only when `confidence >= ORIENT_MIN_CONFIDENCE` (0.86). The threshold is the lowest at which held-out validation (whole pictures as the app sees them, film-like augmentation, four-way check) has at most 0.5% wrong among answered pictures and the owner's 124 sample trials have none wrong. Measured on the owner's samples: 96 of 124 trials answered, none wrong (kodakGold 32/40, lomography 36/44, 35mm 28/40); validation four-way accuracy 93.1%, 69.9% answered at 0.86 with 0.42% of those wrong. (The first model, at 0.75: 112 of 124 answered, all right.)

## Parts
| Part | Where | Job |
|---|---|---|
| `fng-orient` | new crate `crates/fng-orient` | `pub struct Orienter` (model loaded and optimized once from `include_bytes!`), `Orienter::shared() -> Result<&'static Orienter, String>` (OnceLock), `fn judge(&self, rgb: &[u8], width: u32, height: u32) -> Result<Verdict, String>`, `pub struct Verdict { pub turn: u16, pub confidence: f32 }`, `pub fn decide(v: &Verdict) -> Option<u16>`, `pub const ORIENT_MIN_CONFIDENCE: f32` (0.75 for the first model; see Rule). Pure functions `preprocess`, `realign` unit-tested without the model. |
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
- `preprocess`: a 3000x1000 image is cropped to 1500x1000 at the center before resizing; output length 3*SIDE*SIDE; a mid-gray image gives the expected normalized values per channel.
- `decide`: just below `ORIENT_MIN_CONFIDENCE` gives None; at it, Some(turn).
- Model test (in `fng-orient`, runs in CI): a small upright test photo committed under `crates/fng-orient/tests/` (make one that is yours to commit: render a simple synthetic scene is NOT reliable for this model, so instead use a public-domain/CC0 photo under 200 KB and record its source and license in the NOTICE; if none can be fetched with a clear license, mark this test `#[ignore]` and say so) is judged turn 0, and its three rotated copies 90, 180, 270 as the turns that undo them, each with confidence >= 0.75.
- Measurement, not committed: `fng orient` over the 31 files in `/private/tmp/claude-501/s/668397674886/scratchpad/truth.txt` (images in `/private/tmp/claude-501/s/668397674886/scratchpad/pos/`): every frame it answers (confidence >= 0.75) matches the truth; report the count answered. The spike got 28 of 31 as stored answered at this threshold, none wrong; a different count needs explaining.
- Library: a `roll.json` without `orientation` loads as `unset`.
- Pipeline with a stub judge: verdict (90, 0.9) stores rotation 90 and `auto`; verdict (180, 0.5) stores rotation 0 and `unsure`; a judge error stores `unsure`; `auto_rotate_roll` skips a `manual` frame and changes an `unsure` one; refused during an import.
- UI: chip and dot show only for `unsure`; rotate button sets `manual` and hides them; "Rotation is right" sets `manual`; "Auto-rotate roll" calls the command and shows the returned roll; the mock backend implements all of it.
