//! `fng-lr`: measures a negative as Lightroom renders it and describes the conversion as
//! Lightroom develop settings: one inverted point curve per channel and a crop.
//!
//! The tone math is the engine's: frame detection (`detect_frame`), inner-frame measurement
//! (`analyze_inner`) and the neutral automatic profile (`levels` with `Tuning::default()` and
//! zero adjustments). This crate only samples the resulting straight-line curve and turns the
//! detected quadrilateral into a rotated crop rectangle.

use std::path::Path;

use fng_engine::analyze::{analyze_inner, Analysis};
use fng_engine::convert::levels;
use fng_engine::decode::decode_file;
use fng_engine::frame::detect_frame;
use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{Adjust, EngineError, FrameStatus, Geometry, Image16, Tuning};
use serde::Serialize;

/// Version of the JSON this helper prints.
pub const OUTPUT_VERSION: u32 = 1;
/// Evenly spaced samples per curve, before the breakpoints are added.
pub const CURVE_SAMPLES: usize = 16;
/// Share of the frame's width and height trimmed from each side of the crop, as the app's
/// default `Geometry::inset`, so the film edge does not show.
pub const CROP_INSET: f64 = 0.01;
/// The engine's edge percentile for `analyze_inner`, as `Tuning::default()` sets it.
fn edge_percentile() -> f32 {
    Tuning::default().edge_percentile
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Curves {
    pub red: Vec<u32>,
    pub green: Vec<u32>,
    pub blue: Vec<u32>,
}

/// The crop, in fractions of the analyzed image as it was given (upright as displayed).
///
/// `angle` is in degrees, positive when the frame is turned clockwise in the image. The crop is
/// the rectangle `left..right` by `top..bottom` in the image turned by `-angle` about its center
/// (so the frame stands straight), in fractions of the image's width and height. The four
/// `corners` are the same rectangle's TL, TR, BR, BL in fractions of the unturned image.
#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Crop {
    pub left: f64,
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub angle: f64,
    pub corners: [[f64; 2]; 4],
    pub confidence: f64,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
pub struct Output {
    pub version: u32,
    pub curves: Curves,
    pub crop: Option<Crop>,
    pub frame_status: &'static str,
    /// Width and height of the analyzed image in pixels.
    pub size: [u32; 2],
    pub notes: Vec<String>,
}

/// Decodes `path` (JPEG, TIFF or PNG) and analyzes it. RAW files are refused.
pub fn analyze_path(path: &Path, no_crop: bool) -> Result<Output, EngineError> {
    let img = decode_file(path)?;
    if img.width < 16 || img.height < 16 {
        return Err(EngineError::Decode(format!("image too small: {}x{}", img.width, img.height)));
    }
    Ok(analyze_image(&img, no_crop))
}

/// The analysis the plugin applies: frame, levels, curves and crop.
pub fn analyze_image(img: &Image16, no_crop: bool) -> Output {
    let det = detect_frame(img);
    let auto = det.status == FrameStatus::Auto;
    let mut notes = Vec::new();
    let (analysis, crop) = if auto {
        let geom = Geometry { corners: det.corners, status: det.status, confidence: det.confidence, ..Geometry::full() };
        let frame = extract_frame(img, &geom, Interp::Bilinear, None);
        let crop = if no_crop { None } else { Some(crop_from_corners(det.corners, img.width, img.height, det.confidence)) };
        (analyze_inner(&frame, edge_percentile()), crop)
    } else {
        notes.push("frame not found with confidence; measured the middle of the whole picture and set no crop".to_string());
        (analyze_inner(img, edge_percentile()), None)
    };
    Output {
        version: OUTPUT_VERSION,
        curves: curves_for(&analysis),
        crop,
        frame_status: if auto { "auto" } else { "needs_review" },
        size: [img.width, img.height],
        notes,
    }
}

/// The three channel curves for the neutral automatic profile at zero adjustments.
pub fn curves_for(analysis: &Analysis) -> Curves {
    let lv = levels(analysis, &Adjust::default(), &Tuning::default());
    let c = |i: usize| curve_points(lv.black[i] as f64, lv.white[i] as f64);
    Curves { red: c(0), green: c(1), blue: c(2) }
}

/// Positive output 0..1 for a rendered negative value `v` (0..255), as `convert` maps it at zero
/// adjustments: `x = 1 - v / 255`, `y = clamp((x - black) / (white - black), 0, 1)`.
pub fn curve_value(v: f64, black: f64, white: f64) -> f64 {
    let x = 1.0 - v / 255.0;
    ((x - black) / (white - black)).clamp(0.0, 1.0)
}

/// The curve as a flat list `x0, y0, x1, y1, ...` of whole numbers 0..255, x strictly increasing:
/// `CURVE_SAMPLES` evenly spaced inputs plus, for each point where the line meets 0 or 255 inside
/// the range, the whole inputs on both sides of it, so the flat ends stay flat and the straight
/// section stays straight between them. At most 20 points.
pub fn curve_points(black: f64, white: f64) -> Vec<u32> {
    let mut xs: Vec<u32> =
        (0..CURVE_SAMPLES).map(|i| (255.0 * i as f64 / (CURVE_SAMPLES - 1) as f64).round() as u32).collect();
    // Inputs where the line meets 255 (x = white) and 0 (x = black).
    for x in [white, black] {
        let v = 255.0 * (1.0 - x);
        if v > 0.0 && v < 255.0 {
            xs.push(v.floor() as u32);
            xs.push(v.ceil() as u32);
        }
    }
    xs.sort_unstable();
    xs.dedup();
    xs.iter().flat_map(|&x| [x, (255.0 * curve_value(x as f64, black, white)).round() as u32]).collect()
}

/// Rotated crop rectangle for a detected quadrilateral (`corners` TL, TR, BR, BL normalized to
/// a `width` x `height` image): the angle is the mean slope of the four sides, the rectangle the
/// largest axis-aligned one inside the quad once it is turned straight, trimmed by `CROP_INSET`.
pub fn crop_from_corners(corners: [[f32; 2]; 4], width: u32, height: u32, confidence: f32) -> Crop {
    let (w, h) = (width as f64, height as f64);
    let p = corners.map(|q| [q[0] as f64 * w, q[1] as f64 * h]);
    let slope = |a: [f64; 2], b: [f64; 2]| (b[1] - a[1]).atan2(b[0] - a[0]);
    let quarter = std::f64::consts::FRAC_PI_2;
    let theta = (slope(p[0], p[1]) + slope(p[3], p[2]) + slope(p[0], p[3]) - quarter + slope(p[1], p[2]) - quarter) / 4.0;
    let (cx, cy) = (w / 2.0, h / 2.0);
    // Turning by `a` in image coordinates (y down): positive turns clockwise on screen.
    let turn = |q: [f64; 2], a: f64| {
        let (s, c) = a.sin_cos();
        let (dx, dy) = (q[0] - cx, q[1] - cy);
        [cx + dx * c - dy * s, cy + dx * s + dy * c]
    };
    let s = p.map(|q| turn(q, -theta));
    let (mut l, mut r) = (s[0][0].max(s[3][0]), s[1][0].min(s[2][0]));
    let (mut t, mut b) = (s[0][1].max(s[1][1]), s[2][1].min(s[3][1]));
    let (dx, dy) = (CROP_INSET * (r - l), CROP_INSET * (b - t));
    l += dx;
    r -= dx;
    t += dy;
    b -= dy;
    let rect = [[l, t], [r, t], [r, b], [l, b]].map(|q| {
        let u = turn(q, theta);
        [u[0] / w, u[1] / h]
    });
    Crop {
        left: l / w,
        top: t / h,
        right: r / w,
        bottom: b / h,
        angle: theta.to_degrees(),
        corners: rect,
        confidence: confidence as f64,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(c: &[u32]) -> Vec<(u32, u32)> {
        c.chunks(2).map(|p| (p[0], p[1])).collect()
    }

    #[test]
    fn curve_points_shape() {
        let c = curve_points(0.2, 0.7);
        let p = pairs(&c);
        assert!(p.len() <= 20 && p.len() >= 16, "{}", p.len());
        assert!(p.windows(2).all(|w| w[0].0 < w[1].0));
        assert_eq!(p.first().unwrap(), &(0, 255));
        assert_eq!(p.last().unwrap(), &(255, 0));
        // Meets 255 at v = 255 * 0.3 = 76.5 and 0 at v = 255 * 0.8 = 204.
        assert!(p.contains(&(76, 255)) && p.contains(&(204, 0)), "{p:?}");
        assert!(p.iter().all(|&(x, y)| x <= 255 && y <= 255));
    }

    #[test]
    fn curve_points_outside_range_has_no_breakpoints() {
        let p = pairs(&curve_points(-0.1, 1.1));
        assert_eq!(p.len(), 16);
        assert!(p.iter().all(|&(_, y)| y > 0 && y < 255));
    }

    #[test]
    fn crop_axis_aligned() {
        let c = crop_from_corners([[0.1, 0.2], [0.9, 0.2], [0.9, 0.8], [0.1, 0.8]], 1000, 500, 0.9);
        assert!(c.angle.abs() < 1e-9);
        assert!((c.left - 0.108).abs() < 1e-6 && (c.right - 0.892).abs() < 1e-6);
        assert!((c.top - 0.206).abs() < 1e-6 && (c.bottom - 0.794).abs() < 1e-6);
        assert!((c.corners[0][0] - 0.108).abs() < 1e-6 && (c.corners[2][1] - 0.794).abs() < 1e-6);
    }

    #[test]
    fn crop_turned_rectangle() {
        // A 600 x 400 rectangle turned 3 degrees clockwise about the center of a 1000 x 800 image.
        let (w, h) = (1000.0f64, 800.0f64);
        let a = 3f64.to_radians();
        let q = [[-300.0, -200.0], [300.0, -200.0], [300.0, 200.0], [-300.0, 200.0]].map(|[x, y]: [f64; 2]| {
            [((500.0 + x * a.cos() - y * a.sin()) / w) as f32, ((400.0 + x * a.sin() + y * a.cos()) / h) as f32]
        });
        let c = crop_from_corners(q, 1000, 800, 0.8);
        assert!((c.angle - 3.0).abs() < 0.01, "{}", c.angle);
        assert!((c.left - (200.0 + 6.0) / w).abs() < 1e-3, "{}", c.left);
        assert!((c.top - (200.0 + 4.0) / h).abs() < 1e-3, "{}", c.top);
        for (k, g) in c.corners.iter().enumerate() {
            let want = q[k];
            assert!((g[0] - want[0] as f64).abs() < 0.01 && (g[1] - want[1] as f64).abs() < 0.01, "{k}: {g:?} {want:?}");
        }
    }
}
