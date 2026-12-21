//! The Invertr unlock: commands over `fng-store`, and the free version's export cap. The free
//! version changes only export size; nothing else is limited.

use fng_engine::ExportPreset;
use serde::Serialize;

/// The long edge, in pixels, the free version exports at most.
pub const FREE_LONG_EDGE: u32 = 1600;

/// Whether the unlock is owned, and its localized price (`None` when the App Store cannot say).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UnlockState {
    pub unlocked: bool,
    pub price: Option<String>,
}

/// `preset` as exported: when locked its long edge is at most `FREE_LONG_EDGE` (a full-size preset
/// becomes `FREE_LONG_EDGE`); when unlocked it is unchanged.
pub fn capped_preset(preset: &ExportPreset, unlocked: bool) -> ExportPreset {
    let mut out = preset.clone();
    if !unlocked {
        out.long_edge = Some(preset.long_edge.unwrap_or(FREE_LONG_EDGE).min(FREE_LONG_EDGE));
    }
    out
}

fn current() -> UnlockState {
    UnlockState { unlocked: fng_store::unlocked(), price: fng_store::price_label() }
}

/// Runs a StoreKit call on the blocking pool; they wait for the App Store.
async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn get_unlock() -> Result<UnlockState, String> {
    blocking(|| Ok(current())).await
}

/// Buys the unlock. A canceled or pending purchase returns the current state, not an error.
#[tauri::command]
pub async fn purchase_unlock() -> Result<UnlockState, String> {
    blocking(|| {
        fng_store::purchase()?;
        Ok(current())
    })
    .await
}

#[tauri::command]
pub async fn restore_purchases() -> Result<UnlockState, String> {
    blocking(|| {
        fng_store::restore()?;
        Ok(current())
    })
    .await
}
