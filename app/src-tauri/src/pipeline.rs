//! Import, preview, analysis and export pipelines, and the roll setters.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use fng_engine::analyze::{analyze_inner, clip_shares, Analysis};
use fng_engine::convert::{convert, levels};
use fng_engine::decode::{decode_file_sized, load_tiff16, make_proxy, save_tiff16, scan_info, RawSize};
use fng_engine::export::{encode, export_name, resize_long_edge, to_jpeg_bytes};
use fng_engine::frame::detect_frame;
use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{Adjust, ExportFormat, ExportPreset, FrameStatus, Geometry, Image16, Orientation};
use fng_library::{Frame, ImportResult, ImportTarget, Library, Roll, RollInfo, RollSummary, Settings};
use fng_orient::decide;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

pub use crate::state::{
    delete_export_preset, get_settings, library_problem, save_export_preset, set_library_root, set_tuning,
};
use crate::state::{lock, start_job, AppState, CachedFrame, CACHE_LIMIT};

const PROXY_EDGE: u32 = 1600;
const PREVIEW_QUALITY: u8 = 85;
const IMPORT_THREADS: usize = 4;
const EXPORT_THREADS: usize = 2;
/// Long edge of the positive the orientation detector looks at.
const ORIENT_EDGE: u32 = 768;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Progress {
    /// "import" or "export".
    pub job: String,
    pub roll_id: String,
    pub frame_id: Option<String>,
    pub file_name: String,
    /// "copying", "reading", "edges", "color", "writing", "done" or "failed".
    pub stage: String,
    pub status: Option<FrameStatus>,
    pub done: usize,
    pub total: usize,
    pub fraction: f32,
    pub elapsed_ms: u64,
    pub eta_ms: Option<u64>,
    pub frame_ms: Option<u64>,
}

/// Builds the progress events of one job: fraction, elapsed time and ETA (Constraint 5).
#[derive(Clone, Debug)]
pub struct ProgressClock {
    pub job: String,
    pub roll_id: String,
    pub total: usize,
    pub started: Instant,
    /// Share of the fraction that copying carries: 0.15 for import, 0 for resume and export.
    pub copy_share: f32,
}

impl ProgressClock {
    /// A clock whose fraction is `done / total` (resume and export).
    pub fn new(job: &str, roll_id: &str, total: usize) -> ProgressClock {
        ProgressClock { job: job.to_string(), roll_id: roll_id.to_string(), total, started: Instant::now(), copy_share: 0.0 }
    }

    /// An import clock: fraction `(0.15 * copied + 0.85 * processed) / total`.
    pub fn importing(roll_id: &str, total: usize) -> ProgressClock {
        ProgressClock { copy_share: 0.15, ..ProgressClock::new("import", roll_id, total) }
    }

    /// `frame` is `(frame_id, file_name)`.
    pub fn event(
        &self,
        frame: (Option<&str>, &str),
        stage: &str,
        status: Option<FrameStatus>,
        copied: usize,
        processed: usize,
        frame_ms: Option<u64>,
    ) -> Progress {
        let total = self.total;
        let fraction = if total == 0 || (processed >= total && (self.copy_share == 0.0 || copied >= total)) {
            1.0
        } else {
            let f = (self.copy_share * copied as f32 + (1.0 - self.copy_share) * processed as f32) / total as f32;
            f.clamp(0.0, 1.0)
        };
        let elapsed_ms = self.started.elapsed().as_millis() as u64;
        let eta_ms = if fraction >= 0.05 && elapsed_ms >= 1000 {
            Some((elapsed_ms as f64 * (1.0 - fraction as f64) / fraction as f64) as u64)
        } else {
            None
        };
        Progress {
            job: self.job.clone(),
            roll_id: self.roll_id.clone(),
            frame_id: frame.0.map(str::to_string),
            file_name: frame.1.to_string(),
            stage: stage.to_string(),
            status,
            done: processed,
            total,
            fraction,
            elapsed_ms,
            eta_ms,
            frame_ms,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct AdjustOverride {
    #[serde(default)]
    pub roll_adjust: Option<Adjust>,
    #[serde(default)]
    pub frame_adjust: Option<Adjust>,
}

/// `hist`: 256 bins per channel.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct AnalysisView {
    pub hist: [Vec<u32>; 3],
    pub lo: [f32; 3],
    pub hi: [f32; 3],
    pub black: [f32; 3],
    pub white: [f32; 3],
    /// Levels with the trims of the effective adjust set to zero.
    pub auto_black: [f32; 3],
    pub auto_white: [f32; 3],
    /// Clipped percentages per channel, 0..100.
    pub clip_low: [f32; 3],
    pub clip_high: [f32; 3],
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ExportOutcome {
    pub dest_dir: String,
    pub files: Vec<String>,
    #[serde(default)]
    pub canceled: bool,
}

pub(crate) fn s<E: ToString>(e: E) -> String {
    e.to_string()
}

pub(crate) fn find_frame<'a>(roll: &'a Roll, frame_id: &str) -> Result<&'a Frame, String> {
    roll.frames.iter().find(|f| f.id == frame_id).ok_or_else(|| format!("not found: {frame_id}"))
}

fn find_frame_mut<'a>(roll: &'a mut Roll, frame_id: &str) -> Result<&'a mut Frame, String> {
    roll.frames.iter_mut().find(|f| f.id == frame_id).ok_or_else(|| format!("not found: {frame_id}"))
}

