use std::path::{Path, PathBuf};
use std::sync::Mutex;

use app_lib::pipeline::*;
use app_lib::state::*;
use fng_engine::decode::decode_file;
use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{builtin_presets, Adjust, ClipRule, ExportFormat, ExportPreset, FrameStatus, Orientation, Tuning};
use fng_orient::Verdict;
use fng_library::{ImportTarget, Settings};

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

struct Env {
    dir: tempfile::TempDir,
    state: AppState,
    sources: Vec<PathBuf>,
}

impl Env {
    fn lib_root(&self) -> PathBuf {
        self.dir.path().join("lib")
    }
}

fn setup() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("config.json");
    let settings = Settings { library_root: dir.path().join("lib"), ..Settings::default() };
    settings.save_to(&settings_path).unwrap();
    let src = dir.path().join("src");
    std::fs::create_dir_all(&src).unwrap();
    let sources = vec![src.join("a.png"), src.join("b.png")];
    for s in &sources {
        write_scan(s);
    }
    let mut state = AppState::new(settings_path).unwrap();
    // A fixed upright verdict, so the orientation model is never loaded here.
    state.judge = |_, _, _| Ok(Verdict { turn: 0, confidence: 0.9 });
    Env { dir, state, sources }
}

fn roll_t(env: &Env) -> fng_library::ImportResult {
    let target = ImportTarget::roll("T", "Test");
    import_pipeline(&env.state, &env.sources, &target, |_| {}).unwrap()
}

fn decode_jpeg(bytes: &[u8]) -> image::RgbImage {
    image::load_from_memory(bytes).unwrap().into_rgb8()
}

fn mean(img: &image::RgbImage) -> f64 {
    let raw = img.as_raw();
    raw.iter().map(|&v| v as f64).sum::<f64>() / raw.len() as f64
}

