//! `fng-lr` on generated negatives: curves, crop, the command line, and a rendering check that
//! the three curves reproduce the engine's own conversion.

use std::path::Path;
use std::process::Command;

use fng_engine::analyze::analyze_inner;
use fng_engine::convert::convert;
use fng_engine::decode::decode_file;
use fng_engine::frame::detect_frame;
use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{Adjust, FrameStatus, Geometry, Image16, Tuning};
use fng_lr::{analyze_image, analyze_path, CROP_INSET};
use image::{ImageBuffer, Rgb};

const W: u32 = 1000;
const H: u32 = 700;
/// The negative's picture values per channel, as rendered 0..1: red, green, blue.
const RANGES: [(f64, f64); 3] = [(0.25, 0.70), (0.18, 0.60), (0.12, 0.48)];
/// Clear film base around the picture: orange, brighter than any picture value.
const BASE: [f64; 3] = [0.90, 0.80, 0.55];

fn hash(a: i64, b: i64, c: i64) -> f64 {
    let mut z = (a as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (b as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F)
        ^ (c as u64).wrapping_mul(0x1656_67B1_9E37_79F9);
    z ^= z >> 31;
    z = z.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z ^= z >> 29;
    (z >> 11) as f64 / (1u64 << 53) as f64
}

fn inside(q: &[[f64; 2]; 4], x: f64, y: f64) -> bool {
    (0..4).all(|i| {
        let (a, b) = (q[i], q[(i + 1) % 4]);
        (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) >= 0.0
    })
}

/// The picture: a 560 x 380 rectangle about the center, turned `degrees` clockwise, in pixels.
fn picture(degrees: f64) -> [[f64; 2]; 4] {
    let a = degrees.to_radians();
    let (cx, cy) = (W as f64 / 2.0, H as f64 / 2.0);
    [[-280.0, -190.0], [280.0, -190.0], [280.0, 190.0], [-280.0, 190.0]]
        .map(|[x, y]: [f64; 2]| [cx + x * a.cos() - y * a.sin(), cy + x * a.sin() + y * a.cos()])
}

/// A scan of a negative in a holder: dark holder outside a 12% margin, film base, and a picture
/// of 8-pixel blocks whose channels are spread uniformly over `RANGES`.
fn negative(degrees: f64) -> ImageBuffer<Rgb<u8>, Vec<u8>> {
    let q = picture(degrees);
    let m = 0.12;
    ImageBuffer::from_fn(W, H, |x, y| {
        let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
        let c: [f64; 3] = if fx < m * W as f64 || fx > (1.0 - m) * W as f64 || fy < m * H as f64 || fy > (1.0 - m) * H as f64 {
            [0.05; 3]
        } else if inside(&q, fx, fy) {
            let (bx, by) = ((fx / 8.0).floor() as i64, (fy / 8.0).floor() as i64);
            [0, 1, 2].map(|c| RANGES[c].0 + (RANGES[c].1 - RANGES[c].0) * hash(bx, by, c as i64))
        } else {
            BASE
        };
        Rgb(c.map(|v| (v * 255.0).round() as u8))
    })
}

fn save(img: &ImageBuffer<Rgb<u8>, Vec<u8>>, dir: &Path, name: &str) -> std::path::PathBuf {
    let path = dir.join(name);
    img.save(&path).unwrap();
    path
}

fn pairs(c: &[u32]) -> Vec<(u32, u32)> {
    c.chunks(2).map(|p| (p[0], p[1])).collect()
}

/// The curve as a point curve behaves when sampled: linear between its points.
fn lookup(curve: &[u32], v: f64) -> f64 {
    let p = pairs(curve);
    if v <= p[0].0 as f64 {
        return p[0].1 as f64;
    }
    for w in p.windows(2) {
        let ((x0, y0), (x1, y1)) = (w[0], w[1]);
        if v <= x1 as f64 {
            let t = (v - x0 as f64) / (x1 - x0) as f64;
            return y0 as f64 + t * (y1 as f64 - y0 as f64);
        }
    }
    p.last().unwrap().1 as f64
}

#[test]
fn curves_meet_the_known_points() {
    let dir = tempfile::tempdir().unwrap();
    let out = analyze_path(&save(&negative(0.0), dir.path(), "n.png"), false).unwrap();
    assert_eq!(out.frame_status, "auto");
    let t = Tuning::default();
    for (c, curve) in [&out.curves.red, &out.curves.green, &out.curves.blue].into_iter().enumerate() {
        let p = pairs(curve);
        assert!(p.len() <= 20, "{c}: {} points", p.len());
        assert!(p.windows(2).all(|w| w[0].0 < w[1].0), "{c}: x not increasing");
        assert!(p.iter().all(|&(x, y)| x <= 255 && y <= 255));
        // In inverted values x = 1 - v the picture spans lo..hi; the neutral profile leaves room.
        let (lo, hi) = (1.0 - RANGES[c].1, 1.0 - RANGES[c].0);
        let black = lo - t.black_room as f64 * (hi - lo);
        let white = hi + t.white_room as f64 * (hi - lo);
        let (at_255, at_0) = (255.0 * (1.0 - white), 255.0 * (1.0 - black));
        let last_255 = p.iter().filter(|q| q.1 == 255).map(|q| q.0).max().unwrap() as f64;
        let first_0 = p.iter().filter(|q| q.1 == 0).map(|q| q.0).min().unwrap() as f64;
        assert!((last_255 - at_255).abs() <= 1.0, "{c}: meets 255 at {last_255}, want {at_255:.1}");
        assert!((first_0 - at_0).abs() <= 1.0, "{c}: meets 0 at {first_0}, want {at_0:.1}");
    }
}

#[test]
fn crop_matches_the_known_frame() {
    for degrees in [0.0, 2.0, -1.5] {
        let dir = tempfile::tempdir().unwrap();
        let out = analyze_path(&save(&negative(degrees), dir.path(), "n.png"), false).unwrap();
        assert_eq!(out.frame_status, "auto", "{degrees}");
        let crop = out.crop.expect("crop");
        assert!((crop.angle - degrees).abs() < 0.3, "{degrees}: angle {}", crop.angle);
        // The known frame, trimmed by the inset the crop leaves.
        let q = picture(degrees);
        let (cx, cy) = (W as f64 / 2.0, H as f64 / 2.0);
        let k = 1.0 - 2.0 * CROP_INSET;
        for i in 0..4 {
            let want = [(cx + k * (q[i][0] - cx)) / W as f64, (cy + k * (q[i][1] - cy)) / H as f64];
            let got = crop.corners[i];
            assert!(
                (got[0] - want[0]).abs() < 0.01 && (got[1] - want[1]).abs() < 0.01,
                "{degrees}: corner {i} {got:?} want {want:?}"
            );
        }
    }
}

/// The three curves, applied as 8-bit lookups with linear interpolation between points, give
/// the engine's own conversion at zero adjustments.
#[test]
fn curves_reproduce_the_engine_conversion() {
    let dir = tempfile::tempdir().unwrap();
    let path = save(&negative(1.0), dir.path(), "n.png");
    let img: Image16 = decode_file(&path).unwrap();
    let out = analyze_image(&img, false);
    let det = detect_frame(&img);
    assert_eq!(det.status, FrameStatus::Auto);
    let geom = Geometry { corners: det.corners, status: det.status, confidence: det.confidence, ..Geometry::full() };
    let frame = extract_frame(&img, &geom, Interp::Bilinear, None);
    let analysis = analyze_inner(&frame, Tuning::default().edge_percentile);
    let positive = convert(&frame, &analysis, &Adjust::default(), &Tuning::default());
    let curves = [&out.curves.red, &out.curves.green, &out.curves.blue];
    let mut sum = 0.0;
    for (i, (&neg, &pos)) in frame.data.iter().zip(&positive.data).enumerate() {
        let got = lookup(curves[i % 3], neg as f64 / 257.0);
        sum += (got - pos as f64 / 257.0).abs();
    }
    let mad = sum / frame.data.len() as f64;
    assert!(mad < 2.0, "mean absolute difference {mad:.3} levels");
    eprintln!("mean absolute difference {mad:.3} levels of 255");
}

#[test]
fn blank_image_needs_review_but_has_curves() {
    let dir = tempfile::tempdir().unwrap();
    let blank = ImageBuffer::from_pixel(400, 300, Rgb([128u8, 100, 70]));
    let out = analyze_path(&save(&blank, dir.path(), "blank.png"), false).unwrap();
    assert_eq!(out.frame_status, "needs_review");
    assert!(out.crop.is_none());
    assert!(!out.notes.is_empty());
    for c in [&out.curves.red, &out.curves.green, &out.curves.blue] {
        assert!(c.len() >= 32 && c.len() % 2 == 0);
    }
}

fn helper() -> Command {
    Command::new(env!("CARGO_BIN_EXE_fng-lr"))
}

#[test]
fn command_prints_json_and_no_crop_prints_null() {
    let dir = tempfile::tempdir().unwrap();
    let path = save(&negative(0.0), dir.path(), "n.jpg");
    let run = |extra: &[&str]| {
        let out = helper().arg("analyze").arg(&path).args(extra).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        serde_json::from_slice::<serde_json::Value>(&out.stdout).unwrap()
    };
    let v = run(&["--json"]);
    assert_eq!(v["version"], 1);
    assert_eq!(v["frame_status"], "auto");
    assert!(v["crop"]["left"].is_number() && v["crop"]["angle"].is_number());
    assert!(v["curves"]["red"].as_array().unwrap().len() >= 32);
    let v = run(&["--no-crop", "--json"]);
    assert!(v["crop"].is_null());
    assert_eq!(v["frame_status"], "auto");
}

#[test]
fn command_refuses_raw_and_bad_arguments() {
    let dir = tempfile::tempdir().unwrap();
    let raw = dir.path().join("scan.RAF");
    std::fs::write(&raw, "not an image").unwrap();
    for args in [vec!["analyze".to_string(), raw.display().to_string(), "--json".into()], vec!["frobnicate".into()], vec![]] {
        let out = helper().args(&args).output().unwrap();
        assert!(!out.status.success(), "{args:?}");
        assert!(out.stdout.is_empty(), "{args:?}");
        let err = String::from_utf8_lossy(&out.stderr);
        assert_eq!(err.trim_end().lines().count(), 1, "{args:?}: {err}");
    }
}

/// `cargo build -p fng-lr --release` alone (no workspace feature unification) links no LibRaw.
/// Slow (a release build into its own target folder), so run it on purpose:
/// `cargo test -p fng-lr -- --ignored`.
#[test]
#[ignore]
#[cfg(target_os = "macos")]
fn release_build_links_no_libraw() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let target = root.join("target/fng-lr-link-check");
    let status = Command::new(env!("CARGO"))
        .args(["build", "-p", "fng-lr", "--release", "--target-dir"])
        .arg(&target)
        .current_dir(&root)
        .status()
        .unwrap();
    assert!(status.success());
    let out = Command::new("otool").arg("-L").arg(target.join("release/fng-lr")).output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout);
    eprintln!("{text}");
    for line in text.lines().skip(1) {
        let lib = line.trim();
        assert!(lib.starts_with("/usr/lib/") || lib.starts_with("/System/"), "not a system library: {lib}");
    }
    assert!(!text.to_lowercase().contains("libraw"));
}