pub(crate) fn effective_adjust(roll: &Roll, frame: &Frame, ov: Option<&AdjustOverride>) -> Adjust {
    let roll_adjust = ov.and_then(|o| o.roll_adjust).unwrap_or(roll.adjust);
    let frame_adjust = ov.and_then(|o| o.frame_adjust).unwrap_or(frame.adjust);
    roll_adjust.combined(&frame_adjust)
}

/// Decodes the original at half size, writes its proxy and returns it.
fn build_proxy(lib: &Library, roll_id: &str, frame: &Frame) -> Result<Image16, String> {
    let original = lib.original_path(roll_id, frame).map_err(s)?;
    let half = decode_file_sized(&original, RawSize::Half).map_err(|e| format!("{}: {e}", frame.file_name))?;
    let proxy = make_proxy(&half, PROXY_EDGE);
    save_tiff16(&proxy, &lib.proxy_path(roll_id, &frame.id)).map_err(s)?;
    Ok(proxy)
}

/// The frame's proxy, rebuilt from the original when the file is missing.
pub(crate) fn load_proxy(lib: &Library, roll_id: &str, frame: &Frame) -> Result<Image16, String> {
    let path = lib.proxy_path(roll_id, &frame.id);
    if !path.exists() {
        return build_proxy(lib, roll_id, frame);
    }
    load_tiff16(&path).map_err(s)
}

/// The proxy frame extracted with the frame's geometry and its analysis, from the cache when
/// the cached geometry and edge percentile are current and the proxy file still exists.
pub(crate) fn cached_frame(state: &AppState, roll_id: &str, frame: &Frame) -> Result<(Arc<Image16>, Arc<Analysis>), String> {
    let lib = state.library();
    let edge_percentile = state.tuning().edge_percentile;
    let proxy_exists = lib.proxy_path(roll_id, &frame.id).exists();
    if proxy_exists {
        let cache = lock(&state.frames);
        if let Some(c) = cache.get(&frame.id) {
            if c.geometry == frame.geometry && c.edge_percentile == edge_percentile {
                return Ok((c.frame.clone(), c.analysis.clone()));
            }
        }
    }
    let proxy = load_proxy(&lib, roll_id, frame)?;
    let extracted = Arc::new(extract_frame(&proxy, &frame.geometry, Interp::Bilinear, None));
    let analysis = Arc::new(analyze_inner(&extracted, edge_percentile));
    cache_frame(state, &frame.id, &frame.geometry, edge_percentile, &extracted, &analysis);
    Ok((extracted, analysis))
}

fn cache_frame(
    state: &AppState,
    frame_id: &str,
    geometry: &Geometry,
    edge_percentile: f32,
    extracted: &Arc<Image16>,
    analysis: &Arc<Analysis>,
) {
    let mut cache = lock(&state.frames);
    if cache.len() >= CACHE_LIMIT && !cache.contains_key(frame_id) {
        cache.clear();
    }
    cache.insert(
        frame_id.to_string(),
        CachedFrame { geometry: geometry.clone(), edge_percentile, frame: extracted.clone(), analysis: analysis.clone() },
    );
}