fn roll_json(env: &Env) -> fng_library::Roll {
    let text = std::fs::read_to_string(env.lib_root().join("Rolls").join("T").join("roll.json")).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn target_t() -> ImportTarget {
    ImportTarget::roll("T", "Test")
}

#[test]
fn import_emits_stages_in_order() {
    let env = setup();
    let calls = Mutex::new(Vec::new());
    let result = import_pipeline(&env.state, &env.sources, &target_t(), |p| calls.lock().unwrap().push(p)).unwrap();
    assert!(!result.canceled);
    assert_eq!(result.roll.frames.len(), 2);
    let calls = calls.into_inner().unwrap();
    assert_eq!(calls.iter().take(2).map(|p| p.stage.as_str()).collect::<Vec<_>>(), vec!["copying", "copying"]);
    assert_eq!(calls.iter().filter(|p| p.stage == "copying").count(), 2);
    for name in ["a.png", "b.png"] {
        let stages: Vec<&str> =
            calls.iter().skip(2).filter(|p| p.file_name == name).map(|p| p.stage.as_str()).collect();
        assert_eq!(stages, vec!["reading", "edges", "color", "done"], "{name}");
    }
    for p in &calls {
        assert_eq!((p.job.as_str(), p.total), ("import", 2));
    }
    for w in calls.windows(2) {
        assert!(w[1].fraction >= w[0].fraction, "{} then {}", w[0].fraction, w[1].fraction);
    }
    assert_eq!(calls.last().unwrap().fraction, 1.0);
    for p in calls.iter().filter(|p| p.stage == "done") {
        assert_eq!(p.roll_id, result.roll.id);
        assert!(p.frame_id.is_some() && p.frame_ms.is_some());
        assert_eq!(p.status, Some(FrameStatus::Auto));
    }
    let saved = get_roll(&env.state, &result.roll.id).unwrap();
    assert_eq!(saved, result.roll);
    let lib = fng_library::Library::open(&env.lib_root()).unwrap();
    for f in &saved.frames {
        assert_eq!(f.width, 600);
        assert_eq!(f.geometry.status, FrameStatus::Auto);
        assert!(f.meta.is_some());
        assert!(lib.proxy_path(&saved.id, &f.id).exists());
    }
}

#[test]
fn import_saves_each_frame_when_done() {
    let env = setup();
    let checked = Mutex::new(false);
    import_pipeline(&env.state, &env.sources, &target_t(), |p| {
        let mut checked = checked.lock().unwrap();
        if p.stage == "done" && !*checked {
            let id = p.frame_id.clone().unwrap();
            let roll = roll_json(&env);
            assert_eq!(roll.frames.iter().find(|f| f.id == id).unwrap().width, 600);
            *checked = true;
        }
    })
    .unwrap();
    assert!(*checked.lock().unwrap());
}

#[test]
fn import_first_event_has_no_eta() {
    let env = setup();
    let first = Mutex::new(None);
    import_pipeline(&env.state, &env.sources, &target_t(), |p| {
        first.lock().unwrap().get_or_insert(p);
    })
    .unwrap();
    let first = first.into_inner().unwrap().unwrap();
    assert_eq!(first.eta_ms, None);
}

#[test]
fn import_cancel_then_process_pending() {
    let env = setup();
    let dones = Mutex::new(0);
    let result = import_pipeline_threads(&env.state, &env.sources, &target_t(), 1, |p| {
        if p.stage == "done" {
            *dones.lock().unwrap() += 1;
            cancel_job(&env.state, "import").unwrap();
        }
    })
    .unwrap();
    assert!(result.canceled);
    assert_eq!(*dones.lock().unwrap(), 1);
    let widths: Vec<u32> = result.roll.frames.iter().map(|f| f.width).collect();
    assert_eq!(widths.iter().filter(|&&w| w == 600).count(), 1, "{widths:?}");
    assert_eq!(widths.iter().filter(|&&w| w == 0).count(), 1, "{widths:?}");
    let pending = result.roll.frames.iter().find(|f| f.width == 0).unwrap().id.clone();

    let events = Mutex::new(Vec::new());
    let resumed = process_pending(&env.state, &result.roll.id, |p| events.lock().unwrap().push(p)).unwrap();
    assert!(!resumed.canceled);
    assert_eq!(resumed.new_frame_ids, vec![pending]);
    assert!(resumed.roll.frames.iter().all(|f| f.width == 600));
    assert_eq!(roll_json(&env), resumed.roll);
    let events = events.into_inner().unwrap();
    assert_eq!(events.iter().map(|p| p.stage.as_str()).collect::<Vec<_>>(), vec!["reading", "edges", "color", "done"]);
    assert_eq!(events.last().unwrap().fraction, 1.0);
}

#[test]
fn import_corrupt_file_is_skipped_and_removed_but_kept() {
    let env = setup();
    let bad = env.dir.path().join("src").join("bad.png");
    std::fs::write(&bad, "not an image").unwrap();
    let paths = vec![env.sources[0].clone(), bad];
    let stages = Mutex::new(Vec::new());
    let result = import_pipeline(&env.state, &paths, &target_t(), |p| {
        stages.lock().unwrap().push((p.file_name.clone(), p.stage.clone()))
    })
    .unwrap();
    assert!(result.skipped.iter().any(|s| s.ends_with("bad.png")), "{:?}", result.skipped);
    assert!(result.roll.frames.iter().all(|f| f.file_name != "bad.png"));
    assert!(roll_json(&env).frames.iter().all(|f| f.file_name != "bad.png"));
    assert_eq!(result.roll.frames.len(), 1);
    assert!(stages.lock().unwrap().contains(&("bad.png".to_string(), "failed".to_string())));
    assert!(env.lib_root().join("Rolls").join("T").join("Originals").join("bad.png").exists());
}

#[test]
fn render_frame_respects_max_edge() {
    let env = setup();
    let r = roll_t(&env);
    let bytes = render_frame(&env.state, &r.roll.id, &r.roll.frames[0].id, 400, None).unwrap();
    let img = decode_jpeg(&bytes);
    assert!(img.width().max(img.height()) <= 400);
}

#[test]
fn render_frame_override_is_not_saved() {
    let env = setup();
    let r = roll_t(&env);
    let (rid, fid) = (r.roll.id.clone(), r.roll.frames[0].id.clone());
    let base = mean(&decode_jpeg(&render_frame(&env.state, &rid, &fid, 400, None).unwrap()));
    let ov = AdjustOverride { roll_adjust: Some(Adjust { brightness: 100.0, ..Adjust::default() }), frame_adjust: None };
    let bright = mean(&decode_jpeg(&render_frame(&env.state, &rid, &fid, 400, Some(&ov)).unwrap()));
    assert!(bright > base, "{bright} <= {base}");
    assert_eq!(get_roll(&env.state, &rid).unwrap().adjust, Adjust::default());
}

#[test]
fn rotation_swaps_render_dimensions() {
    let env = setup();
    let r = roll_t(&env);
    let (rid, fid) = (r.roll.id.clone(), r.roll.frames[0].id.clone());
    let before = decode_jpeg(&render_frame(&env.state, &rid, &fid, 1600, None).unwrap());
    let mut g = r.roll.frames[0].geometry.clone();
    g.rotation = 90;
    set_geometry(&env.state, &rid, &fid, g).unwrap();
    let after = decode_jpeg(&render_frame(&env.state, &rid, &fid, 1600, None).unwrap());
    assert_ne!(before.width(), before.height());
    assert_eq!((after.width(), after.height()), (before.height(), before.width()));
}

#[test]
fn roll_and_frame_adjust_combine_in_analysis_view() {
    let env = setup();
    let r = roll_t(&env);
    let (rid, fid) = (r.roll.id.clone(), r.roll.frames[0].id.clone());
    set_roll_adjust(&env.state, &rid, Adjust { vividness: 2.0, ..Adjust::default() }).unwrap();
    set_frame_adjust(&env.state, &rid, &fid, Adjust { vividness: 1.0, ..Adjust::default() }).unwrap();
    let v = analysis_view(&env.state, &rid, &fid, None).unwrap();
    assert_eq!(v.hist[0].len(), 256);
    // Automatic room (8% of the width) above the high edge, then the combined vividness of 3.0.
    let expected = v.hi[0] + 0.08 * (v.hi[0] - v.lo[0]) - 0.03;
    assert!((v.white[0] - expected).abs() < 0.001, "{} vs {}", v.white[0], expected);
}

#[test]
fn set_tuning_changes_white_and_saves() {
    let env = setup();
    let r = roll_t(&env);
    let (rid, fid) = (r.roll.id.clone(), r.roll.frames[0].id.clone());
    let ov = AdjustOverride { roll_adjust: Some(Adjust { vividness: 5.0, ..Adjust::default() }), frame_adjust: None };
    let before = analysis_view(&env.state, &rid, &fid, Some(&ov)).unwrap();
    set_tuning(&env.state, Tuning { clip_rule: ClipRule::PixelShare, edge_percentile: 0.1, ..Tuning::default() }).unwrap();
    let after = analysis_view(&env.state, &rid, &fid, Some(&ov)).unwrap();
    assert_ne!(before.white, after.white);
    let text = std::fs::read_to_string(env.dir.path().join("config").join("config.json")).unwrap();
    assert!(text.contains("pixel_share"), "{text}");
}

#[test]
fn apply_geometry_to_roll_copies_and_confirms() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let mut g = r.roll.frames[0].geometry.clone();
    g.corners = [[0.15, 0.15], [0.85, 0.15], [0.85, 0.85], [0.15, 0.85]];
    g.flip_v = true;
    g.straighten = 1.5;
    g.status = FrameStatus::Confirmed;
    set_geometry(&env.state, &rid, &r.roll.frames[0].id, g.clone()).unwrap();
    let roll = apply_geometry_to_roll(&env.state, &rid, &r.roll.frames[0].id).unwrap();
    for f in &roll.frames {
        assert_eq!(f.geometry.corners, g.corners);
        assert!(f.geometry.flip_v);
        assert_eq!(f.geometry.straighten, 1.5);
        assert_eq!(f.geometry.status, FrameStatus::Confirmed);
    }
    assert!(roll.frames[1..].iter().all(|f| f.geometry.orientation == Orientation::Manual));
    assert_eq!(get_roll(&env.state, &rid).unwrap(), roll);
}

