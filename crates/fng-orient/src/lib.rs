//! Which way up a picture is: a small 4-class orientation network (`net`, MobileNetV3-large with a
//! one-layer head, trained for this project), run in plain Rust.
//!
//! The model (see `model/NOTICE.md`) answers class k for "turn 90 * k degrees clockwise to make
//! it upright". `Orienter::judge` runs it on the picture turned 0, 90, 180 and 270 degrees and
//! averages the four answers, re-aligned to the original.

mod net;

use std::sync::OnceLock;

use image::imageops::{self, FilterType};
use image::{ImageBuffer, Rgb, RgbImage};

use net::Net;

/// Act on a verdict only at or above this averaged probability.
pub const ORIENT_MIN_CONFIDENCE: f32 = 0.86;

/// Model input side: the picture (after `crop_box`) is resized to `SIDE` x `SIDE`.
pub const SIDE: usize = 224;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];
/// Wider (or taller) than this is cropped to 3:2 (or 2:3) at the center first.
const CROP_ABOVE: f64 = 1.6;

static MODEL: &[u8] = include_bytes!("../model/orientation.bin");

/// `turn`: 0, 90, 180 or 270, the clockwise turn that makes the picture upright.
/// `confidence`: its probability averaged over the four turned copies, 0..1.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Verdict {
    pub turn: u16,
    pub confidence: f32,
}

/// The upright turn when the verdict is confident enough to act on.
pub fn decide(v: &Verdict) -> Option<u16> {
    (v.confidence >= ORIENT_MIN_CONFIDENCE).then_some(v.turn)
}

pub struct Orienter {
    net: Net,
}

static SHARED: OnceLock<Result<Orienter, String>> = OnceLock::new();

impl Orienter {
    /// Loads the embedded weights.
    pub fn new() -> Result<Orienter, String> {
        Ok(Orienter { net: Net::from_bytes(MODEL).map_err(|e| format!("orientation model: {e}"))? })
    }

    /// The model, loaded once per process. Running it only reads the weights, so several threads
    /// may judge at once.
    pub fn shared() -> Result<&'static Orienter, String> {
        SHARED.get_or_init(Orienter::new).as_ref().map_err(Clone::clone)
    }

    /// Softmax probabilities of the four classes for one preprocessed input.
    fn probabilities(&self, input: &[f32]) -> Result<[f32; 4], String> {
        let logits = self.net.run(input, SIDE);
        if logits.len() != 4 {
            return Err(format!("orientation model: {} outputs, expected 4", logits.len()));
        }
        Ok(softmax([logits[0], logits[1], logits[2], logits[3]]))
    }

    /// Judges an 8-bit RGB picture, `rgb.len() == width * height * 3`. The picture is cropped and
    /// resized once (`shrink`); the four turned copies are turns of that small picture.
    pub fn judge(&self, rgb: &[u8], width: u32, height: u32) -> Result<Verdict, String> {
        if width == 0 || height == 0 || rgb.len() != width as usize * height as usize * 3 {
            return Err(format!("orientation: {width} x {height} does not match {} bytes", rgb.len()));
        }
        let small = shrink(rgb, width, height);
        let mut sum = [0f32; 4];
        for steps in 0..4 {
            let turned = match steps {
                0 => small.clone(),
                1 => imageops::rotate90(&small),
                2 => imageops::rotate180(&small),
                _ => imageops::rotate270(&small),
            };
            let p = realign(self.probabilities(&normalize(&turned))?, steps);
            for k in 0..4 {
                sum[k] += p[k] / 4.0;
            }
        }
        let best = (0..4).max_by(|&a, &b| sum[a].total_cmp(&sum[b])).unwrap_or(0);
        Ok(Verdict { turn: best as u16 * 90, confidence: sum[best] })
    }
}

fn softmax(x: [f32; 4]) -> [f32; 4] {
    let m = x.iter().copied().fold(f32::MIN, f32::max);
    let e = x.map(|v| (v - m).exp());
    let s: f32 = e.iter().sum();
    e.map(|v| v / s)
}

/// Probabilities from a copy turned `steps * 90` degrees clockwise, as votes for the upright
/// turn of the original: class k of the copy votes for turn `(k + steps) mod 4`.
pub fn realign(p: [f32; 4], steps: usize) -> [f32; 4] {
    let mut out = [0f32; 4];
    for (k, v) in p.iter().enumerate() {
        out[(k + steps) % 4] = *v;
    }
    out
}

/// The center crop applied before resizing: `(x, y, width, height)`. A picture wider than 1.6:1
/// keeps its center 3:2, taller than 1:1.6 its center 2:3; anything else is kept whole.
pub fn crop_box(width: u32, height: u32) -> (u32, u32, u32, u32) {
    let (w, h) = (width as f64, height as f64);
    if w > CROP_ABOVE * h {
        let cw = ((h * 1.5).round() as u32).min(width);
        ((width - cw) / 2, 0, cw, height)
    } else if h > CROP_ABOVE * w {
        let ch = ((w * 1.5).round() as u32).min(height);
        (0, (height - ch) / 2, width, ch)
    } else {
        (0, 0, width, height)
    }
}

/// The picture the model looks at: center crop (`crop_box`), then resized to `SIDE` x `SIDE`
/// ignoring aspect (triangle filter).
fn shrink(rgb: &[u8], width: u32, height: u32) -> RgbImage {
    let img: RgbImage = ImageBuffer::from_raw(width, height, rgb.to_vec()).expect("rgb.len() == width * height * 3");
    let (x, y, w, h) = crop_box(width, height);
    let cropped = imageops::crop_imm(&img, x, y, w, h).to_image();
    imageops::resize(&cropped, SIDE as u32, SIDE as u32, FilterType::Triangle)
}

