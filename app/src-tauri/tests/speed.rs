//! Speed check on the real scans: `FNG_SAMPLES=<dir> cargo test -p fng-app --test speed -- --ignored --nocapture`.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use app_lib::pipeline::*;
use app_lib::state::AppState;
use fng_engine::builtin_presets;
use fng_engine::decode::is_supported;
use fng_library::{ImportTarget, Settings};

#[test]
#[ignore = "needs FNG_SAMPLES"]
fn import_and_export_samples_in_time() {
    let samples = PathBuf::from(std::env::var("FNG_SAMPLES").expect("FNG_SAMPLES"));
    let mut paths: Vec<PathBuf> = std::fs::read_dir(&samples)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && is_supported(p))
        .collect();
    paths.sort();
    assert_eq!(paths.len(), 36, "expected 36 samples in {}", samples.display());

    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("config.json");
    let settings = Settings { library_root: dir.path().join("lib"), ..Settings::default() };
    settings.save_to(&settings_path).unwrap();
    let state = AppState::new(settings_path).unwrap();

    let frame_ms = Mutex::new(Vec::new());
    let target = ImportTarget::Roll { name: "Speed".into(), film_stock: "Samples".into() };
    let start = Instant::now();
    let result = import_pipeline(&state, &paths, &target, |p| {
        if let Some(ms) = p.frame_ms {
            frame_ms.lock().unwrap().push(ms);
        }
    })
    .unwrap();
    let total = start.elapsed();
    let frame_ms = frame_ms.into_inner().unwrap();
    let mean = frame_ms.iter().sum::<u64>() as f64 / frame_ms.len().max(1) as f64;
    println!("import: {} frames in {:.1} s, mean frame_ms {:.0}", paths.len(), total.as_secs_f64(), mean);

    assert!(result.skipped.is_empty(), "skipped: {:?}", result.skipped);
    let roll = get_roll(&state, &result.roll.id).unwrap();
    assert_eq!(roll.frames.len(), 36);
    for f in &roll.frames {
        assert!(f.width > 0, "{} has no width", f.file_name);
    }
    assert!(total <= Duration::from_secs(108), "import took {total:?}");

    let preset = builtin_presets().into_iter().find(|p| p.name == "Highest Quality").unwrap();
    let ids: Vec<String> = roll.frames.iter().take(4).map(|f| f.id.clone()).collect();
    let start = Instant::now();
    let out = export_pipeline(&state, &roll.id, &ids, &preset, None, false, |_| {}).unwrap();
    let export = start.elapsed();
    println!("export: {} frames (Highest Quality) in {:.1} s", out.files.len(), export.as_secs_f64());
    assert_eq!(out.files.len(), 4);
    assert!(export <= Duration::from_secs(40), "export took {export:?}");
}
