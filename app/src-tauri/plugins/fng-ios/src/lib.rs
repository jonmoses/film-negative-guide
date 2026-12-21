//! The `fng-ios` Tauri plugin. On iOS it registers the Swift plugin in `ios/`, whose commands
//! `pick_files`, `pick_photos` and `save_to_photos` the front end reaches as
//! `plugin:fng-ios|<name>`; Tauri forwards them to Swift because no Rust handler claims them. On
//! every other target the plugin registers nothing, so the commands are absent.

use tauri::{
    Runtime,
    plugin::{Builder, TauriPlugin},
};

#[cfg(target_os = "ios")]
tauri::ios_plugin_binding!(init_plugin_fng_ios);

/// The plugin, for `tauri::Builder::plugin`.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("fng-ios")
        .setup(|_app, _api| {
            #[cfg(target_os = "ios")]
            _api.register_ios_plugin(init_plugin_fng_ios)?;
            Ok(())
        })
        .build()
}
