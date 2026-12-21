//! Application state: settings, the open library and the proxy-frame cache.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use fng_engine::analyze::Analysis;
use fng_engine::{builtin_presets, ExportPreset, Geometry, Image16, Tuning};
use fng_library::{Library, Settings};
use fng_orient::{Orienter, Verdict};

use crate::bookmarks::{save_bookmark, start_saved_bookmarks};

/// Judges which way up an 8-bit RGB picture (`rgb`, `width`, `height`) is. The app uses the
/// model (`model_judge`); tests put in a stub so they never load it.
pub type Judge = fn(&[u8], u32, u32) -> Result<Verdict, String>;

/// The orientation model, loaded on first use.
pub fn model_judge(rgb: &[u8], width: u32, height: u32) -> Result<Verdict, String> {
    Orienter::shared()?.judge(rgb, width, height)
}

/// The cache holds at most this many frames; it is cleared when full.
pub const CACHE_LIMIT: usize = 64;

/// The thumbnail cache is cleared when it reaches this many entries.
pub const THUMB_LIMIT: usize = 512;

/// A frame extracted from the Full decode with `geometry`, kept for `source: "full"` views.
pub struct FullFrame {
    pub frame_id: String,
    pub geometry: Geometry,
    pub frame: Arc<Image16>,
}

/// A proxy frame extracted with `geometry`, and its analysis.
pub struct CachedFrame {
    pub geometry: Geometry,
    pub edge_percentile: f32,
    pub frame: Arc<Image16>,
    pub analysis: Arc<Analysis>,
}

pub struct AppState {
    pub settings_path: PathBuf,
    pub settings: Mutex<Settings>,
    pub library: Mutex<Library>,
    /// Set when the saved library folder could not be opened at launch and the default folder is
    /// in use instead; cleared when a library folder is chosen.
    pub library_problem: Mutex<Option<String>>,
    /// Held across every load, change and save of a `roll.json`, so overlapping commands never
    /// lose an update.
    pub rolls: Mutex<()>,
    pub frames: Mutex<HashMap<String, CachedFrame>>,
    /// The last frame extracted from a Full decode; one at a time.
    pub full: Mutex<Option<FullFrame>>,
    /// Thumbnail JPEGs by frame id, kind and a hash of what they depend on.
    pub thumbs: Mutex<HashMap<String, Arc<Vec<u8>>>>,
    /// Set by `cancel_job("import")`; the import and resume pipelines clear it when they start.
    pub cancel_import: AtomicBool,
    /// Set by `cancel_job("export")`; the export pipeline clears it when it starts.
    pub cancel_export: AtomicBool,
    /// Held while an import or a resume of pending frames runs; a second one is refused.
    pub import_running: AtomicBool,
    /// Held while an export runs; a second one is refused.
    pub export_running: AtomicBool,
    /// Held across the check, decode and store of a Full frame, so concurrent requests share one decode.
    pub full_decode: Mutex<()>,
    /// Judges a frame's upright turn at import and for "Auto-rotate roll".
    pub judge: Judge,
}

/// Holds a job's running flag and releases it when dropped.
pub struct RunGuard<'a>(&'a AtomicBool);

impl Drop for RunGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// Takes `flag`, or fails with `busy` when the job is already running.
pub(crate) fn start_job<'a>(flag: &'a AtomicBool, busy: &str) -> Result<RunGuard<'a>, String> {
    flag.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst).map_err(|_| busy.to_string())?;
    Ok(RunGuard(flag))
}

pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl AppState {
    /// Loads settings from `settings_path` and opens the library at their `library_root`, or at
    /// the default library root when that folder is not available (see `open`).
    pub fn new(settings_path: PathBuf) -> Result<AppState, String> {
        AppState::open(settings_path, &Settings::default_library_root())
    }

    /// Loads settings from `settings_path` and opens the library at their `library_root`. When that
    /// folder cannot be opened (an external drive that is not connected), opens `fallback_root`
    /// instead and records the problem; the saved setting is left as it is.
    pub fn open(settings_path: PathBuf, fallback_root: &Path) -> Result<AppState, String> {
        let settings = Settings::load_from(&settings_path);
        let (library, problem) = match Library::open(&settings.library_root) {
            Ok(library) => (library, None),
            Err(_) => (
                Library::open(fallback_root).map_err(|e| e.to_string())?,
                Some(format!("Library folder {} is not available", settings.library_root.display())),
            ),
        };
        Ok(AppState {
            settings_path,
            settings: Mutex::new(settings),
            library: Mutex::new(library),
            library_problem: Mutex::new(problem),
            rolls: Mutex::new(()),
            frames: Mutex::new(HashMap::new()),
            full: Mutex::new(None),
            thumbs: Mutex::new(HashMap::new()),
            cancel_import: AtomicBool::new(false),
            cancel_export: AtomicBool::new(false),
            import_running: AtomicBool::new(false),
            export_running: AtomicBool::new(false),
            full_decode: Mutex::new(()),
            judge: model_judge,
        })
    }

    /// A handle on the current library; it holds only the root, so no lock is kept.
    pub fn library(&self) -> Library {
        Library { root: lock(&self.library).root.clone() }
    }

    pub fn tuning(&self) -> Tuning {
        lock(&self.settings).tuning.clone()
    }
}

