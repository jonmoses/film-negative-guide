//! Auto-rotate on real scans with the real model:
//! `FNG_ORIENT_SCANS=<file>:<file>... FNG_ORIENT_OUT=<dir> cargo test --release -p fng-app --test orient -- --ignored --nocapture`.
//! Imports the scans, prints each frame's stored rotation and orientation and the time the
//! detector took, and writes each frame's preview to `<dir>/<name>.jpg` to look at.

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::time::Instant;

use app_lib::pipeline::*;
use app_lib::state::{model_judge, AppState};
use fng_library::{ImportTarget, Settings};
use fng_orient::Verdict;

static JUDGE_US: AtomicU64 = AtomicU64::new(0);
static JUDGED: AtomicUsize = AtomicUsize::new(0);

fn timed_judge(rgb: &[u8], width: u32, height: u32) -> Result<Verdict, String> {
    let t = Instant::now();
    let v = model_judge(rgb, width, height);
    JUDGE_US.fetch_add(t.elapsed().as_micros() as u64, Ordering::SeqCst);
    JUDGED.fetch_add(1, Ordering::SeqCst);
    if let Ok(v) = &v {
        println!("verdict {} x {}: turn {} confidence {:.3}", width, height, v.turn, v.confidence);
    }
    v
}

#[test]
#[ignore = "needs FNG_ORIENT_SCANS and FNG_ORIENT_OUT"]
fn import_real_scans_upright() {
    let scans: Vec<PathBuf> = std::env::var("FNG_ORIENT_SCANS").expect("FNG_ORIENT_SCANS").split(':').map(PathBuf::from).collect();
    let out = PathBuf::from(std::env::var("FNG_ORIENT_OUT").expect("FNG_ORIENT_OUT"));
    std::fs::create_dir_all(&out).unwrap();

    let dir = tempfile::tempdir().unwrap();
    let settings_path = dir.path().join("config").join("config.json");
    Settings { library_root: dir.path().join("lib"), ..Settings::default() }.save_to(&settings_path).unwrap();
    let mut state = AppState::new(settings_path).unwrap();
    state.judge = timed_judge;
    // Load the model first, so its one-time load is not counted against a frame.
    let t = Instant::now();
    fng_orient::Orienter::shared().unwrap();
    println!("model load: {:?}", t.elapsed());

    let frame_ms = std::sync::Mutex::new(Vec::new());
    let result = import_pipeline(&state, &scans, &ImportTarget::roll("Orient", "Samples"), |p| {
        if let Some(ms) = p.frame_ms {
            frame_ms.lock().unwrap().push(ms);
        }
    })
    .unwrap();
    let n = JUDGED.load(Ordering::SeqCst).max(1);
    println!(
        "judged {n} frames, detector {:.0} ms per frame on average; whole frame {:?} ms",
        JUDGE_US.load(Ordering::SeqCst) as f64 / 1000.0 / n as f64,
        frame_ms.lock().unwrap()
    );
    for f in &result.roll.frames {
        let jpeg = render_frame(&state, &result.roll.id, &f.id, 1200, None).unwrap();
        let name = format!("{}.jpg", f.file_name.trim_end_matches(".RAF"));
        std::fs::write(out.join(&name), jpeg).unwrap();
        println!("{} rotation {} orientation {:?} -> {}", f.file_name, f.geometry.rotation, f.geometry.orientation, name);
    }
}
