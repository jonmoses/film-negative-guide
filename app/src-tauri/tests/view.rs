use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use app_lib::pipeline::*;
use app_lib::state::*;
use app_lib::view::*;
use fng_engine::warp::output_size;
use fng_engine::{Adjust, ExportFormat, ExportPreset};
use fng_library::{ImportTarget, Roll, Settings};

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
    _dir: tempfile::TempDir,
    state: AppState,
    roll: Roll,
}

fn setup() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("config.json");
    let settings = Settings { library_root: dir.path().join("lib"), ..Settings::default() };
    settings.save_to(&settings_path).unwrap();
    let src = dir.path().join("src");
    std::fs::create_dir_all(&src).unwrap();
    let sources: Vec<PathBuf> = vec![src.join("a.png"), src.join("b.png")];
    for s in &sources {
        write_scan(s);
    }
    let mut state = AppState::new(settings_path).unwrap();
    // A fixed upright verdict, so the orientation model is never loaded here.
    state.judge = |_, _, _| Ok(fng_orient::Verdict { turn: 0, confidence: 0.9 });
    let target = ImportTarget::roll("T", "Test");
    let roll = import_pipeline(&state, &sources, &target, |_| {}).unwrap().roll;
    Env { _dir: dir, state, roll }
}

/// Serializes the tests that read the process-wide `FULL_DECODES`.
static DECODE_COUNT: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn view(source: ViewSource, rect: [f32; 4], out_width: u32, out_height: u32) -> ViewRequest {
    ViewRequest { source, rect, out_width, out_height, mode: ViewMode::Positive, clipping: false }
}

fn decode_jpeg(bytes: &[u8]) -> image::RgbImage {
    image::load_from_memory(bytes).unwrap().into_rgb8()
}

#[test]
fn render_view_proxy_has_requested_size() {
    let env = setup();
    let f = &env.roll.frames[0];
    let bytes = render_view(&env.state, &env.roll.id, &f.id, &view(ViewSource::Proxy, [0.0, 0.0, 1.0, 1.0], 200, 100), None)
        .unwrap();
    let img = decode_jpeg(&bytes);
    assert_eq!((img.width(), img.height()), (200, 100));
}

#[test]
fn render_view_full_decodes_once() {
    let env = setup();
    let f = &env.roll.frames[0];
    let v = view(ViewSource::Full, [0.25, 0.25, 0.5, 0.5], 300, 200);
    let _count = DECODE_COUNT.lock().unwrap_or_else(|e| e.into_inner());
    render_view(&env.state, &env.roll.id, &f.id, &v, None).unwrap();
    let after_first = FULL_DECODES.load(Ordering::SeqCst);
    assert!(after_first >= 1);
    let bytes = render_view(&env.state, &env.roll.id, &f.id, &v, None).unwrap();
    assert_eq!(FULL_DECODES.load(Ordering::SeqCst), after_first);
    let img = decode_jpeg(&bytes);
    assert_eq!((img.width(), img.height()), (300, 200));
}

#[test]
fn render_view_size_out_of_range() {
    let env = setup();
    let f = &env.roll.frames[0];
    let r = render_view(&env.state, &env.roll.id, &f.id, &view(ViewSource::Proxy, [0.0, 0.0, 1.0, 1.0], 5000, 100), None);
    assert_eq!(r.unwrap_err(), "View size out of range");
    let r = render_view(&env.state, &env.roll.id, &f.id, &view(ViewSource::Proxy, [0.0, 0.0, 1.0, 1.0], 100, 0), None);
    assert_eq!(r.unwrap_err(), "View size out of range");
}

#[test]
fn probe_pixel_center() {
    let env = setup();
    let f = &env.roll.frames[0];
    let p = probe_pixel(&env.state, &env.roll.id, &f.id, 0.5, 0.5, None).unwrap();
    for v in p.negative {
        assert!((0.0..=1.0).contains(&v), "{v}");
    }
    let (w, h) = output_size(f.width, f.height, &f.geometry);
    assert_eq!((p.x, p.y), ((0.5 * w as f32).round() as u32, (0.5 * h as f32).round() as u32));
}

#[test]
fn thumbnail_cached_until_adjust_changes() {
    let env = setup();
    let f = &env.roll.frames[0];
    let a = get_thumbnail(&env.state, &env.roll.id, &f.id, ThumbKind::Positive).unwrap();
    let b = get_thumbnail(&env.state, &env.roll.id, &f.id, ThumbKind::Positive).unwrap();
    assert_eq!(a, b);
    let img = decode_jpeg(&a);
    assert_eq!(img.width().max(img.height()), 320);
    set_frame_adjust(&env.state, &env.roll.id, &f.id, Adjust { brightness: 60.0, ..Adjust::default() }).unwrap();
    let c = get_thumbnail(&env.state, &env.roll.id, &f.id, ThumbKind::Positive).unwrap();
    assert_ne!(a, c);
    let scan = decode_jpeg(&get_thumbnail(&env.state, &env.roll.id, &f.id, ThumbKind::Scan).unwrap());
    assert_eq!(scan.width().max(scan.height()), 320);
}