/// Asks the running `job` ("import" or "export") to start no further frames.
pub fn cancel_job(state: &AppState, job: &str) -> Result<(), String> {
    let flag = match job {
        "import" => &state.cancel_import,
        "export" => &state.cancel_export,
        _ => return Err(format!("unknown job: {job}")),
    };
    flag.store(true, Ordering::SeqCst);
    Ok(())
}

fn save(state: &AppState, settings: &Settings) -> Result<(), String> {
    settings.save_to(&state.settings_path).map_err(|e| e.to_string())
}

/// Settings with `export_presets` being the built-in presets followed by the user presets.
pub fn get_settings(state: &AppState) -> Settings {
    let mut s = lock(&state.settings).clone();
    let mut presets = builtin_presets();
    presets.append(&mut s.export_presets);
    s.export_presets = presets;
    s
}

/// `Library folder <path> is not available` when the saved library folder could not be opened.
pub fn library_problem(state: &AppState) -> Option<String> {
    lock(&state.library_problem).clone()
}

pub fn set_tuning(state: &AppState, tuning: Tuning) -> Result<(), String> {
    let mut s = lock(&state.settings);
    s.tuning = tuning;
    save(state, &s)
}

pub fn set_library_root(state: &AppState, path: PathBuf) -> Result<Settings, String> {
    let library = Library::open(&path).map_err(|e| e.to_string())?;
    {
        let mut s = lock(&state.settings);
        s.library_root = path.clone();
        // A folder that cannot be bookmarked still opens now; only a relaunch in the sandbox loses it.
        let _ = save_bookmark(&mut s, &path);
        save(state, &s)?;
    }
    *lock(&state.library) = library;
    *lock(&state.library_problem) = None;
    lock(&state.frames).clear();
    *lock(&state.full) = None;
    lock(&state.thumbs).clear();
    Ok(get_settings(state))
}

/// Saves a security-scoped bookmark for a chosen export folder, so it stays reachable after a
/// relaunch in the sandbox. Best effort: the export does not depend on it.
pub fn remember_export_folder(state: &AppState, dir: &Path) {
    let mut s = lock(&state.settings);
    if save_bookmark(&mut s, dir).is_ok() {
        let _ = save(state, &s);
    }
}

/// Opens the app's state at launch: starts access to every saved bookmark before the library is
/// opened (in the sandbox the library folder is reachable only then), then removes the library's
/// `.staging` folder left by an earlier run.
pub fn launch(settings_path: PathBuf) -> Result<AppState, String> {
    let mut settings = Settings::load_from(&settings_path);
    let before = settings.bookmarks.clone();
    start_saved_bookmarks(&mut settings);
    if settings.bookmarks != before {
        let _ = settings.save_to(&settings_path);
    }
    let state = AppState::new(settings_path)?;
    let _ = state.library().clear_staging();
    Ok(state)
}

pub fn save_export_preset(state: &AppState, preset: ExportPreset) -> Result<Settings, String> {
    if builtin_presets().iter().any(|p| p.name == preset.name) {
        return Err("A built-in preset has that name".to_string());
    }
    {
        let mut s = lock(&state.settings);
        let preset = ExportPreset { builtin: false, ..preset };
        match s.export_presets.iter_mut().find(|p| p.name == preset.name) {
            Some(existing) => *existing = preset,
            None => s.export_presets.push(preset),
        }
        save(state, &s)?;
    }
    Ok(get_settings(state))
}

pub fn delete_export_preset(state: &AppState, name: &str) -> Result<Settings, String> {
    {
        let mut s = lock(&state.settings);
        s.export_presets.retain(|p| p.name != name);
        save(state, &s)?;
    }
    Ok(get_settings(state))
}
