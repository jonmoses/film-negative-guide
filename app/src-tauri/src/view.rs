//! Views of a frame: rendered regions, pixel probes, thumbnails, sizes and export estimates.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use fng_engine::convert::{probe, render, RenderMode};
use fng_engine::decode::{decode_file_sized, RawSize};
use fng_engine::export::{resize_long_edge, resize_to, to_jpeg_bytes};
use fng_engine::warp::{crop, crop_resized, extract_frame, output_size, Interp};
use fng_engine::{ExportFormat, ExportPreset, Geometry, Image16};
use fng_library::Frame;
use serde::{Deserialize, Serialize};

use crate::pipeline::{cached_frame, effective_adjust, find_frame, get_roll, load_proxy, s, AdjustOverride};
use crate::state::{lock, AppState, FullFrame, THUMB_LIMIT};

/// Counts the Full decodes made for `source: "full"` views.
pub static FULL_DECODES: AtomicUsize = AtomicUsize::new(0);

const VIEW_QUALITY: u8 = 90;
const MAX_VIEW_SIZE: u32 = 4096;
const THUMB_EDGE: u32 = 320;
const THUMB_QUALITY: u8 = 85;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ViewSource {
    Proxy,
    Full,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ViewMode {
    Positive,
    Negative,
}

/// `rect` is `[x, y, w, h]` normalized in the oriented frame.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ViewRequest {
    pub source: ViewSource,
    pub rect: [f32; 4],
    pub out_width: u32,
    pub out_height: u32,
    pub mode: ViewMode,
    pub clipping: bool,
}

