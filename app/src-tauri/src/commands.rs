//! Thin Tauri command wrappers over `state` and `pipeline`.

use std::path::PathBuf;

use fng_engine::{Adjust, ExportPreset, Geometry, Tuning};
use fng_library::{ImportResult, ImportTarget, Roll, RollInfo, RollSummary, Settings};
use tauri::ipc::Response;
use tauri::{AppHandle, Emitter, Manager};

use crate::pipeline::{self, AdjustOverride, AnalysisView, ExportOutcome};
use crate::state::{self, AppState};
use crate::store::capped_preset;
use crate::view::{self, ExportEstimate, Probe, ThumbKind, ViewRequest};

/// Runs `f` on the blocking thread pool with the managed `AppState`.
async fn blocking<T, F>(app: AppHandle, f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(&AppState, &AppHandle) -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        let st = app.state::<AppState>();
        f(&st, &app)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn list_rolls(app: AppHandle) -> Result<Vec<RollSummary>, String> {
    blocking(app, |st, _| pipeline::list_rolls(st)).await
}

#[tauri::command]
pub async fn get_roll(app: AppHandle, roll_id: String) -> Result<Roll, String> {
    blocking(app, move |st, _| pipeline::get_roll(st, &roll_id)).await
}

#[tauri::command]
pub async fn set_roll_info(app: AppHandle, roll_id: String, info: RollInfo) -> Result<Roll, String> {
    blocking(app, move |st, _| pipeline::set_roll_info(st, &roll_id, &info)).await
}

#[tauri::command]
pub async fn import_files(app: AppHandle, paths: Vec<PathBuf>, target: ImportTarget) -> Result<ImportResult, String> {
    blocking(app, move |st, app| {
        pipeline::import_pipeline(st, &paths, &target, |p| {
            let _ = app.emit("import-progress", p);
        })
    })
    .await
}

#[tauri::command]
pub async fn process_pending(app: AppHandle, roll_id: String) -> Result<ImportResult, String> {
    blocking(app, move |st, app| {
        pipeline::process_pending(st, &roll_id, |p| {
            let _ = app.emit("import-progress", p);
        })
    })
    .await
}

#[tauri::command]
pub async fn cancel_job(app: AppHandle, job: String) -> Result<(), String> {
    blocking(app, move |st, _| state::cancel_job(st, &job)).await
}

#[tauri::command]
pub async fn get_scan_preview(app: AppHandle, roll_id: String, frame_id: String) -> Result<Response, String> {
    blocking(app, move |st, _| pipeline::scan_preview(st, &roll_id, &frame_id).map(Response::new)).await
}

#[tauri::command]
pub async fn set_geometry(app: AppHandle, roll_id: String, frame_id: String, geometry: Geometry) -> Result<(), String> {
    blocking(app, move |st, _| pipeline::set_geometry(st, &roll_id, &frame_id, geometry)).await
}

#[tauri::command]
pub async fn apply_geometry_to_roll(app: AppHandle, roll_id: String, from_frame_id: String) -> Result<Roll, String> {
    blocking(app, move |st, _| pipeline::apply_geometry_to_roll(st, &roll_id, &from_frame_id)).await
}

#[tauri::command]
pub async fn redetect_frame(app: AppHandle, roll_id: String, frame_id: String) -> Result<Geometry, String> {
    blocking(app, move |st, _| pipeline::redetect_frame(st, &roll_id, &frame_id)).await
}

#[tauri::command]
pub async fn auto_rotate_roll(app: AppHandle, roll_id: String) -> Result<Roll, String> {
    blocking(app, move |st, _| pipeline::auto_rotate_roll(st, &roll_id)).await
}

#[tauri::command]
pub async fn set_roll_adjust(app: AppHandle, roll_id: String, adjust: Adjust) -> Result<(), String> {
    blocking(app, move |st, _| pipeline::set_roll_adjust(st, &roll_id, adjust)).await
}

#[tauri::command]
pub async fn set_frame_adjust(app: AppHandle, roll_id: String, frame_id: String, adjust: Adjust) -> Result<(), String> {
    blocking(app, move |st, _| pipeline::set_frame_adjust(st, &roll_id, &frame_id, adjust)).await
}

#[tauri::command]
pub async fn render_preview(
    app: AppHandle,
    roll_id: String,
    frame_id: String,
    max_edge: u32,
    r#override: Option<AdjustOverride>,
) -> Result<Response, String> {
    blocking(app, move |st, _| {
        pipeline::render_frame(st, &roll_id, &frame_id, max_edge, r#override.as_ref()).map(Response::new)
    })
    .await
}

#[tauri::command]
pub async fn get_analysis(
    app: AppHandle,
    roll_id: String,
    frame_id: String,
    r#override: Option<AdjustOverride>,
) -> Result<AnalysisView, String> {
    blocking(app, move |st, _| pipeline::analysis_view(st, &roll_id, &frame_id, r#override.as_ref())).await
}

#[tauri::command]
pub async fn get_settings(app: AppHandle) -> Result<Settings, String> {
    blocking(app, |st, _| Ok(state::get_settings(st))).await
}

#[tauri::command]
pub async fn get_library_problem(app: AppHandle) -> Result<Option<String>, String> {
    blocking(app, |st, _| Ok(state::library_problem(st))).await
}

#[tauri::command]
pub async fn set_tuning(app: AppHandle, tuning: Tuning) -> Result<(), String> {
    blocking(app, move |st, _| state::set_tuning(st, tuning)).await
}

#[tauri::command]
pub async fn set_library_root(app: AppHandle, path: PathBuf) -> Result<Settings, String> {
    blocking(app, move |st, _| state::set_library_root(st, path)).await
}

#[tauri::command]
pub async fn save_export_preset(app: AppHandle, preset: ExportPreset) -> Result<Settings, String> {
    blocking(app, move |st, _| state::save_export_preset(st, preset)).await
}

#[tauri::command]
pub async fn delete_export_preset(app: AppHandle, name: String) -> Result<Settings, String> {
    blocking(app, move |st, _| state::delete_export_preset(st, &name)).await
}

#[tauri::command]
pub async fn export_frames(
    app: AppHandle,
    roll_id: String,
    frame_ids: Vec<String>,
    preset: ExportPreset,
    dest_dir: Option<PathBuf>,
    roll_folder: bool,
) -> Result<ExportOutcome, String> {
    blocking(app, move |st, app| {
        if let Some(dir) = &dest_dir {
            state::remember_export_folder(st, dir);
        }
        let preset = capped_preset(&preset, fng_store::unlocked());
        pipeline::export_pipeline(st, &roll_id, &frame_ids, &preset, dest_dir, roll_folder, |p| {
            let _ = app.emit("export-progress", p);
        })
    })
    .await
}

#[tauri::command]
pub async fn render_view(
    app: AppHandle,
    roll_id: String,
    frame_id: String,
    view: ViewRequest,
    r#override: Option<AdjustOverride>,
) -> Result<Response, String> {
    blocking(app, move |st, _| {
        view::render_view(st, &roll_id, &frame_id, &view, r#override.as_ref()).map(Response::new)
    })
    .await
}

#[tauri::command]
pub async fn probe_pixel(
    app: AppHandle,
    roll_id: String,
    frame_id: String,
    x: f32,
    y: f32,
    r#override: Option<AdjustOverride>,
) -> Result<Probe, String> {
    blocking(app, move |st, _| view::probe_pixel(st, &roll_id, &frame_id, x, y, r#override.as_ref())).await
}

#[tauri::command]
pub async fn get_thumbnail(app: AppHandle, roll_id: String, frame_id: String, kind: ThumbKind) -> Result<Response, String> {
    blocking(app, move |st, _| view::get_thumbnail(st, &roll_id, &frame_id, kind).map(Response::new)).await
}

#[tauri::command]
pub async fn get_frame_size(app: AppHandle, roll_id: String, frame_id: String, geometry: Geometry) -> Result<(u32, u32), String> {
    blocking(app, move |st, _| view::get_frame_size(st, &roll_id, &frame_id, &geometry)).await
}

#[tauri::command]
pub async fn estimate_export(
    app: AppHandle,
    roll_id: String,
    frame_ids: Vec<String>,
    preset: ExportPreset,
) -> Result<ExportEstimate, String> {
    blocking(app, move |st, _| {
        view::estimate_export(st, &roll_id, &frame_ids, &capped_preset(&preset, fng_store::unlocked()))
    })
    .await
}