#[test]
fn missing_proxy_is_rebuilt() {
    let env = setup();
    let r = roll_t(&env);
    let (rid, fid) = (r.roll.id.clone(), r.roll.frames[0].id.clone());
    render_frame(&env.state, &rid, &fid, 400, None).unwrap();
    let proxy = fng_library::Library::open(&env.lib_root()).unwrap().proxy_path(&rid, &fid);
    std::fs::remove_file(&proxy).unwrap();
    render_frame(&env.state, &rid, &fid, 400, None).unwrap();
    assert!(proxy.exists());
}

fn preset(name: &str) -> ExportPreset {
    builtin_presets().into_iter().find(|p| p.name == name).unwrap()
}

fn sorted_dir(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> =
        std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
    v.sort();
    v
}

#[test]
fn export_social_media_never_overwrites() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let count = Mutex::new(0);
    let out = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, false, |p| {
        if p.stage == "done" {
            *count.lock().unwrap() += 1
        }
    })
    .unwrap();
    assert_eq!(*count.lock().unwrap(), 2);
    let dest = env.lib_root().join("Rolls").join("T").join("Exports").join("Social Media");
    assert_eq!(PathBuf::from(&out.dest_dir), dest);
    assert_eq!(out.files, vec!["a.jpg".to_string(), "b.jpg".to_string()]);
    assert_eq!(sorted_dir(&dest), vec!["a.jpg", "b.jpg"]);
    let first_a = std::fs::read(dest.join("a.jpg")).unwrap();
    let first_b = std::fs::read(dest.join("b.jpg")).unwrap();
    let again = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, false, |_| {}).unwrap();
    assert_eq!(again.files, vec!["a-2.jpg".to_string(), "b-2.jpg".to_string()]);
    assert_eq!(sorted_dir(&dest), vec!["a-2.jpg", "a.jpg", "b-2.jpg", "b.jpg"]);
    assert_eq!(std::fs::read(dest.join("a.jpg")).unwrap(), first_a);
    assert_eq!(std::fs::read(dest.join("b.jpg")).unwrap(), first_b);
}

