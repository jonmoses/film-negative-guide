//! Application settings stored in `config.json`.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use fng_engine::{ExportPreset, Tuning};
use serde::{Deserialize, Serialize};

use crate::model::LibraryError;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Settings {
    pub library_root: PathBuf,
    pub tuning: Tuning,
    /// User presets only; built-in presets come from the engine.
    pub export_presets: Vec<ExportPreset>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            library_root: Settings::default_library_root(),
            tuning: Tuning::default(),
            export_presets: Vec::new(),
        }
    }
}

impl Settings {
    /// Defaults when the file is missing or not readable as `Settings` JSON.
    pub fn load_from(path: &Path) -> Settings {
        fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save_to(&self, path: &Path) -> Result<(), LibraryError> {
        let text = serde_json::to_string_pretty(self)?;
        write_atomic(path, text.as_bytes())
    }

    pub fn default_path() -> PathBuf {
        dirs::config_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join("com.filmnegativeguide.fng")
            .join("config.json")
    }

    /// `<Documents>/Invertr Library` on iOS; elsewhere `Invertr` (or the former folder) in Pictures.
    #[cfg(target_os = "ios")]
    pub fn default_library_root() -> PathBuf {
        documents_dir().join("Invertr Library")
    }

    #[cfg(not(target_os = "ios"))]
    pub fn default_library_root() -> PathBuf {
        let pictures = dirs::picture_dir()
            .or_else(|| dirs::home_dir().map(|h| h.join("Pictures")))
            .unwrap_or_else(|| PathBuf::from("Pictures"));
        default_library_root_in(&pictures)
    }

    /// `Some(<Documents>/Exports)` on iOS, where exports go unless a folder is chosen; `None` elsewhere.
    pub fn default_export_root() -> Option<PathBuf> {
        #[cfg(target_os = "ios")]
        {
            Some(documents_dir().join("Exports"))
        }
        #[cfg(not(target_os = "ios"))]
        {
            None
        }
    }
}

#[cfg(target_os = "ios")]
fn documents_dir() -> PathBuf {
    dirs::document_dir()
        .or_else(|| dirs::home_dir().map(|h| h.join("Documents")))
        .unwrap_or_else(|| PathBuf::from("Documents"))
}

/// The default library folder inside `pictures`: `Invertr`, unless only the folder of the app's
/// former name, `Film Negative Guide`, exists there, so an existing library keeps opening.
pub fn default_library_root_in(pictures: &Path) -> PathBuf {
    let current = pictures.join("Invertr");
    let former = pictures.join("Film Negative Guide");
    if !current.exists() && former.is_dir() {
        former
    } else {
        current
    }
}

/// Writes to a temporary file in the same folder, then renames it into place. The temporary name is
/// unique to this process and call, so overlapping writes never share (and half-write) one file.
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), LibraryError> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let mut tmp_name = path.file_name().unwrap_or_default().to_os_string();
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let n = COUNTER.fetch_add(1, Ordering::Relaxed);
    tmp_name.push(format!(".{}.{n}.tmp", std::process::id()));
    let tmp = path.with_file_name(tmp_name);
    fs::write(&tmp, bytes)?;
    if let Err(e) = rename_replacing(&tmp, path) {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

/// `fs::rename`, which replaces an existing target on every platform (on Windows through
/// `MoveFileExW` with `MOVEFILE_REPLACE_EXISTING`). On Windows a target another program holds
/// open without delete sharing (a virus scanner, the search indexer) refuses for a moment with
/// "access denied", so that error is retried for up to about a second.
fn rename_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut wait = std::time::Duration::from_millis(10);
    for _ in 0..7 {
        match fs::rename(from, to) {
            Err(e) if cfg!(windows) && e.kind() == std::io::ErrorKind::PermissionDenied => {
                std::thread::sleep(wait);
                wait *= 2;
            }
            other => return other,
        }
    }
    fs::rename(from, to)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn library_root_is_invertr_when_neither_folder_exists() {
        let t = tempfile::tempdir().unwrap();
        assert_eq!(default_library_root_in(t.path()), t.path().join("Invertr"));
    }

    #[test]
    fn library_root_keeps_the_old_folder_when_only_it_exists() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir(t.path().join("Film Negative Guide")).unwrap();
        assert_eq!(default_library_root_in(t.path()), t.path().join("Film Negative Guide"));
    }

    #[test]
    fn library_root_is_invertr_when_both_folders_exist() {
        let t = tempfile::tempdir().unwrap();
        fs::create_dir(t.path().join("Film Negative Guide")).unwrap();
        fs::create_dir(t.path().join("Invertr")).unwrap();
        assert_eq!(default_library_root_in(t.path()), t.path().join("Invertr"));
    }
}
