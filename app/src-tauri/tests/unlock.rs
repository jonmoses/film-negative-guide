use std::path::{Path, PathBuf};

use app_lib::pipeline::*;
use app_lib::state::*;
use app_lib::store::{capped_preset, FREE_LONG_EDGE};
use fng_engine::{builtin_presets, ExportPreset};
use fng_library::{ImportTarget, Settings};
use fng_orient::Verdict;

fn full_size() -> ExportPreset {
    builtin_presets().into_iter().find(|p| p.name == "Full-Size JPEG").unwrap()
}

fn with_edge(long_edge: Option<u32>) -> ExportPreset {
    ExportPreset { long_edge, ..full_size() }
}

#[test]
fn capped_preset_locked_caps_the_long_edge() {
    assert_eq!(FREE_LONG_EDGE, 1600);
    assert_eq!(capped_preset(&with_edge(None), false).long_edge, Some(1600));
    assert_eq!(capped_preset(&with_edge(Some(4000)), false).long_edge, Some(1600));
    assert_eq!(capped_preset(&with_edge(Some(1200)), false).long_edge, Some(1200));
}

#[test]
fn capped_preset_unlocked_is_unchanged() {
    assert_eq!(capped_preset(&with_edge(Some(4000)), true).long_edge, Some(4000));
    assert_eq!(capped_preset(&with_edge(Some(4000)), true), with_edge(Some(4000)));
}

/// `w` by `h`: dark holder, bright film base, a mid-gray picture in the middle.
fn write_scan(path: &Path, w: u32, h: u32) {
    let img = image::ImageBuffer::from_fn(w, h, |x, y| {
        let (fx, fy) = (x as f64 + 0.5, y as f64 + 0.5);
        let v: f64 = if fx < 0.04 * w as f64 || fx >= 0.96 * w as f64 || fy < 0.04 * h as f64 || fy >= 0.96 * h as f64 {
            0.05
        } else if fx >= 0.1 * w as f64 && fx < 0.9 * w as f64 && fy >= 0.1 * h as f64 && fy < 0.9 * h as f64 {
            0.15 + 0.3 * (((x / 16 + y / 16) % 5) as f64 / 4.0)
        } else {
            0.8
        };
        let c = (v * 65535.0).round() as u16;
        image::Rgb([c, (c as f64 * 0.9) as u16, (c as f64 * 0.8) as u16])
    });
    img.save(path).unwrap();
}

fn state_at(dir: &Path) -> AppState {
    let settings_path = dir.join("config").join("config.json");
    let settings = Settings { library_root: dir.join("lib"), ..Settings::default() };
    settings.save_to(&settings_path).unwrap();
    let mut state = AppState::new(settings_path).unwrap();
    state.judge = |_, _, _| Ok(Verdict { turn: 0, confidence: 0.9 });
    state
}

#[cfg(debug_assertions)]
#[test]
fn locked_export_of_a_full_size_preset_is_1600_pixels() {
    let dir = tempfile::tempdir().unwrap();
    let state = state_at(dir.path());
    let src = dir.path().join("big.png");
    write_scan(&src, 3600, 2400);
    let result = import_pipeline(&state, &[src], &ImportTarget::roll("T", "Test"), |_| {}).unwrap();
    let frame = &result.roll.frames[0];
    assert!(frame.width.max(frame.height) >= 3000, "sample frame is large");
    // SAFETY: no other test in this binary reads FNG_UNLOCKED.
    unsafe { std::env::set_var("FNG_UNLOCKED", "0") };
    let preset = capped_preset(&full_size(), fng_store::unlocked());
    unsafe { std::env::remove_var("FNG_UNLOCKED") };
    let out = export_pipeline(&state, &result.roll.id, &[frame.id.clone()], &preset, None, false, |_| {}).unwrap();
    let file = PathBuf::from(&out.dest_dir).join(&out.files[0]);
    let (w, h) = image::image_dimensions(&file).unwrap();
    assert_eq!(w.max(h), 1600);
}

#[test]
fn import_from_staging_removes_its_staging_folder() {
    let dir = tempfile::tempdir().unwrap();
    let state = state_at(dir.path());
    let staged = dir.path().join("lib").join(".staging").join("x");
    std::fs::create_dir_all(&staged).unwrap();
    let file = staged.join("a.tif");
    write_scan(&file, 600, 400);
    let result = import_pipeline(&state, &[file], &ImportTarget::roll("T", "Test"), |_| {}).unwrap();
    assert_eq!(result.roll.frames.len(), 1);
    assert_eq!(result.roll.frames[0].file_name, "a.tif");
    assert!(!staged.exists());
}

#[test]
fn import_from_elsewhere_leaves_the_sources() {
    let dir = tempfile::tempdir().unwrap();
    let state = state_at(dir.path());
    let src = dir.path().join("src");
    std::fs::create_dir_all(&src).unwrap();
    let file = src.join("a.tif");
    write_scan(&file, 600, 400);
    import_pipeline(&state, &[file.clone()], &ImportTarget::roll("T", "Test"), |_| {}).unwrap();
    assert!(file.exists());
}