/// A `SIDE` x `SIDE` picture scaled to 0..1 and normalized per channel; channels first, flattened.
fn normalize(img: &RgbImage) -> Vec<f32> {
    let mut out = vec![0f32; 3 * SIDE * SIDE];
    for (i, Rgb(px)) in img.pixels().enumerate() {
        for c in 0..3 {
            out[c * SIDE * SIDE + i] = (px[c] as f32 / 255.0 - MEAN[c]) / STD[c];
        }
    }
    out
}

/// The model input for an 8-bit RGB picture: `crop_box`, resize to 224 x 224 ignoring aspect
/// (triangle filter), scaled to 0..1 and normalized per channel; NCHW `[1, 3, 224, 224]`, flattened.
pub fn preprocess(rgb: &[u8], width: u32, height: u32) -> Vec<f32> {
    normalize(&shrink(rgb, width, height))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn realign_votes_for_the_original_turn() {
        assert_eq!(realign([0.0, 1.0, 0.0, 0.0], 1), [0.0, 0.0, 1.0, 0.0]);
        assert_eq!(realign([0.0, 1.0, 0.0, 0.0], 3), [1.0, 0.0, 0.0, 0.0]);
        assert_eq!(realign([0.1, 0.2, 0.3, 0.4], 0), [0.1, 0.2, 0.3, 0.4]);
    }

    #[test]
    fn crop_box_keeps_center_3_2() {
        assert_eq!(crop_box(3000, 1000), (750, 0, 1500, 1000));
        assert_eq!(crop_box(1000, 3000), (0, 750, 1000, 1500));
        assert_eq!(crop_box(1500, 1000), (0, 0, 1500, 1000));
        assert_eq!(crop_box(1600, 1000), (0, 0, 1600, 1000));
    }

    #[test]
    fn preprocess_crops_wide_pictures_at_the_center() {
        // 3000 x 1000: left and right quarters black, center half white. Only the center
        // 1500 x 1000 (white) survives the crop, so every value is white's.
        let (w, h) = (3000u32, 1000u32);
        let mut rgb = vec![0u8; (w * h * 3) as usize];
        for y in 0..h {
            for x in 750..2250 {
                let i = ((y * w + x) * 3) as usize;
                rgb[i..i + 3].copy_from_slice(&[255, 255, 255]);
            }
        }
        let out = preprocess(&rgb, w, h);
        assert_eq!(out.len(), 3 * 224 * 224);
        for c in 0..3 {
            let white = (1.0 - MEAN[c]) / STD[c];
            assert!(out[c * SIDE * SIDE..(c + 1) * SIDE * SIDE].iter().all(|v| (v - white).abs() < 1e-5), "channel {c}");
        }
    }

    #[test]
    fn preprocess_mid_gray_normalizes_per_channel() {
        let rgb = vec![128u8; 600 * 400 * 3];
        let out = preprocess(&rgb, 600, 400);
        assert_eq!(out.len(), 3 * 224 * 224);
        let expect = [(128.0 / 255.0 - 0.485) / 0.229, (128.0 / 255.0 - 0.456) / 0.224, (128.0 / 255.0 - 0.406) / 0.225];
        for c in 0..3 {
            let v = out[c * SIDE * SIDE + 1000];
            assert!((v - expect[c]).abs() < 1e-5, "channel {c}: {v} vs {}", expect[c]);
        }
        assert!((expect[0] - 0.0741).abs() < 1e-3 && (expect[1] - 0.2051).abs() < 1e-3 && (expect[2] - 0.4265).abs() < 1e-3);
    }

    #[test]
    fn decide_threshold() {
        assert_eq!(decide(&Verdict { turn: 90, confidence: 0.85 }), None);
        assert_eq!(decide(&Verdict { turn: 90, confidence: 0.86 }), Some(90));
        assert_eq!(decide(&Verdict { turn: 270, confidence: 1.0 }), Some(270));
    }

    /// The Rust forward pass gives onnxruntime's logits (on the reference ONNX with the same
    /// weights, `training/ref_logits.py`) for two synthetic inputs.
    #[test]
    fn net_matches_reference_logits() {
        let net = Net::from_bytes(MODEL).unwrap();
        let n = 3 * SIDE * SIDE;
        let inputs: [Vec<f32>; 2] = [
            (0..n).map(|i| (2.0 * (0.001 * i as f64).sin()) as f32).collect(),
            (0..n).map(|i| (1.5 * (0.0007 * i as f64).cos()) as f32).collect(),
        ];
        for (input, want) in inputs.iter().zip(REFERENCE_LOGITS) {
            let got = net.run(input, SIDE);
            for (g, w) in got.iter().zip(want) {
                assert!((g - w).abs() < 1e-3, "{got:?} vs {want:?}");
            }
        }
    }

    const REFERENCE_LOGITS: [[f32; 4]; 2] = [[-0.140535, 0.525069, -0.572397, 0.857395], [-0.503817, 0.592607, -0.255185, 0.741336]];

    #[test]
    fn judge_refuses_a_wrong_buffer() {
        let o = Orienter::shared().unwrap();
        assert!(o.judge(&[0u8; 10], 2, 2).is_err());
    }
}
