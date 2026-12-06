//! Import, preview, analysis and export pipelines, and the roll setters.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Instant;

use fng_engine::analyze::{analyze, Analysis};
use fng_engine::convert::{convert, levels};
use fng_engine::decode::{decode_file, load_tiff16, make_proxy, save_tiff16};
use fng_engine::export::{encode, resize_long_edge, to_jpeg_bytes};
use fng_engine::frame::detect_frame;
use fng_engine::warp::{extract_frame, Interp};
use fng_engine::{Adjust, ExportFormat, ExportPreset, FrameStatus, Geometry, Image16};
use fng_library::{Frame, ImportResult, ImportTarget, Library, Roll, RollSummary};
use rayon::prelude::*;
use serde::{Deserialize, Serialize};

pub use crate::state::{
    delete_export_preset, get_settings, library_problem, save_export_preset, set_library_root, set_tuning,
};
use crate::state::{lock, AppState, CachedFrame, CACHE_LIMIT};

const PROXY_EDGE: u32 = 1600;
const PREVIEW_QUALITY: u8 = 85;
const IMPORT_THREADS: usize = 4;
const EXPORT_THREADS: usize = 2;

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

impl Progress {
    /// A finished-frame event: `fraction = done / total`, `stage = "done"`.
    fn finished(job: &str, roll_id: &str, file_name: &str, done: usize, total: usize, started: Instant) -> Progress {
        Progress {
            job: job.to_string(),
            roll_id: roll_id.to_string(),
            frame_id: None,
            file_name: file_name.to_string(),
            stage: "done".to_string(),
            status: None,
            done,
            total,
            fraction: if total == 0 { 1.0 } else { done as f32 / total as f32 },
            elapsed_ms: started.elapsed().as_millis() as u64,
            eta_ms: None,
            frame_ms: None,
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
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ExportOutcome {
    pub dest_dir: String,
    pub files: Vec<String>,
    #[serde(default)]
    pub canceled: bool,
}

fn s<E: ToString>(e: E) -> String {
    e.to_string()
}

fn pool(threads: usize) -> Result<rayon::ThreadPool, String> {
    rayon::ThreadPoolBuilder::new().num_threads(threads).build().map_err(s)
}

fn find_frame<'a>(roll: &'a Roll, frame_id: &str) -> Result<&'a Frame, String> {
    roll.frames.iter().find(|f| f.id == frame_id).ok_or_else(|| format!("not found: {frame_id}"))
}

fn find_frame_mut<'a>(roll: &'a mut Roll, frame_id: &str) -> Result<&'a mut Frame, String> {
    roll.frames.iter_mut().find(|f| f.id == frame_id).ok_or_else(|| format!("not found: {frame_id}"))
}

fn effective_adjust(roll: &Roll, frame: &Frame, ov: Option<&AdjustOverride>) -> Adjust {
    let roll_adjust = ov.and_then(|o| o.roll_adjust).unwrap_or(roll.adjust);
    let frame_adjust = ov.and_then(|o| o.frame_adjust).unwrap_or(frame.adjust);
    roll_adjust.combined(&frame_adjust)
}

/// Decodes the original, writes its proxy and returns it.
fn build_proxy(lib: &Library, roll_id: &str, frame: &Frame) -> Result<(Image16, Image16), String> {
    let original = lib.original_path(roll_id, frame).map_err(s)?;
    let full = decode_file(&original).map_err(|e| format!("{}: {e}", frame.file_name))?;
    let proxy = make_proxy(&full, PROXY_EDGE);
    save_tiff16(&proxy, &lib.proxy_path(roll_id, &frame.id)).map_err(s)?;
    Ok((full, proxy))
}

/// The frame's proxy, rebuilt from the original when the file is missing.
fn load_proxy(lib: &Library, roll_id: &str, frame: &Frame) -> Result<Image16, String> {
    let path = lib.proxy_path(roll_id, &frame.id);
    if !path.exists() {
        return build_proxy(lib, roll_id, frame).map(|(_, proxy)| proxy);
    }
    load_tiff16(&path).map_err(s)
}

/// The proxy frame extracted with the frame's geometry and its analysis, from the cache when
/// the cached geometry and edge percentile are current and the proxy file still exists.
fn cached_frame(state: &AppState, roll_id: &str, frame: &Frame) -> Result<(Arc<Image16>, Arc<Analysis>), String> {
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
    let analysis = Arc::new(analyze(&extracted, edge_percentile));
    let mut cache = lock(&state.frames);
    if cache.len() >= CACHE_LIMIT && !cache.contains_key(&frame.id) {
        cache.clear();
    }
    cache.insert(
        frame.id.clone(),
        CachedFrame { geometry: frame.geometry.clone(), edge_percentile, frame: extracted.clone(), analysis: analysis.clone() },
    );
    Ok((extracted, analysis))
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
    }
}

pub fn list_rolls(state: &AppState) -> Result<Vec<RollSummary>, String> {
    state.library().list_rolls().map_err(s)
}

pub fn get_roll(state: &AppState, roll_id: &str) -> Result<Roll, String> {
    state.library().load_roll(roll_id).map_err(s)
}

pub fn rename_roll(state: &AppState, roll_id: &str, name: &str, film_stock: &str) -> Result<Roll, String> {
    let _rolls = lock(&state.rolls);
    state.library().rename_roll(roll_id, name, film_stock).map_err(s)
}

