//! Which way up a picture is: a 4-class orientation model run with `tract`.
//!
//! The model (see `model/NOTICE.md`) answers class k for "turn 90 * k degrees clockwise to make
//! it upright". `Orienter::judge` runs it on the picture turned 0, 90, 180 and 270 degrees and
//! averages the four answers, re-aligned to the original.

use std::sync::OnceLock;

use image::imageops::{self, FilterType};
use image::{ImageBuffer, Rgb, RgbImage};
use tract_onnx::prelude::*;

/// Act on a verdict only at or above this averaged probability.
pub const ORIENT_MIN_CONFIDENCE: f32 = 0.75;

/// Model input side, after resizing to `RESIZE` square and cropping the center.
pub const SIDE: usize = 384;
const RESIZE: u32 = 416;
const MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const STD: [f32; 3] = [0.229, 0.224, 0.225];
/// Wider (or taller) than this is cropped to 3:2 (or 2:3) at the center first.
const CROP_ABOVE: f64 = 1.6;

static MODEL: &[u8] = include_bytes!("../model/orientation-fp16.onnx");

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

type Plan = Arc<TypedRunnableModel>;

pub struct Orienter {
    plan: Plan,
}

static SHARED: OnceLock<Result<Orienter, String>> = OnceLock::new();

impl Orienter {
    /// Loads and optimizes the embedded model.
    pub fn new() -> Result<Orienter, String> {
        let plan = tract_onnx::onnx()
            .model_for_read(&mut std::io::Cursor::new(MODEL))
            .and_then(|m| m.with_input_fact(0, f32::fact([1, 3, SIDE, SIDE]).into()))
            .and_then(|m| m.into_optimized())
            .and_then(|m| m.into_runnable())
            .map_err(|e| format!("orientation model: {e}"))?;
        Ok(Orienter { plan })
    }

    /// The model, loaded once per process. The plan is `Sync`; each run gets its own state, so
    /// several threads may judge at once.
    pub fn shared() -> Result<&'static Orienter, String> {
        SHARED.get_or_init(Orienter::new).as_ref().map_err(Clone::clone)
    }

    /// Softmax probabilities of the four classes for one preprocessed input.
    fn probabilities(&self, input: Vec<f32>) -> Result<[f32; 4], String> {
        let tensor = Tensor::from_shape(&[1, 3, SIDE, SIDE], &input).map_err(|e| e.to_string())?;
        let out = self.plan.run(tvec!(tensor.into())).map_err(|e| format!("orientation model: {e}"))?;
        let view = out[0].to_plain_array_view::<f32>().map_err(|e| e.to_string())?;
        let logits: Vec<f32> = view.iter().copied().collect();
        if logits.len() != 4 {
            return Err(format!("orientation model: {} outputs, expected 4", logits.len()));
        }
        Ok(softmax([logits[0], logits[1], logits[2], logits[3]]))
    }

    /// Judges an 8-bit RGB picture, `rgb.len() == width * height * 3`.
    pub fn judge(&self, rgb: &[u8], width: u32, height: u32) -> Result<Verdict, String> {
        let img: RgbImage = ImageBuffer::from_raw(width, height, rgb.to_vec())
            .filter(|_| width > 0 && height > 0)
            .ok_or_else(|| format!("orientation: {width} x {height} does not match {} bytes", rgb.len()))?;
        let mut sum = [0f32; 4];
        for steps in 0..4 {
            let turned = match steps {
                0 => img.clone(),
                1 => imageops::rotate90(&img),
                2 => imageops::rotate180(&img),
                _ => imageops::rotate270(&img),
            };
            let (w, h) = turned.dimensions();
            let p = realign(self.probabilities(preprocess(turned.as_raw(), w, h))?, steps);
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

/// The model input for an 8-bit RGB picture: center crop (`crop_box`), resize to 416 x 416
/// ignoring aspect (triangle filter), center 384 x 384, scaled to 0..1 and normalized per
/// channel; NCHW `[1, 3, 384, 384]`, flattened.
pub fn preprocess(rgb: &[u8], width: u32, height: u32) -> Vec<f32> {
    let img: RgbImage = ImageBuffer::from_raw(width, height, rgb.to_vec()).expect("rgb.len() == width * height * 3");
    let (x, y, w, h) = crop_box(width, height);
    let cropped = imageops::crop_imm(&img, x, y, w, h).to_image();
    let resized = imageops::resize(&cropped, RESIZE, RESIZE, FilterType::Triangle);
    let off = (RESIZE - SIDE as u32) / 2;
    let mut out = vec![0f32; 3 * SIDE * SIDE];
    for yy in 0..SIDE {
        for xx in 0..SIDE {
            let Rgb(px) = *resized.get_pixel(off + xx as u32, off + yy as u32);
            for c in 0..3 {
                out[c * SIDE * SIDE + yy * SIDE + xx] = (px[c] as f32 / 255.0 - MEAN[c]) / STD[c];
            }
        }
    }
    out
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
        assert_eq!(out.len(), 3 * 384 * 384);
        for c in 0..3 {
            let white = (1.0 - MEAN[c]) / STD[c];
            assert!(out[c * SIDE * SIDE..(c + 1) * SIDE * SIDE].iter().all(|v| (v - white).abs() < 1e-5), "channel {c}");
        }
    }

    #[test]
    fn preprocess_mid_gray_normalizes_per_channel() {
        let rgb = vec![128u8; 600 * 400 * 3];
        let out = preprocess(&rgb, 600, 400);
        assert_eq!(out.len(), 3 * 384 * 384);
        let expect = [(128.0 / 255.0 - 0.485) / 0.229, (128.0 / 255.0 - 0.456) / 0.224, (128.0 / 255.0 - 0.406) / 0.225];
        for c in 0..3 {
            let v = out[c * SIDE * SIDE + 1000];
            assert!((v - expect[c]).abs() < 1e-5, "channel {c}: {v} vs {}", expect[c]);
        }
        assert!((expect[0] - 0.0741).abs() < 1e-3 && (expect[1] - 0.2051).abs() < 1e-3 && (expect[2] - 0.4265).abs() < 1e-3);
    }

    #[test]
    fn decide_threshold() {
        assert_eq!(decide(&Verdict { turn: 90, confidence: 0.74 }), None);
        assert_eq!(decide(&Verdict { turn: 90, confidence: 0.75 }), Some(90));
        assert_eq!(decide(&Verdict { turn: 270, confidence: 1.0 }), Some(270));
    }

    #[test]
    fn judge_refuses_a_wrong_buffer() {
        let o = Orienter::shared().unwrap();
        assert!(o.judge(&[0u8; 10], 2, 2).is_err());
    }
}