#[test]
fn export_highest_quality_matches_preview() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let frame = get_roll(&env.state, &rid).unwrap().frames[0].clone();
    let out = export_pipeline(&env.state, &rid, &[frame.id.clone()], &preset("Highest Quality"), None, false, |_| {}).unwrap();
    assert_eq!(out.files, vec!["a.tif".to_string()]);
    let tif = image::open(Path::new(&out.dest_dir).join("a.tif")).unwrap();
    assert!(matches!(tif, image::DynamicImage::ImageRgb16(_)), "{:?}", tif.color());

    let lib = fng_library::Library::open(&env.lib_root()).unwrap();
    let full = decode_file(&lib.original_path(&rid, &frame).unwrap()).unwrap();
    let extracted = extract_frame(&full, &frame.geometry, Interp::Bicubic, None);
    assert_eq!((tif.width(), tif.height()), (extracted.width, extracted.height));

    let preview = decode_jpeg(&render_frame(&env.state, &rid, &frame.id, 300, None).unwrap());
    let small = image::imageops::resize(
        &tif.to_rgb8(),
        preview.width(),
        preview.height(),
        image::imageops::FilterType::Triangle,
    );
    let diff: f64 = small
        .as_raw()
        .iter()
        .zip(preview.as_raw())
        .map(|(&a, &b)| (a as f64 - b as f64).abs())
        .sum::<f64>()
        / small.as_raw().len() as f64;
    assert!(diff < 6.0, "mean abs diff {diff}");
}

#[test]
fn export_presets_in_settings() {
    let env = setup();
    let mut p = preset("Social Media");
    p.name = "Full-Size JPEG".into();
    p.builtin = false;
    assert_eq!(save_export_preset(&env.state, p.clone()).unwrap_err(), "A built-in preset has that name");
    p.name = "Web small".into();
    p.long_edge = Some(1024);
    save_export_preset(&env.state, p.clone()).unwrap();
    p.quality = 70;
    save_export_preset(&env.state, p.clone()).unwrap();
    let s = get_settings(&env.state);
    let names: Vec<&str> = s.export_presets.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(names, vec!["Highest Quality", "Social Media", "Full-Size JPEG", "Web small"]);
    assert_eq!(s.export_presets[3].quality, 70);
    let s = delete_export_preset(&env.state, "Web small").unwrap();
    assert_eq!(s.export_presets.len(), 3);
    assert_eq!(p.format, ExportFormat::Jpeg);
}

#[test]
fn set_library_root_reopens() {
    let env = setup();
    roll_t(&env);
    assert_eq!(list_rolls(&env.state).unwrap().len(), 1);
    let other = env.dir.path().join("other");
    let s = set_library_root(&env.state, other.clone()).unwrap();
    assert_eq!(s.library_root, other);
    assert!(other.join("Rolls").is_dir());
    assert!(list_rolls(&env.state).unwrap().is_empty());
}