pub fn import_pipeline(
    state: &AppState,
    paths: &[PathBuf],
    target: &ImportTarget,
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ImportResult, String> {
    let started = Instant::now();
    let lib = state.library();
    let mut result = {
        let _rolls = lock(&state.rolls);
        lib.import(paths, target).map_err(s)?
    };
    let roll_id = result.roll.id.clone();
    let new_ids: HashSet<&str> = result.new_frame_ids.iter().map(String::as_str).collect();
    let work: Vec<Frame> = result.roll.frames.iter().filter(|f| new_ids.contains(f.id.as_str())).cloned().collect();
    let total = work.len();
    let done = AtomicUsize::new(0);
    let base = Geometry { inset: 0.01, rotation: 0, flip_h: false, ..Geometry::full() };
    let outcomes: Vec<(String, Result<(u32, u32, Geometry), String>)> = pool(IMPORT_THREADS)?.install(|| {
        work.par_iter()
            .map(|frame| {
                let outcome = build_proxy(&lib, &roll_id, frame)
                    .map(|(full, proxy)| (full.width, full.height, detected_geometry(&proxy, &base)));
                let n = done.fetch_add(1, Ordering::SeqCst) + 1;
                on_progress(Progress::finished("import", &roll_id, &frame.file_name, n, total, started));
                (frame.id.clone(), outcome)
            })
            .collect()
    });
    // The roll may have changed while the frames were decoded (the loose collection can be edited
    // meanwhile): apply the outcomes to the roll as it now is, under the lock.
    let _rolls = lock(&state.rolls);
    result.roll = lib.load_roll(&roll_id).map_err(s)?;
    for (id, outcome) in outcomes {
        let frame = find_frame_mut(&mut result.roll, &id)?;
        match outcome {
            Ok((width, height, geometry)) => {
                frame.width = width;
                frame.height = height;
                frame.geometry = geometry;
            }
            Err(_) => {
                let original = lib.original_path(&roll_id, frame).map_err(s)?;
                result.skipped.push(original.to_string_lossy().into_owned());
            }
        }
    }
    lib.save_roll(&result.roll).map_err(s)?;
    Ok(result)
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
    let l = levels(&a, &adjust, &state.tuning());
    Ok(AnalysisView {
        hist: [reduce_hist(&a.hist[0]), reduce_hist(&a.hist[1]), reduce_hist(&a.hist[2])],
        lo: a.lo,
        hi: a.hi,
        black: l.black,
        white: l.white,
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
            f.geometry.status = FrameStatus::Confirmed;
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

/// `<stem>.<ext>` in `dir`, or `<stem>-2.<ext>`, `<stem>-3.<ext>`, ... when taken on disk or by `reserved`.
fn unique_export_name(dir: &Path, stem: &str, ext: &str, reserved: &HashSet<String>) -> String {
    let free = |name: &String| !reserved.contains(name) && !dir.join(name).exists();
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
    on_progress: impl Fn(Progress) + Sync,
) -> Result<ExportOutcome, String> {
    let started = Instant::now();
    let lib = state.library();
    let roll = lib.load_roll(roll_id).map_err(s)?;
    let dest = match dest_dir {
        Some(d) => d,
        None => lib.export_dir(roll_id, &preset.name).map_err(s)?,
    };
    std::fs::create_dir_all(&dest).map_err(|e| format!("{}: {e}", dest.display()))?;
    let ext = match preset.format {
        ExportFormat::Jpeg => "jpg",
        ExportFormat::Tiff => "tif",
    };
    let mut reserved = HashSet::new();
    let mut jobs = Vec::new();
    for id in frame_ids {
        let frame = find_frame(&roll, id)?;
        let stem = Path::new(&frame.file_name).file_stem().unwrap_or_default().to_string_lossy().into_owned();
        let name = unique_export_name(&dest, &stem, ext, &reserved);
        reserved.insert(name.clone());
        jobs.push((frame, name));
    }
    let tuning = state.tuning();
    let total = jobs.len();
    let done = AtomicUsize::new(0);
    let results: Vec<Result<String, String>> = pool(EXPORT_THREADS)?.install(|| {
        jobs.par_iter()
            .map(|(frame, name)| {
                let result = (|| {
                    let (_, analysis) = cached_frame(state, roll_id, frame)?;
                    let original = lib.original_path(roll_id, frame).map_err(s)?;
                    let full = decode_file(&original).map_err(s)?;
                    let extracted = extract_frame(&full, &frame.geometry, Interp::Bicubic, None);
                    let positive = convert(&extracted, &analysis, &effective_adjust(&roll, frame, None), &tuning);
                    encode(&positive, preset, &dest.join(name)).map_err(s)?;
                    Ok(name.clone())
                })()
                .map_err(|e: String| format!("{}: {e}", frame.file_name));
                let n = done.fetch_add(1, Ordering::SeqCst) + 1;
                on_progress(Progress::finished("export", roll_id, &frame.file_name, n, total, started));
                result
            })
            .collect()
    });
    let files = results.into_iter().collect::<Result<Vec<_>, _>>()?;
    Ok(ExportOutcome { dest_dir: dest.to_string_lossy().into_owned(), files, canceled: false })
}
