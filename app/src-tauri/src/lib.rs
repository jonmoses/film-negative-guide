pub mod bookmarks;
mod commands;
pub mod pipeline;
pub mod state;
pub mod store;
pub mod view;

use fng_library::Settings;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Falls back to the default library folder when the saved one is not available; only a
    // default folder that cannot be created either stops the app.
    let app_state = state::launch(Settings::default_path()).expect("could not open the default library folder");
    let builder = tauri::Builder::default().plugin(tauri_plugin_opener::init()).plugin(tauri_plugin_dialog::init());
    #[cfg(target_os = "ios")]
    let builder = builder.plugin(fng_ios::init());
    builder
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            commands::list_rolls,
            commands::get_roll,
            commands::set_roll_info,
            commands::import_files,
            commands::process_pending,
            commands::cancel_job,
            commands::get_scan_preview,
            commands::set_geometry,
            commands::apply_geometry_to_roll,
            commands::redetect_frame,
            commands::auto_rotate_roll,
            commands::set_roll_adjust,
            commands::set_frame_adjust,
            commands::render_preview,
            commands::get_analysis,
            commands::get_settings,
            commands::get_library_problem,
            commands::set_tuning,
            commands::set_library_root,
            commands::save_export_preset,
            commands::delete_export_preset,
            commands::export_frames,
            commands::render_view,
            commands::probe_pixel,
            commands::get_thumbnail,
            commands::get_frame_size,
            commands::estimate_export,
            store::get_unlock,
            store::purchase_unlock,
            store::restore_purchases,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
