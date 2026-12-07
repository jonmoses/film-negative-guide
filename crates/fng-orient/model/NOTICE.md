# orientation.bin

The picture-orientation model the importer uses to turn frames upright. It was trained for Film
Negative Guide; the scripts that made it are in `../training/` (see its README).

- What it is: MobileNetV3-large (the torchvision layout) with its classifier replaced by one
  fully connected layer (960 to 4), 2,975,796 weights. Class k means "turn 90 * k degrees
  clockwise to make the picture upright". Input 224 x 224 RGB.
  BatchNorm is folded into the convolutions and the weights are stored as f16 in the flat format
  described at the top of `src/net.rs`, which runs it (plain Rust, no runtime dependency).
- This file: 5,929,836 bytes, sha256 `3ffda2f2df0712d371b6a1d09930c8429319def85b763b4701672b14c85e75e6`.
- Base weights: torchvision's ImageNet-1k weights for MobileNetV3 (`IMAGENET1K_V1`; torchvision
  is BSD-3-Clause). Those weights were trained on ImageNet, whose images are licensed for
  non-commercial research; the teacher also started from ImageNet weights.
- Training pictures (upright photographs, turned 0/90/180/270 degrees for the labels):
  - Open Images (Google), 186,465 photographs from the V4/V5 "boxable" training split (70,000
    and then the next 130,000 IDs of one seeded random order) whose listed license is
    CC BY 2.0 (https://creativecommons.org/licenses/by/2.0/) and whose `Rotation` is 0, kept only
    when the previous model judged them upright with probability >= 0.9. Open Images states: "The
    images are listed as having a CC BY 2.0 license" and that Google makes "no representations or
    warranties regarding the license status of each image"
    (https://storage.googleapis.com/openimages/web/factsfigures_v7.html, read 2026-12-06). The
    image IDs are reproducible from the published CSVs with `training/download_oi.py`; each
    image's author and source page (for CC BY 2.0 attribution) are listed in those CSVs
    (`Author`, `AuthorProfileURL`, `Title`, `OriginalLandingURL`).
  - Photographs supplied by the project owner.
- Teacher: the previous model, "deep-image-orientation-detection" by Duarte Barbosa (MIT code and
  weights, https://huggingface.co/DuarteBarbosa/deep-image-orientation-detection, upstream file
  `orientation_model_v2_0.9882.onnx`, sha256
  `cffe911c1dff47fbfbbd90110aaab9c07134645c460d35b3ae8832079bea91ba`; EfficientNetV2-S, itself
  fine-tuned from ImageNet weights). It filtered the training pictures and its probabilities on
  each training view were the soft labels this model was distilled from. Its MIT license text is
  kept below. It was shipped here as `orientation-fp16.onnx` (40 MB) before this model replaced it.
- Validation (never trained on): 5,111 Open Images validation-split photographs (same license
  rule) and photographs supplied by the project owner.

## Test photo

`tests/upright.jpg` is "Herzog-Friedrich-Straße in Innsbruck's Historic Old Town, Austria" by
Wilfredo Rodríguez (Wilfredor), released under CC0 1.0 (public domain dedication),
https://commons.wikimedia.org/wiki/File:Herzog-Friedrich-Stra%C3%9Fe_in_Innsbruck%27s_Historic_Old_Town,_Austria.jpg
(scaled down to 640 x 426).

## Teacher model license (MIT)

MIT License

Copyright (c) 2025 Duarte Barbosa

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