#[test]
fn originals_unchanged_after_everything() {
    let env = setup();
    let src_bytes: Vec<Vec<u8>> = env.sources.iter().map(|s| std::fs::read(s).unwrap()).collect();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let originals = env.lib_root().join("Rolls").join("T").join("Originals");
    let copy_bytes: Vec<Vec<u8>> =
        ["a.png", "b.png"].iter().map(|n| std::fs::read(originals.join(n)).unwrap()).collect();
    assert_eq!(copy_bytes, src_bytes);
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    scan_preview(&env.state, &rid, &ids[0]).unwrap();
    render_frame(&env.state, &rid, &ids[0], 400, None).unwrap();
    analysis_view(&env.state, &rid, &ids[1], None).unwrap();
    redetect_frame(&env.state, &rid, &ids[1]).unwrap();
    apply_geometry_to_roll(&env.state, &rid, &ids[1]).unwrap();
    set_roll_adjust(&env.state, &rid, Adjust { brightness: 20.0, ..Adjust::default() }).unwrap();
    export_pipeline(&env.state, &rid, &ids, &preset("Full-Size JPEG"), None, false, |_| {}).unwrap();
    let dest = env.dir.path().join("elsewhere");
    let out = export_pipeline(&env.state, &rid, &ids, &preset("Highest Quality"), Some(dest.clone()), false, |_| {}).unwrap();
    assert_eq!(PathBuf::from(out.dest_dir), dest);
    for (i, s) in env.sources.iter().enumerate() {
        assert_eq!(std::fs::read(s).unwrap(), src_bytes[i]);
    }
    for (i, n) in ["a.png", "b.png"].iter().enumerate() {
        assert_eq!(std::fs::read(originals.join(n)).unwrap(), copy_bytes[i]);
    }
}

#[test]
fn concurrent_frame_adjusts_are_all_saved() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let value = |k: usize| Adjust { brightness: 10.0 * (k + 1) as f32, ..Adjust::default() };
    std::thread::scope(|scope| {
        for t in 0..8 {
            let (env, rid, ids) = (&env, &rid, &ids);
            scope.spawn(move || {
                for i in 0..25 {
                    let k = (t + i) % 2;
                    set_frame_adjust(&env.state, rid, &ids[k], value(k)).unwrap();
                }
            });
        }
    });
    let text = std::fs::read_to_string(env.lib_root().join("Rolls").join("T").join("roll.json")).unwrap();
    let roll: fng_library::Roll = serde_json::from_str(&text).unwrap();
    for (k, id) in ids.iter().enumerate() {
        let f = roll.frames.iter().find(|f| &f.id == id).unwrap();
        assert_eq!(f.adjust, value(k), "frame {k}");
    }
    let leftovers: Vec<String> = sorted_dir(&env.lib_root().join("Rolls").join("T"))
        .into_iter()
        .filter(|n| n.ends_with(".tmp"))
        .collect();
    assert!(leftovers.is_empty(), "{leftovers:?}");
}

#[test]
fn unavailable_library_root_falls_back() {
    let dir = tempfile::tempdir().unwrap();
    let blocker = dir.path().join("not-a-folder");
    std::fs::write(&blocker, b"x").unwrap();
    let missing = blocker.join("Film Negative Guide");
    let settings_path = dir.path().join("config.json");
    Settings { library_root: missing.clone(), ..Settings::default() }.save_to(&settings_path).unwrap();
    let saved = std::fs::read_to_string(&settings_path).unwrap();
    let fallback = dir.path().join("fallback");

    let state = AppState::open(settings_path.clone(), &fallback).unwrap();
    assert_eq!(library_problem(&state), Some(format!("Library folder {} is not available", missing.display())));
    assert!(list_rolls(&state).unwrap().is_empty());
    assert!(fallback.join("Rolls").is_dir());
    assert_eq!(std::fs::read_to_string(&settings_path).unwrap(), saved, "the saved setting is kept");

    let other = dir.path().join("other");
    set_library_root(&state, other).unwrap();
    assert_eq!(library_problem(&state), None);
}