#[test]
fn frame_size_is_output_size() {
    let env = setup();
    let f = &env.roll.frames[0];
    let mut g = f.geometry.clone();
    g.rotation = 90;
    assert_eq!(get_frame_size(&env.state, &env.roll.id, &f.id, &g).unwrap(), output_size(f.width, f.height, &g));
}

#[test]
fn estimate_export_tiff16() {
    let env = setup();
    let ids: Vec<String> = env.roll.frames.iter().map(|f| f.id.clone()).collect();
    let preset = ExportPreset {
        name: "T16".into(),
        builtin: false,
        format: ExportFormat::Tiff,
        bit_depth: 16,
        quality: 100,
        long_edge: None,
        naming: "{name}".into(),
    };
    let e = estimate_export(&env.state, &env.roll.id, &ids, &preset).unwrap();
    assert_eq!(e.files, ids.len());
    assert_eq!(e.frames.len(), ids.len());
    let mut total = 0;
    for (fe, f) in e.frames.iter().zip(&env.roll.frames) {
        assert_eq!(fe.frame_id, f.id);
        assert_eq!((fe.width, fe.height), output_size(f.width, f.height, &f.geometry));
        assert_eq!(fe.bytes, fe.width as u64 * fe.height as u64 * 6);
        total += fe.bytes;
    }
    assert_eq!(e.bytes, total);
    #[cfg(unix)]
    assert!(e.free_bytes.unwrap() > 0);
}

#[test]
fn analysis_view_has_auto_levels_and_clips() {
    let env = setup();
    let f = &env.roll.frames[0];
    let plain = analysis_view(&env.state, &env.roll.id, &f.id, None).unwrap();
    assert_eq!(plain.auto_black, plain.black);
    assert_eq!(plain.auto_white, plain.white);
    let trims = Adjust { black_trim: [0.05; 3], ..Adjust::default() };
    set_frame_adjust(&env.state, &env.roll.id, &f.id, trims).unwrap();
    let trimmed = analysis_view(&env.state, &env.roll.id, &f.id, None).unwrap();
    assert_eq!(trimmed.auto_black, plain.black);
    assert!(trimmed.black[0] > trimmed.auto_black[0]);
    assert!(trimmed.clip_low[0] >= plain.clip_low[0]);
    for v in trimmed.clip_low.iter().chain(&trimmed.clip_high) {
        assert!((0.0..=100.0).contains(v), "{v}");
    }
}

#[test]
fn concurrent_full_views_decode_once() {
    let env = setup();
    let f = &env.roll.frames[1];
    let v = view(ViewSource::Full, [0.0, 0.0, 0.5, 0.5], 200, 100);
    let _count = DECODE_COUNT.lock().unwrap_or_else(|e| e.into_inner());
    let before = FULL_DECODES.load(Ordering::SeqCst);
    std::thread::scope(|s| {
        let a = s.spawn(|| render_view(&env.state, &env.roll.id, &f.id, &v, None).unwrap());
        let b = s.spawn(|| render_view(&env.state, &env.roll.id, &f.id, &v, None).unwrap());
        a.join().unwrap();
        b.join().unwrap();
    });
    assert_eq!(FULL_DECODES.load(Ordering::SeqCst) - before, 1);
}

#[test]
fn render_view_proxy_enlarged_rect_has_requested_size() {
    let env = setup();
    let f = &env.roll.frames[0];
    // A small part of the proxy shown at many times its own pixels, as a Fast view at 800% asks.
    let v = view(ViewSource::Proxy, [0.4013, 0.3021, 0.05, 0.05], 1200, 800);
    let img = decode_jpeg(&render_view(&env.state, &env.roll.id, &f.id, &v, None).unwrap());
    assert_eq!((img.width(), img.height()), (1200, 800));
    let fit = view(ViewSource::Proxy, [0.0, 0.0, 1.0, 1.0], 120, 80);
    let whole = decode_jpeg(&render_view(&env.state, &env.roll.id, &f.id, &fit, None).unwrap());
    // The enlarged view's center pixel matches the whole frame's pixel at the rect's center.
    let a = img.get_pixel(600, 400).0;
    let b = whole.get_pixel((0.4263 * 120.0) as u32, (0.3271 * 80.0) as u32).0;
    for c in 0..3 {
        assert!((a[c] as i32 - b[c] as i32).abs() < 60, "{a:?} vs {b:?}");
    }
}
