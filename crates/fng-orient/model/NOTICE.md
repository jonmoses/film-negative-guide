# orientation-fp16.onnx

The picture-orientation model the importer uses to turn frames upright.

- Source: "deep-image-orientation-detection" by Duarte Barbosa,
  https://huggingface.co/DuarteBarbosa/deep-image-orientation-detection
  (code: https://github.com/duartebarbosadev/deep-image-orientation-detection, commit
  `bca0eea48e99f26247813a598b1a76e3c5d9516a`). EfficientNetV2-S, 4 classes; class k means
  "turn 90 * k degrees clockwise to make the picture upright". Code and weights are MIT.
- Upstream file: `orientation_model_v2_0.9882.onnx`
  (sha256 `cffe911c1dff47fbfbbd90110aaab9c07134645c460d35b3ae8832079bea91ba`).
- How this file was made: converted to float16 weights with input and output kept as float32
  (`onnxconverter_common.float16.convert_float_to_float16(model, keep_io_types=True)`), then the
  batch dimension of the input and output fixed at 1 and the stored `value_info` removed (so
  `tract` can type the graph). Nothing else was changed.
- This file: 40 MB, sha256 `7c7b090d72e9976b738dd4a42e3455cfe1f9d52d8bd4fdf1ce0f507b6a1128ce`.

## Test photo

`tests/upright.jpg` is "Herzog-Friedrich-Straße in Innsbruck's Historic Old Town, Austria" by
Wilfredo Rodríguez (Wilfredor), released under CC0 1.0 (public domain dedication),
https://commons.wikimedia.org/wiki/File:Herzog-Friedrich-Stra%C3%9Fe_in_Innsbruck%27s_Historic_Old_Town,_Austria.jpg
(scaled down to 640 x 426).

## License (MIT)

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