#[test]
fn export_naming_stages_and_exported_at() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let first = r.roll.frames[0].clone();
    let mut p = preset("Highest Quality");
    p.naming = "{roll}-{frame}".into();
    let events = Mutex::new(Vec::new());
    let out = export_pipeline(&env.state, &rid, &[first.id.clone()], &p, None, false, |e| events.lock().unwrap().push(e)).unwrap();
    assert!(!out.canceled);
    assert_eq!(out.files, vec!["T-01.tif".to_string()]);
    assert!(Path::new(&out.dest_dir).join("T-01.tif").exists());
    let events = events.into_inner().unwrap();
    assert_eq!(events.iter().map(|e| e.stage.as_str()).collect::<Vec<_>>(), vec!["reading", "writing", "done"]);
    for e in &events {
        assert_eq!((e.job.as_str(), e.total), ("export", 1));
        assert_eq!(e.frame_id.as_deref(), Some(first.id.as_str()));
    }
    assert!(events[2].frame_ms.is_some());
    assert_eq!(events[2].fraction, 1.0);
    let roll = roll_json(&env);
    let saved = roll.frames.iter().find(|f| f.id == first.id).unwrap();
    let at = saved.exported_at.clone().expect("exported_at set");
    assert!(chrono::DateTime::parse_from_rfc3339(&at).is_ok(), "{at}");
    assert!(roll.frames.iter().filter(|f| f.id != first.id).all(|f| f.exported_at.is_none()));
}

#[test]
fn export_cancel_at_first_done() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let out = export_pipeline_threads(&env.state, &rid, &ids, &preset("Social Media"), None, false, 1, |p| {
        if p.stage == "done" {
            cancel_job(&env.state, "export").unwrap();
        }
    })
    .unwrap();
    assert!(out.canceled);
    assert_eq!(out.files.len(), 1);
    assert_eq!(sorted_dir(Path::new(&out.dest_dir)).len(), 1);
    let roll = roll_json(&env);
    assert_eq!(roll.frames.iter().filter(|f| f.exported_at.is_some()).count(), 1);
    let again = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, false, |_| {}).unwrap();
    assert!(!again.canceled);
    assert_eq!(again.files.len(), 2);
}

#[test]
fn export_pending_frame_is_an_error() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let mut roll = roll_json(&env);
    roll.frames[0].width = 0;
    fng_library::Library::open(&env.lib_root()).unwrap().save_roll(&roll).unwrap();
    let err = export_pipeline(&env.state, &rid, &[roll.frames[0].id.clone()], &preset("Social Media"), None, false, |_| {})
        .unwrap_err();
    assert_eq!(err, format!("{}: not processed yet", roll.frames[0].file_name));
}

#[test]
fn second_export_while_one_runs_is_refused() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let second = std::sync::Mutex::new(None);
    let out = export_pipeline_threads(&env.state, &rid, &ids, &preset("Social Media"), None, false, 1, |_| {
        let mut s = second.lock().unwrap();
        if s.is_none() {
            *s = Some(export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, false, |_| {}));
        }
    })
    .unwrap();
    assert_eq!(second.into_inner().unwrap().unwrap().unwrap_err(), "An export is already running");
    assert_eq!(out.files.len(), 2);
    let again = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, false, |_| {}).unwrap();
    assert_eq!(again.files.len(), 2);
}

#[test]
fn second_import_while_one_runs_is_refused() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let second = std::sync::Mutex::new(None);
    import_pipeline(&env.state, &env.sources[..1], &target_t(), |_| {
        let mut s = second.lock().unwrap();
        if s.is_none() {
            *s = Some(process_pending(&env.state, &rid, |_| {}).map(|_| ()));
        }
    })
    .unwrap();
    assert_eq!(second.into_inner().unwrap().unwrap().unwrap_err(), "An import is already running");
}

#[test]
fn export_roll_folder_goes_into_a_folder_named_after_the_roll() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let chosen = env.dir.path().join("chosen");
    let out = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), Some(chosen.clone()), true, |_| {}).unwrap();
    assert_eq!(PathBuf::from(&out.dest_dir), chosen.join("T"));
    assert_eq!(sorted_dir(&chosen), vec!["T"]);
    assert_eq!(sorted_dir(&chosen.join("T")), vec!["a.jpg", "b.jpg"]);

    let flat = env.dir.path().join("flat");
    let out = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), Some(flat.clone()), false, |_| {}).unwrap();
    assert_eq!(PathBuf::from(&out.dest_dir), flat);
    assert_eq!(sorted_dir(&flat), vec!["a.jpg", "b.jpg"]);

    let out = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, true, |_| {}).unwrap();
    let lib = env.lib_root().join("Rolls").join("T").join("Exports").join("Social Media");
    assert_eq!(PathBuf::from(&out.dest_dir), lib);
}