fn detected_geometry(proxy: &Image16, keep: &Geometry) -> Geometry {
    let d = detect_frame(proxy);
    Geometry {
        corners: d.corners,
        inset: keep.inset,
        rotation: keep.rotation,
        flip_h: keep.flip_h,
        status: d.status,
        confidence: d.confidence,
        straighten: keep.straighten,
        flip_v: keep.flip_v,
        orientation: keep.orientation,
    }
}

/// The rotation and orientation for a frame, judged on the positive of `extracted` (the proxy
/// frame with rotation 0 and the frame's flips) with zero adjustments, at most 768 px, 8-bit.
/// A confident verdict gives its turn and `Auto`; an unsure verdict or a detector error keeps
/// `current` and gives `Unsure`.
fn judge_orientation(state: &AppState, extracted: &Image16, analysis: &Analysis, current: u16) -> (u16, Orientation) {
    let positive = resize_long_edge(&convert(extracted, analysis, &Adjust::default(), &state.tuning()), ORIENT_EDGE);
    let rgb: Vec<u8> = positive.data.iter().map(|&v| ((v as u32 + 128) / 257) as u8).collect();
    match (state.judge)(&rgb, positive.width, positive.height).map(|v| decide(&v)) {
        Ok(Some(turn)) => (turn, Orientation::Auto),
        Ok(None) | Err(_) => (current, Orientation::Unsure),
    }
}

pub fn list_rolls(state: &AppState) -> Result<Vec<RollSummary>, String> {
    state.library().list_rolls().map_err(s)
}

pub fn get_roll(state: &AppState, roll_id: &str) -> Result<Roll, String> {
    state.library().load_roll(roll_id).map_err(s)
}

pub fn set_roll_info(state: &AppState, roll_id: &str, info: &RollInfo) -> Result<Roll, String> {
    let _rolls = lock(&state.rolls);
    state.library().set_roll_info(roll_id, info).map_err(s)
}

const IMPORT_BUSY: &str = "An import is already running";

