use std::path::Path;

use assert_cmd::Command;

fn hash(x: i64, y: i64) -> f64 {
    let mut z = (x as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ (y as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
    z ^= z >> 33;
    z = z.wrapping_mul(0xFF51_AFD7_ED55_8CCD);
    z ^= z >> 33;
    (z >> 11) as f64 / (1u64 << 53) as f64
}

/// 600 by 400: holder 0.05, opening with base 0.8, textured picture rectangle.
fn write_scan(path: &Path) {
    let (w, h) = (600u32, 400u32);
    let img = image::ImageBuffer::from_fn(w, h, |x, y| {
        let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
        let v: [f64; 3] = if fx < 0.12 * w as f64 || fx >= 0.88 * w as f64 || fy < 0.12 * h as f64 || fy >= 0.88 * h as f64 {
            [0.05; 3]
        } else if fx >= 0.2 * w as f64 && fx < 0.8 * w as f64 && fy >= 0.2 * h as f64 && fy < 0.8 * h as f64 {
            let l = 0.15 + 0.45 * hash((fx / 8.0).floor() as i64, (fy / 8.0).floor() as i64);
            [l * 1.15, l, l * 0.85]
        } else {
            [0.8; 3]
        };
        image::Rgb(v.map(|c| (c.clamp(0.0, 1.0) * 65535.0).round() as u16))
    });
    img.save(path).unwrap();
}

#[test]
fn detect_writes_overlay_and_reports_auto() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("in.png");
    let output = dir.path().join("out.jpg");
    write_scan(&input);
    let out = Command::cargo_bin("fng").unwrap().arg("detect").arg(&input).arg(&output).output().unwrap();
    assert!(out.status.success());
    assert!(output.exists());
    assert!(String::from_utf8_lossy(&out.stdout).contains("in.png: auto"), "{}", String::from_utf8_lossy(&out.stdout));
}

#[test]
fn convert_writes_smaller_frame() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("in.png");
    let output = dir.path().join("out.jpg");
    write_scan(&input);
    let out = Command::cargo_bin("fng")
        .unwrap()
        .args(["convert"])
        .arg(&input)
        .arg(&output)
        .args(["--vividness", "3", "--rule", "pixel_share"])
        .output()
        .unwrap();
    assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
    let img = image::open(&output).unwrap();
    assert!(img.width() < 600 && img.height() < 400);
}

#[test]
fn batch_writes_all_outputs_and_summary() {
    let dir = tempfile::tempdir().unwrap();
    let input = dir.path().join("in");
    let output = dir.path().join("out");
    std::fs::create_dir_all(&input).unwrap();
    write_scan(&input.join("a.png"));
    write_scan(&input.join("b.png"));
    std::fs::write(input.join("notes.txt"), "hello").unwrap();
    let out = Command::cargo_bin("fng").unwrap().arg("batch").arg(&input).arg(&output).output().unwrap();
    assert!(out.status.success());
    for name in ["a.detect.jpg", "b.detect.jpg", "a.jpg", "b.jpg", "contact.jpg"] {
        assert!(output.join(name).exists(), "{name}");
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    assert!(stdout.trim_end().ends_with("2 files, 2 auto, 0 needs_review"), "{stdout}");
}