#[test]
fn export_roll_folder_name_is_one_safe_folder_and_never_overwrites() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let info = fng_library::RollInfo { name: "A/B: C".into(), ..Default::default() };
    set_roll_info(&env.state, &rid, &info).unwrap();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let chosen = env.dir.path().join("chosen");
    let out = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), Some(chosen.clone()), true, |_| {}).unwrap();
    assert_eq!(sorted_dir(&chosen), vec!["A-B- C"]);
    assert_eq!(PathBuf::from(&out.dest_dir), chosen.join("A-B- C"));
    let again = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), Some(chosen.clone()), true, |_| {}).unwrap();
    assert_eq!(again.files, vec!["a-2.jpg".to_string(), "b-2.jpg".to_string()]);
    assert_eq!(sorted_dir(&chosen.join("A-B- C")), vec!["a-2.jpg", "a.jpg", "b-2.jpg", "b.jpg"]);
    assert_eq!(roll_folder_name("  "), "Roll");
}

#[test]
fn export_roll_folder_avoids_windows_device_names_and_trailing_dots() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let chosen = env.dir.path().join("chosen");
    for (name, folder) in [("CON", "CON-"), ("Summer..", "Summer"), ("nul.roll", "nul-.roll")] {
        let info = fng_library::RollInfo { name: name.into(), ..Default::default() };
        set_roll_info(&env.state, &rid, &info).unwrap();
        let out = export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), Some(chosen.clone()), true, |_| {}).unwrap();
        assert_eq!(PathBuf::from(&out.dest_dir), chosen.join(folder));
        assert_eq!(sorted_dir(&chosen.join(folder)), vec!["a.jpg", "b.jpg"]);
    }
}

#[test]
fn set_roll_info_updates_roll_and_summary_and_refuses_bad_labels() {
    let env = setup();
    let rid = roll_t(&env).roll.id;
    let info = fng_library::RollInfo {
        name: "Harbor".into(),
        film_stock: "Portra 400".into(),
        iso: Some(400),
        shot_on: Some("2026-10-03".into()),
        dev_notes: "Pushed one stop".into(),
    };
    let roll = set_roll_info(&env.state, &rid, &info).unwrap();
    assert_eq!((roll.name.as_str(), roll.iso, roll.shot_on.as_deref()), ("Harbor", Some(400), Some("2026-10-03")));
    assert_eq!(roll_json(&env).dev_notes, "Pushed one stop");
    let s = list_rolls(&env.state).unwrap().into_iter().find(|s| s.id == rid).unwrap();
    assert_eq!((s.name.as_str(), s.film_stock.as_str(), s.iso), ("Harbor", "Portra 400", Some(400)));
    assert_eq!(s.dev_notes, "Pushed one stop");
    let empty = fng_library::RollInfo { name: " ".into(), ..info.clone() };
    assert_eq!(set_roll_info(&env.state, &rid, &empty).unwrap_err(), "Roll title is required");
    let bad_date = fng_library::RollInfo { shot_on: Some("tomorrow".into()), ..info };
    assert!(set_roll_info(&env.state, &rid, &bad_date).is_err());
    assert_eq!(get_roll(&env.state, &rid).unwrap().name, "Harbor");
}

fn orientations(roll: &fng_library::Roll) -> Vec<(u16, Orientation)> {
    roll.frames.iter().map(|f| (f.geometry.rotation, f.geometry.orientation)).collect()
}

#[test]
fn import_confident_verdict_turns_the_frame() {
    let mut env = setup();
    env.state.judge = |_, _, _| Ok(Verdict { turn: 90, confidence: 0.9 });
    let r = roll_t(&env);
    assert_eq!(orientations(&r.roll), vec![(90, Orientation::Auto); 2]);
    assert_eq!(orientations(&roll_json(&env)), vec![(90, Orientation::Auto); 2]);
    // The preview shows the turned frame: the 600 x 400 scan's frame comes out taller than wide.
    let img = decode_jpeg(&render_frame(&env.state, &r.roll.id, &r.roll.frames[0].id, 1600, None).unwrap());
    assert!(img.height() > img.width(), "{} x {}", img.width(), img.height());
}

#[test]
fn import_unsure_verdict_or_error_leaves_the_frame_as_scanned() {
    let mut env = setup();
    env.state.judge = |_, _, _| Ok(Verdict { turn: 180, confidence: 0.5 });
    assert_eq!(orientations(&roll_t(&env).roll), vec![(0, Orientation::Unsure); 2]);

    let mut env = setup();
    env.state.judge = |_, _, _| Err("no model".to_string());
    let r = roll_t(&env);
    assert_eq!(orientations(&r.roll), vec![(0, Orientation::Unsure); 2]);
    assert!(r.skipped.is_empty());
}