pub fn import_pipeline(
    state: &AppState,
    paths: &[PathBuf],
    target: &ImportTarget,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ImportResult, String> {
    import_pipeline_threads(state, paths, target, IMPORT_THREADS, on_progress)
}

/// `import_pipeline` on `threads` worker threads; tests use it to force one thread.
#[doc(hidden)]
pub fn import_pipeline_threads(
    state: &AppState,
    paths: &[PathBuf],
    target: &ImportTarget,
    threads: usize,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ImportResult, String> {
    let staged = staging_folders(&state.library(), paths);
    let result = import_frames(state, paths, target, threads, on_progress);
    if result.is_ok() {
        for dir in staged {
            let _ = std::fs::remove_dir_all(dir);
        }
    }
    result
}

/// The `<root>/.staging/<id>/` folders `paths` were picked into, when every path is directly in
/// one of them; otherwise none, and nothing is removed after the import.
fn staging_folders(lib: &Library, paths: &[PathBuf]) -> Vec<PathBuf> {
    let Ok(staging) = lib.staging_dir().canonicalize() else { return Vec::new() };
    let mut folders = Vec::new();
    for path in paths {
        let Some(folder) = path.parent().and_then(|p| p.canonicalize().ok()) else { return Vec::new() };
        if folder.parent() != Some(staging.as_path()) {
            return Vec::new();
        }
        if !folders.contains(&folder) {
            folders.push(folder);
        }
    }
    folders
}

fn import_frames(
    state: &AppState,
    paths: &[PathBuf],
    target: &ImportTarget,
    threads: usize,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ImportResult, String> {
    let _running = start_job(&state.import_running, IMPORT_BUSY)?;
    state.cancel_import.store(false, Ordering::SeqCst);
    let lib = state.library();
    // The roll id is not known until the copy is done: copying events carry an empty `roll_id`.
    let mut clock = ProgressClock::importing("", 0);
    let mut result = {
        let _rolls = lock(&state.rolls);
        lib.import_with(paths, target, &mut |copied, total, file_name| {
            clock.total = total;
            on_progress(clock.event((None, file_name), "copying", None, copied, 0, None));
        })
        .map_err(s)?
    };
    let roll_id = result.roll.id.clone();
    let new_ids: HashSet<&str> = result.new_frame_ids.iter().map(String::as_str).collect();
    let work: Vec<Frame> = result.roll.frames.iter().filter(|f| new_ids.contains(f.id.as_str())).cloned().collect();
    let clock = ProgressClock { roll_id: roll_id.clone(), total: work.len(), ..clock };
    let (skipped, canceled) = process_frames(state, &lib, &roll_id, &work, threads, &clock, work.len(), &on_progress)?;
    result.skipped.extend(skipped);
    result.canceled = canceled;
    result.roll = {
        let _rolls = lock(&state.rolls);
        lib.load_roll(&roll_id).map_err(s)?
    };
    let present: HashSet<&str> = result.roll.frames.iter().map(|f| f.id.as_str()).collect();
    result.new_frame_ids.retain(|id| present.contains(id.as_str()));
    Ok(result)
}

/// Processes the roll's pending frames (`width == 0`), as import does after copying.
pub fn process_pending(
    state: &AppState,
    roll_id: &str,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ImportResult, String> {
    let _running = start_job(&state.import_running, IMPORT_BUSY)?;
    state.cancel_import.store(false, Ordering::SeqCst);
    let lib = state.library();
    let work: Vec<Frame> = {
        let _rolls = lock(&state.rolls);
        lib.load_roll(roll_id).map_err(s)?.frames.into_iter().filter(|f| f.width == 0).collect()
    };
    let clock = ProgressClock::new("import", roll_id, work.len());
    let (skipped, canceled) = process_frames(state, &lib, roll_id, &work, IMPORT_THREADS, &clock, 0, &on_progress)?;
    let roll = {
        let _rolls = lock(&state.rolls);
        lib.load_roll(roll_id).map_err(s)?
    };
    Ok(ImportResult { roll, new_frame_ids: work.into_iter().map(|f| f.id).collect(), skipped, canceled })
}

/// Reads, detects and analyzes each frame on `threads` workers, saving each into the roll as it
/// finishes. A frame whose turn comes after a cancel request is left pending. Returns the
/// originals that could not be read and whether a cancel left frames unprocessed.
#[allow(clippy::too_many_arguments)]
fn process_frames(
    state: &AppState,
    lib: &Library,
    roll_id: &str,
    frames: &[Frame],
    threads: usize,
    clock: &ProgressClock,
    copied: usize,
    on_progress: &(impl Fn(Progress) + Sync),
) -> Result<(Vec<String>, bool), String> {
    let edge_percentile = state.tuning().edge_percentile;
    let base = Geometry { inset: 0.01, rotation: 0, flip_h: false, ..Geometry::full() };
    let next = AtomicUsize::new(0);
    // Holds the processed count; events are built and sent under it so `fraction` never decreases.
    let processed = Mutex::new(0usize);
    let skipped = Mutex::new(Vec::new());
    let canceled = Mutex::new(false);
    let error: Mutex<Option<String>> = Mutex::new(None);

    let emit = |frame: &Frame, stage: &str, status: Option<FrameStatus>, finished: bool, frame_ms: Option<u64>| {
        let mut n = lock(&processed);
        if finished {
            *n += 1;
        }
        on_progress(clock.event((Some(&frame.id), &frame.file_name), stage, status, copied, *n, frame_ms));
    };

    let one = |frame: &Frame| -> Result<(), String> {
        let started = Instant::now();
        emit(frame, "reading", None, false, None);
        let original = lib.original_path(roll_id, frame).map_err(s)?;
        let read = (|| {
            let info = scan_info(&original).map_err(s)?;
            let half = decode_file_sized(&original, RawSize::Half).map_err(s)?;
            Ok::<_, String>((info, make_proxy(&half, PROXY_EDGE)))
        })();
        let (info, proxy) = match read {
            Ok(r) => r,
            Err(_) => {
                emit(frame, "failed", None, true, Some(started.elapsed().as_millis() as u64));
                let _rolls = lock(&state.rolls);
                let mut roll = lib.load_roll(roll_id).map_err(s)?;
                roll.frames.retain(|f| f.id != frame.id);
                lib.save_roll(&roll).map_err(s)?;
                lock(&skipped).push(original.to_string_lossy().into_owned());
                return Ok(());
            }
        };
        save_tiff16(&proxy, &lib.proxy_path(roll_id, &frame.id)).map_err(s)?;

        emit(frame, "edges", None, false, None);
        let geometry = detected_geometry(&proxy, &base);

        emit(frame, "color", None, false, None);
        let mut geometry = geometry;
        let extracted = Arc::new(extract_frame(&proxy, &geometry, Interp::Bilinear, None));
        let analysis = Arc::new(analyze_inner(&extracted, edge_percentile));
        (geometry.rotation, geometry.orientation) = judge_orientation(state, &extracted, &analysis, 0);
        if geometry.rotation == 0 {
            cache_frame(state, &frame.id, &geometry, edge_percentile, &extracted, &analysis);
        }

        {
            let _rolls = lock(&state.rolls);
            let mut roll = lib.load_roll(roll_id).map_err(s)?;
            if let Some(f) = roll.frames.iter_mut().find(|f| f.id == frame.id) {
                f.width = info.width;
                f.height = info.height;
                f.meta = Some(info.meta);
                f.geometry = geometry.clone();
                lib.save_roll(&roll).map_err(s)?;
            }
        }
        emit(frame, "done", Some(geometry.status), true, Some(started.elapsed().as_millis() as u64));
        Ok(())
    };

    std::thread::scope(|scope| {
        for _ in 0..threads.max(1).min(frames.len()) {
            scope.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    let Some(frame) = frames.get(i) else { break };
                    if state.cancel_import.load(Ordering::SeqCst) {
                        *lock(&canceled) = true;
                        continue;
                    }
                    if let Err(e) = one(frame) {
                        lock(&error).get_or_insert(format!("{}: {e}", frame.file_name));
                    }
                }
            });
        }
    });
    if let Some(e) = error.into_inner().unwrap_or_else(|e| e.into_inner()) {
        return Err(e);
    }
    let skipped = skipped.into_inner().unwrap_or_else(|e| e.into_inner());
    let canceled = canceled.into_inner().unwrap_or_else(|e| e.into_inner());
    Ok((skipped, canceled))
}

pub fn scan_preview(state: &AppState, roll_id: &str, frame_id: &str) -> Result<Vec<u8>, String> {
    let lib = state.library();
    let roll = lib.load_roll(roll_id).map_err(s)?;
    let proxy = load_proxy(&lib, roll_id, find_frame(&roll, frame_id)?)?;
    Ok(to_jpeg_bytes(&proxy, PREVIEW_QUALITY))
}

pub fn render_frame(
    state: &AppState,
    roll_id: &str,
    frame_id: &str,
    max_edge: u32,
    override_: Option<&AdjustOverride>,
) -> Result<Vec<u8>, String> {
    let roll = get_roll(state, roll_id)?;
    let frame = find_frame(&roll, frame_id)?;
    let adjust = effective_adjust(&roll, frame, override_);
    let (extracted, analysis) = cached_frame(state, roll_id, frame)?;
    let positive = convert(&extracted, &analysis, &adjust, &state.tuning());
    Ok(to_jpeg_bytes(&resize_long_edge(&positive, max_edge), PREVIEW_QUALITY))
}

fn reduce_hist(hist: &[u32]) -> Vec<u32> {
    hist.chunks(4).map(|c| c.iter().sum()).collect()
}

pub fn analysis_view(
    state: &AppState,
    roll_id: &str,
    frame_id: &str,
    override_: Option<&AdjustOverride>,
) -> Result<AnalysisView, String> {
    let roll = get_roll(state, roll_id)?;
    let frame = find_frame(&roll, frame_id)?;
    let adjust = effective_adjust(&roll, frame, override_);
    let (_, a) = cached_frame(state, roll_id, frame)?;
    let tuning = state.tuning();
    let l = levels(&a, &adjust, &tuning);
    let auto = levels(&a, &Adjust { black_trim: [0.0; 3], white_trim: [0.0; 3], ..adjust }, &tuning);
    let (clip_low, clip_high) = clip_shares(&a, &l, &adjust);
    Ok(AnalysisView {
        hist: [reduce_hist(&a.hist[0]), reduce_hist(&a.hist[1]), reduce_hist(&a.hist[2])],
        lo: a.lo,
        hi: a.hi,
        black: l.black,
        white: l.white,
        auto_black: auto.black,
        auto_white: auto.white,
        clip_low,
        clip_high,
    })
}

fn update_roll(state: &AppState, roll_id: &str, change: impl FnOnce(&mut Roll) -> Result<(), String>) -> Result<Roll, String> {
    let lib = state.library();
    let _rolls = lock(&state.rolls);
    let mut roll = lib.load_roll(roll_id).map_err(s)?;
    change(&mut roll)?;
    lib.save_roll(&roll).map_err(s)?;
    Ok(roll)
}

pub fn set_geometry(state: &AppState, roll_id: &str, frame_id: &str, geometry: Geometry) -> Result<(), String> {
    update_roll(state, roll_id, |roll| {
        find_frame_mut(roll, frame_id)?.geometry = geometry;
        Ok(())
    })
    .map(|_| ())
}

pub fn set_roll_adjust(state: &AppState, roll_id: &str, adjust: Adjust) -> Result<(), String> {
    update_roll(state, roll_id, |roll| {
        roll.adjust = adjust;
        Ok(())
    })
    .map(|_| ())
}

pub fn set_frame_adjust(state: &AppState, roll_id: &str, frame_id: &str, adjust: Adjust) -> Result<(), String> {
    update_roll(state, roll_id, |roll| {
        find_frame_mut(roll, frame_id)?.adjust = adjust;
        Ok(())
    })
    .map(|_| ())
}

pub fn apply_geometry_to_roll(state: &AppState, roll_id: &str, from_frame_id: &str) -> Result<Roll, String> {
    update_roll(state, roll_id, |roll| {
        let src = find_frame(roll, from_frame_id)?.geometry.clone();
        for f in roll.frames.iter_mut().filter(|f| f.id != from_frame_id) {
            f.geometry.corners = src.corners;
            f.geometry.inset = src.inset;
            f.geometry.rotation = src.rotation;
            f.geometry.flip_h = src.flip_h;
            f.geometry.flip_v = src.flip_v;
            f.geometry.straighten = src.straighten;
            f.geometry.status = FrameStatus::Confirmed;
            f.geometry.orientation = Orientation::Manual;
        }
        Ok(())
    })
}

pub fn redetect_frame(state: &AppState, roll_id: &str, frame_id: &str) -> Result<Geometry, String> {
    // Decode and detect outside the roll lock; only the change itself is made under it.
    let lib = state.library();
    let roll = lib.load_roll(roll_id).map_err(s)?;
    let proxy = load_proxy(&lib, roll_id, find_frame(&roll, frame_id)?)?;
    let mut geometry = None;
    update_roll(state, roll_id, |roll| {
        let frame = find_frame_mut(roll, frame_id)?;
        frame.geometry = detected_geometry(&proxy, &frame.geometry);
        geometry = Some(frame.geometry.clone());
        Ok(())
    })?;
    geometry.ok_or_else(|| format!("not found: {frame_id}"))
}

/// Judges again which way up every processed frame of the roll is, except frames the
/// photographer turned or confirmed (`Manual`). Refused while an import or an export runs, and
/// holds the import slot while it runs. Each frame is judged on its stored proxy with rotation 0
/// and its flips; an unsure verdict keeps the frame's rotation and marks it `Unsure`.
pub fn auto_rotate_roll(state: &AppState, roll_id: &str) -> Result<Roll, String> {
    let _running = start_job(&state.import_running, IMPORT_BUSY)?;
    if state.export_running.load(Ordering::SeqCst) {
        return Err("An export is running".to_string());
    }
    let lib = state.library();
    let roll = lib.load_roll(roll_id).map_err(s)?;
    let edge_percentile = state.tuning().edge_percentile;
    let judged: Vec<(String, u16, Orientation)> = roll
        .frames
        .par_iter()
        .filter(|f| f.width > 0 && f.geometry.orientation != Orientation::Manual)
        .map(|f| {
            let proxy = load_proxy(&lib, roll_id, f)?;
            let upright = Geometry { rotation: 0, ..f.geometry.clone() };
            let extracted = extract_frame(&proxy, &upright, Interp::Bilinear, None);
            let analysis = analyze_inner(&extracted, edge_percentile);
            let (rotation, orientation) = judge_orientation(state, &extracted, &analysis, f.geometry.rotation);
            Ok((f.id.clone(), rotation, orientation))
        })
        .collect::<Result<_, String>>()?;
    update_roll(state, roll_id, |roll| {
        for (id, rotation, orientation) in judged {
            // A frame turned by hand while the detector ran keeps the photographer's turn.
            if let Some(f) = roll.frames.iter_mut().find(|f| f.id == id && f.geometry.orientation != Orientation::Manual) {
                f.geometry.rotation = rotation;
                f.geometry.orientation = orientation;
            }
        }
        Ok(())
    })
}

/// `<stem>.<ext>` in `dir`, or `<stem>-2.<ext>`, `<stem>-3.<ext>`, ... when taken on disk or by `reserved`
/// (lowercased names: Windows and macOS file systems ignore case, so `A.jpg` would overwrite `a.jpg`).
fn unique_export_name(dir: &Path, stem: &str, ext: &str, reserved: &HashSet<String>) -> String {
    let free = |name: &String| !reserved.contains(&name.to_lowercase()) && !dir.join(name).exists();
    let first = format!("{stem}.{ext}");
    if free(&first) {
        return first;
    }
    (2..).map(|n| format!("{stem}-{n}.{ext}")).find(|name| free(name)).unwrap()
}

pub fn export_pipeline(
    state: &AppState,
    roll_id: &str,
    frame_ids: &[String],
    preset: &ExportPreset,
    dest_dir: Option<PathBuf>,
    roll_folder: bool,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ExportOutcome, String> {
    export_pipeline_threads(state, roll_id, frame_ids, preset, dest_dir, roll_folder, EXPORT_THREADS, on_progress)
}

/// The folder a roll's export goes into under a chosen destination: the
/// roll's name made safe for a folder name; an empty name becomes `Roll`.
pub fn roll_folder_name(name: &str) -> String {
    if name.trim().is_empty() { "Roll".to_string() } else { fng_library::sanitize(name) }
}

/// Where an export goes when no folder was chosen: `<export_root>/<roll folder name>` when the
/// platform has an export root (iOS: `<Documents>/Exports`), otherwise the library's own folder.
pub fn default_export_dest(
    export_root: Option<PathBuf>,
    roll_name: &str,
    library_dir: impl FnOnce() -> Result<PathBuf, String>,
) -> Result<PathBuf, String> {
    match export_root {
        Some(root) => Ok(root.join(roll_folder_name(roll_name))),
        None => library_dir(),
    }
}

/// `export_pipeline` on `threads` worker threads; tests use it to force one thread.
#[doc(hidden)]
pub fn export_pipeline_threads(
    state: &AppState,
    roll_id: &str,
    frame_ids: &[String],
    preset: &ExportPreset,
    dest_dir: Option<PathBuf>,
    roll_folder: bool,
    threads: usize,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ExportOutcome, String> {
    let _running = start_job(&state.export_running, "An export is already running")?;
    state.cancel_export.store(false, Ordering::SeqCst);
    let lib = state.library();
    let roll = lib.load_roll(roll_id).map_err(s)?;
    let dest = match dest_dir {
        Some(d) if roll_folder => d.join(roll_folder_name(&roll.name)),
        Some(d) => d,
        None => default_export_dest(Settings::default_export_root(), &roll.name, || lib.export_dir(roll_id, &preset.name).map_err(s))?,
    };
    let ext = match preset.format {
        ExportFormat::Jpeg => "jpg",
        ExportFormat::Tiff => "tif",
    };
    let mut jobs = Vec::new();
    for id in frame_ids {
        let frame = find_frame(&roll, id)?;
        if frame.width == 0 {
            return Err(format!("{}: not processed yet", frame.file_name));
        }
        let index = roll.frames.iter().position(|f| f.id == frame.id).unwrap_or(0) + 1;
        let stem = Path::new(&frame.file_name).file_stem().unwrap_or_default().to_string_lossy().into_owned();
        jobs.push((frame, export_name(&preset.naming, &roll.name, index, &stem)));
    }
    std::fs::create_dir_all(&dest).map_err(|e| format!("{}: {e}", dest.display()))?;
    let mut reserved = HashSet::new();
    let jobs: Vec<(&Frame, String)> = jobs
        .into_iter()
        .map(|(frame, stem)| {
            let name = unique_export_name(&dest, &stem, ext, &reserved);
            reserved.insert(name.to_lowercase());
            (frame, name)
        })
        .collect();

    let tuning = state.tuning();
    let clock = ProgressClock::new("export", roll_id, jobs.len());
    let next = AtomicUsize::new(0);
    // Holds the done count; events are built and sent under it so `fraction` never decreases.
    let done = Mutex::new(0usize);
    let written: Mutex<Vec<Option<String>>> = Mutex::new(vec![None; jobs.len()]);
    let canceled = Mutex::new(false);
    let error: Mutex<Option<String>> = Mutex::new(None);

    let emit = |frame: &Frame, stage: &str, finished: bool, frame_ms: Option<u64>| {
        let mut n = lock(&done);
        if finished {
            *n += 1;
        }
        on_progress(clock.event((Some(&frame.id), &frame.file_name), stage, None, 0, *n, frame_ms));
    };

    let one = |frame: &Frame, name: &str| -> Result<(), String> {
        let started = Instant::now();
        emit(frame, "reading", false, None);
        let (_, analysis) = cached_frame(state, roll_id, frame)?;
        let original = lib.original_path(roll_id, frame).map_err(s)?;
        let full = decode_file_sized(&original, RawSize::Full).map_err(s)?;
        let extracted = extract_frame(&full, &frame.geometry, Interp::Bicubic, None);
        drop(full);
        let positive = convert(&extracted, &analysis, &effective_adjust(&roll, frame, None), &tuning);
        drop(extracted);
        emit(frame, "writing", false, None);
        encode(&positive, preset, &dest.join(name)).map_err(s)?;
        emit(frame, "done", true, Some(started.elapsed().as_millis() as u64));
        Ok(())
    };

    std::thread::scope(|scope| {
        for _ in 0..threads.max(1).min(jobs.len()) {
            scope.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::SeqCst);
                    let Some((frame, name)) = jobs.get(i) else { break };
                    if state.cancel_export.load(Ordering::SeqCst) {
                        *lock(&canceled) = true;
                        continue;
                    }
                    match one(frame, name) {
                        Ok(()) => lock(&written)[i] = Some(name.clone()),
                        Err(e) => {
                            lock(&error).get_or_insert(format!("{}: {e}", frame.file_name));
                        }
                    }
                }
            });
        }
    });

    let written = written.into_inner().unwrap_or_else(|e| e.into_inner());
    let written_ids: HashSet<&str> =
        jobs.iter().zip(&written).filter(|(_, w)| w.is_some()).map(|((f, _), _)| f.id.as_str()).collect();
    if !written_ids.is_empty() {
        let now = chrono::Utc::now().to_rfc3339();
        let _rolls = lock(&state.rolls);
        let mut saved = lib.load_roll(roll_id).map_err(s)?;
        for f in saved.frames.iter_mut().filter(|f| written_ids.contains(f.id.as_str())) {
            f.exported_at = Some(now.clone());
        }
        lib.save_roll(&saved).map_err(s)?;
    }
    if let Some(e) = error.into_inner().unwrap_or_else(|e| e.into_inner()) {
        return Err(e);
    }
    let canceled = canceled.into_inner().unwrap_or_else(|e| e.into_inner());
    let files = written.into_iter().flatten().collect();
    Ok(ExportOutcome { dest_dir: dest.to_string_lossy().into_owned(), files, canceled })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_export_name_ignores_case() {
        let dir = tempfile::tempdir().unwrap();
        let mut reserved = HashSet::new();
        reserved.insert("a.jpg".to_string());
        assert_eq!(unique_export_name(dir.path(), "A", "jpg", &reserved), "A-2.jpg");
        std::fs::write(dir.path().join("b.jpg"), b"x").unwrap();
        assert_eq!(unique_export_name(dir.path(), "b", "jpg", &HashSet::new()), "b-2.jpg");
    }

    #[test]
    fn default_export_dest_uses_the_export_root_when_there_is_one() {
        let lib = PathBuf::from("/lib/Rolls/r1/Exports/Web");
        assert_eq!(
            default_export_dest(Some(PathBuf::from("/docs/Exports")), "A/B", || Ok(lib.clone())).unwrap(),
            PathBuf::from("/docs/Exports").join(roll_folder_name("A/B"))
        );
        assert_eq!(default_export_dest(None, "A/B", || Ok(lib.clone())).unwrap(), lib);
    }
}