/// `x`, `y`: pixels of the full-resolution frame; `negative` 0..1; `positive` 0..255.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Probe {
    pub x: u32,
    pub y: u32,
    pub negative: [f32; 3],
    pub positive: [u8; 3],
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ThumbKind {
    Positive,
    Scan,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct FrameEstimate {
    pub frame_id: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ExportEstimate {
    pub files: usize,
    pub bytes: u64,
    pub free_bytes: Option<u64>,
    pub frames: Vec<FrameEstimate>,
}

/// The frame extracted from the Full decode, reused while its frame and geometry are current.
/// Requests that miss wait on `full_decode` for the decode in progress, then reuse it.
fn full_frame(state: &AppState, roll_id: &str, frame: &Frame) -> Result<Arc<Image16>, String> {
    let _decode = lock(&state.full_decode);
    {
        let full = lock(&state.full);
        if let Some(f) = full.as_ref() {
            if f.frame_id == frame.id && f.geometry == frame.geometry {
                return Ok(f.frame.clone());
            }
        }
    }
    let original = state.library().original_path(roll_id, frame).map_err(s)?;
    let decoded = decode_file_sized(&original, RawSize::Full).map_err(s)?;
    FULL_DECODES.fetch_add(1, Ordering::SeqCst);
    let extracted = Arc::new(extract_frame(&decoded, &frame.geometry, Interp::Bicubic, None));
    *lock(&state.full) =
        Some(FullFrame { frame_id: frame.id.clone(), geometry: frame.geometry.clone(), frame: extracted.clone() });
    Ok(extracted)
}

pub fn render_view(
    state: &AppState,
    roll_id: &str,
    frame_id: &str,
    view: &ViewRequest,
    override_: Option<&AdjustOverride>,
) -> Result<Vec<u8>, String> {
    let in_range = |v: u32| (1..=MAX_VIEW_SIZE).contains(&v);
    if !in_range(view.out_width) || !in_range(view.out_height) {
        return Err("View size out of range".to_string());
    }
    let roll = get_roll(state, roll_id)?;
    let frame = find_frame(&roll, frame_id)?;
    let adjust = effective_adjust(&roll, frame, override_);
    let (proxy, analysis) = cached_frame(state, roll_id, frame)?;
    let source = match view.source {
        ViewSource::Proxy => proxy,
        ViewSource::Full => full_frame(state, roll_id, frame)?,
    };
    // Enlarged (a zoomed-in view of the proxy): resample the exact rect, because `crop` rounds its
    // edges to whole source pixels, which at 8x would misplace the picture by several screen pixels.
    let enlarged = view.out_width as f32 > view.rect[2] * source.width as f32
        || view.out_height as f32 > view.rect[3] * source.height as f32;
    let region =
        if enlarged { crop_resized(&source, view.rect, view.out_width, view.out_height) } else { crop(&source, view.rect) };
    let mode = match view.mode {
        ViewMode::Positive => RenderMode::Positive,
        ViewMode::Negative => RenderMode::Negative,
    };
    let rendered = render(&region, &analysis, &adjust, &state.tuning(), mode, view.clipping);
    Ok(to_jpeg_bytes(&resize_to(&rendered, view.out_width, view.out_height), VIEW_QUALITY))
}

pub fn probe_pixel(
    state: &AppState,
    roll_id: &str,
    frame_id: &str,
    x: f32,
    y: f32,
    override_: Option<&AdjustOverride>,
) -> Result<Probe, String> {
    let roll = get_roll(state, roll_id)?;
    let frame = find_frame(&roll, frame_id)?;
    let adjust = effective_adjust(&roll, frame, override_);
    let (proxy, analysis) = cached_frame(state, roll_id, frame)?;
    let (negative, positive) = probe(&proxy, &analysis, &adjust, &state.tuning(), x, y);
    let (w, h) = output_size(frame.width, frame.height, &frame.geometry);
    Ok(Probe { x: (x * w as f32).round() as u32, y: (y * h as f32).round() as u32, negative, positive })
}

pub fn get_thumbnail(state: &AppState, roll_id: &str, frame_id: &str, kind: ThumbKind) -> Result<Vec<u8>, String> {
    let roll = get_roll(state, roll_id)?;
    let frame = find_frame(&roll, frame_id)?;
    if frame.width == 0 {
        return Err("Frame is not processed yet".to_string());
    }
    let adjust = effective_adjust(&roll, frame, None);
    let tuning = state.tuning();
    let json = serde_json::to_string(&(&frame.geometry, &adjust, &tuning)).map_err(s)?;
    let mut hasher = DefaultHasher::new();
    json.hash(&mut hasher);
    let key = format!("{}:{:?}:{:016x}", frame.id, kind, hasher.finish());
    if let Some(bytes) = lock(&state.thumbs).get(&key) {
        return Ok(bytes.as_ref().clone());
    }
    let image = match kind {
        ThumbKind::Positive => {
            let (proxy, analysis) = cached_frame(state, roll_id, frame)?;
            render(&proxy, &analysis, &adjust, &tuning, RenderMode::Positive, false)
        }
        ThumbKind::Scan => load_proxy(&state.library(), roll_id, frame)?,
    };
    let bytes = Arc::new(to_jpeg_bytes(&resize_long_edge(&image, THUMB_EDGE), THUMB_QUALITY));
    let mut thumbs = lock(&state.thumbs);
    if thumbs.len() >= THUMB_LIMIT {
        thumbs.clear();
    }
    thumbs.insert(key, bytes.clone());
    Ok(bytes.as_ref().clone())
}

pub fn get_frame_size(state: &AppState, roll_id: &str, frame_id: &str, geometry: &Geometry) -> Result<(u32, u32), String> {
    let roll = get_roll(state, roll_id)?;
    let frame = find_frame(&roll, frame_id)?;
    Ok(output_size(frame.width, frame.height, geometry))
}

/// `(w, h)` shrunk so the long edge is `long_edge`, as `resize_long_edge` does; never enlarged.
fn scaled(w: u32, h: u32, long_edge: Option<u32>) -> (u32, u32) {
    let long = w.max(h);
    match long_edge {
        Some(edge) if edge < long => {
            let short = |side: u32| ((side as f64 * edge as f64 / long as f64).round() as u32).max(1);
            if w >= h { (edge, short(h)) } else { (short(w), edge) }
        }
        _ => (w, h),
    }
}

fn estimate_bytes(w: u32, h: u32, preset: &ExportPreset) -> u64 {
    let samples = w as u64 * h as u64 * 3;
    match preset.format {
        ExportFormat::Tiff => samples * preset.bit_depth as u64 / 8,
        ExportFormat::Jpeg => {
            let q = preset.quality as f64 / 100.0;
            (samples as f64 * (0.04 + 0.26 * q.powi(3))).round() as u64
        }
    }
}

/// Free bytes on the volume holding `path`, or its nearest existing ancestor.
#[cfg(unix)]
fn free_bytes(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let existing = path.ancestors().find(|p| p.exists())?;
    let c = std::ffi::CString::new(existing.as_os_str().as_bytes()).ok()?;
    let mut st: libc::statvfs = unsafe { std::mem::zeroed() };
    if unsafe { libc::statvfs(c.as_ptr(), &mut st) } != 0 {
        return None;
    }
    Some(st.f_bavail as u64 * st.f_frsize as u64)
}

/// Free bytes available to this user on the volume holding `path`, or its nearest existing ancestor.
#[cfg(windows)]
fn free_bytes(path: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let existing = path.ancestors().find(|p| p.exists())?;
    let wide: Vec<u16> = existing.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let mut available = 0u64;
    // SAFETY: `wide` is nul-terminated and outlives the call; the unused outputs may be null.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, std::ptr::null_mut(), std::ptr::null_mut()) };
    if ok == 0 { None } else { Some(available) }
}

pub fn estimate_export(
    state: &AppState,
    roll_id: &str,
    frame_ids: &[String],
    preset: &ExportPreset,
) -> Result<ExportEstimate, String> {
    let roll = get_roll(state, roll_id)?;
    let mut frames = Vec::new();
    for id in frame_ids {
        let frame = find_frame(&roll, id)?;
        let (w, h) = output_size(frame.width, frame.height, &frame.geometry);
        let (width, height) = scaled(w, h, preset.long_edge);
        frames.push(FrameEstimate { frame_id: frame.id.clone(), width, height, bytes: estimate_bytes(width, height, preset) });
    }
    let dest = state.library().export_dir(roll_id, &preset.name).map_err(s)?;
    Ok(ExportEstimate {
        files: frames.len(),
        bytes: frames.iter().map(|f| f.bytes).sum(),
        free_bytes: free_bytes(&dest),
        frames,
    })
}