#[test]
fn judge_sees_the_positive_at_most_768_px() {
    let mut env = setup();
    env.state.judge = |rgb, w, h| {
        assert_eq!(rgb.len(), (w * h * 3) as usize);
        assert!(w.max(h) <= 768 && w > h, "{w} x {h}");
        Ok(Verdict { turn: 0, confidence: 0.9 })
    };
    assert_eq!(orientations(&roll_t(&env).roll), vec![(0, Orientation::Auto); 2]);
}

#[test]
fn auto_rotate_roll_skips_manual_and_changes_unsure() {
    let mut env = setup();
    env.state.judge = |_, _, _| Ok(Verdict { turn: 0, confidence: 0.4 });
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let mut manual = r.roll.frames[0].geometry.clone();
    manual.rotation = 180;
    manual.orientation = Orientation::Manual;
    set_geometry(&env.state, &rid, &r.roll.frames[0].id, manual).unwrap();

    env.state.judge = |_, _, _| Ok(Verdict { turn: 270, confidence: 0.95 });
    let roll = auto_rotate_roll(&env.state, &rid).unwrap();
    assert_eq!(orientations(&roll), vec![(180, Orientation::Manual), (270, Orientation::Auto)]);
    assert_eq!(get_roll(&env.state, &rid).unwrap(), roll);

    // Unsure again: the frame keeps its turn and shows the mark.
    env.state.judge = |_, _, _| Ok(Verdict { turn: 90, confidence: 0.6 });
    let roll = auto_rotate_roll(&env.state, &rid).unwrap();
    assert_eq!(orientations(&roll), vec![(180, Orientation::Manual), (270, Orientation::Unsure)]);
}

#[test]
fn auto_rotate_roll_judges_with_flips_and_no_rotation() {
    let mut env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let mut g = r.roll.frames[1].geometry.clone();
    g.rotation = 90;
    g.flip_h = true;
    g.orientation = Orientation::Unsure;
    set_geometry(&env.state, &rid, &r.roll.frames[1].id, g).unwrap();
    // The 600 x 400 scan's frame is wider than tall only when the stored rotation is left out.
    env.state.judge = |_, w, h| Ok(Verdict { turn: if w > h { 0 } else { 90 }, confidence: 0.9 });
    let roll = auto_rotate_roll(&env.state, &rid).unwrap();
    assert_eq!(orientations(&roll), vec![(0, Orientation::Auto); 2]);
    assert!(roll.frames[1].geometry.flip_h);
}

#[test]
fn auto_rotate_roll_is_refused_during_an_import_or_export() {
    let env = setup();
    let r = roll_t(&env);
    let rid = r.roll.id.clone();
    let during = std::sync::Mutex::new(None);
    import_pipeline(&env.state, &env.sources[..1], &target_t(), |_| {
        let mut d = during.lock().unwrap();
        if d.is_none() {
            *d = Some(auto_rotate_roll(&env.state, &rid).map(|_| ()));
        }
    })
    .unwrap();
    assert_eq!(during.into_inner().unwrap().unwrap().unwrap_err(), "An import is already running");

    let ids: Vec<String> = r.roll.frames.iter().map(|f| f.id.clone()).collect();
    let during = std::sync::Mutex::new(None);
    export_pipeline(&env.state, &rid, &ids, &preset("Social Media"), None, false, |_| {
        let mut d = during.lock().unwrap();
        if d.is_none() {
            *d = Some(auto_rotate_roll(&env.state, &rid).map(|_| ()));
        }
    })
    .unwrap();
    assert_eq!(during.into_inner().unwrap().unwrap().unwrap_err(), "An export is running");
    assert!(auto_rotate_roll(&env.state, &rid).is_ok());
}

#[test]
fn redetect_keeps_rotation_and_orientation() {
    let env = setup();
    let r = roll_t(&env);
    let (rid, fid) = (r.roll.id.clone(), r.roll.frames[0].id.clone());
    let mut g = r.roll.frames[0].geometry.clone();
    g.rotation = 270;
    g.orientation = Orientation::Manual;
    set_geometry(&env.state, &rid, &fid, g).unwrap();
    let after = redetect_frame(&env.state, &rid, &fid).unwrap();
    assert_eq!((after.rotation, after.orientation), (270, Orientation::Manual));
}
