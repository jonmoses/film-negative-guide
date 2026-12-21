//! Security-scoped bookmarks for the sandboxed Mac App Store build: a folder the user picked (the
//! library root, an export folder) stays reachable after a relaunch. No-ops on other platforms.

use std::path::{Path, PathBuf};

use fng_library::{Bookmarks, Settings};

/// At most this many bookmarks are kept: the library root and the most recent export folders.
pub const MAX_BOOKMARKS: usize = 20;

/// Makes a security-scoped bookmark for `path` and stores it (base64) under the absolute path in
/// `settings.bookmarks`, as the most recent entry. The caller saves the settings.
pub fn save_bookmark(settings: &mut Settings, path: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let key = absolute_key(path);
        let data = mac::create(Path::new(&key))?;
        remember(&mut settings.bookmarks, &absolute_key(&settings.library_root), key, data);
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (settings, path);
        Ok(())
    }
}

/// Resolves every saved bookmark and starts access to it for the rest of the app's life (access is
/// never stopped). Stale bookmark data is refreshed in place; entries that no longer resolve are
/// dropped. Returns the paths whose access started. The caller saves the settings.
pub fn start_saved_bookmarks(settings: &mut Settings) -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        let mut started = Vec::new();
        let entries: Vec<(String, String)> =
            settings.bookmarks.iter().map(|(p, d)| (p.to_string(), d.to_string())).collect();
        for (path, data) in entries {
            match mac::start(&data) {
                Some(mac::Started { refreshed, accessing }) => {
                    if let Some(fresh) = refreshed {
                        settings.bookmarks.refresh(&path, fresh);
                    }
                    if accessing {
                        started.push(PathBuf::from(path));
                    }
                }
                None => {
                    settings.bookmarks.remove(&path);
                }
            }
        }
        started
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = settings;
        Vec::new()
    }
}

/// The absolute form of `path` as a bookmark key (symbolic links are not resolved).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn absolute_key(path: &Path) -> String {
    std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf()).to_string_lossy().into_owned()
}

/// Stores `data` under `key` as the most recent entry, then drops the oldest entries other than
/// `root` until at most `MAX_BOOKMARKS` remain.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn remember(bookmarks: &mut Bookmarks, root: &str, key: String, data: String) {
    bookmarks.insert(key, data);
    while bookmarks.len() > MAX_BOOKMARKS {
        let oldest = bookmarks.iter().map(|(p, _)| p).find(|p| *p != root).map(str::to_string);
        match oldest {
            Some(p) => {
                bookmarks.remove(&p);
            }
            None => break,
        }
    }
}

/// Whether an existence check (`Path::try_exists`, made after access started) shows the item is
/// really gone. A permission error is not "gone": in the sandbox an item can stay unreadable until
/// its security-scoped access starts.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn is_gone(check: &std::io::Result<bool>) -> bool {
    match check {
        Ok(exists) => !exists,
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use std::path::Path;

    use objc2::rc::Retained;
    use objc2::runtime::Bool;
    use objc2::AnyThread;
    use objc2_foundation::{
        NSData, NSDataBase64DecodingOptions, NSDataBase64EncodingOptions, NSString, NSURLBookmarkCreationOptions,
        NSURLBookmarkResolutionOptions, NSURL,
    };

    pub struct Started {
        /// New base64 data when the saved data was stale.
        pub refreshed: Option<String>,
        /// Whether `startAccessingSecurityScopedResource` succeeded.
        pub accessing: bool,
    }

    fn bookmark_of(url: &NSURL) -> Result<String, String> {
        let data = url
            .bookmarkDataWithOptions_includingResourceValuesForKeys_relativeToURL_error(
                NSURLBookmarkCreationOptions::WithSecurityScope,
                None,
                None,
            )
            .map_err(|e| e.localizedDescription().to_string())?;
        Ok(data.base64EncodedStringWithOptions(NSDataBase64EncodingOptions(0)).to_string())
    }

    /// Base64 security-scoped bookmark data for the folder at `path`.
    pub fn create(path: &Path) -> Result<String, String> {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        bookmark_of(&url)
    }

    /// Resolves base64 bookmark `data` and starts access; `None` when it no longer resolves to an
    /// existing item.
    pub fn start(data: &str) -> Option<Started> {
        let bytes: Retained<NSData> = NSData::initWithBase64EncodedString_options(
            NSData::alloc(),
            &NSString::from_str(data),
            NSDataBase64DecodingOptions(0),
        )?;
        let mut stale = Bool::NO;
        // SAFETY: `stale` is a valid pointer for the duration of the call.
        let url = unsafe {
            NSURL::URLByResolvingBookmarkData_options_relativeToURL_bookmarkDataIsStale_error(
                &bytes,
                NSURLBookmarkResolutionOptions::WithSecurityScope,
                None,
                &mut stale,
            )
        }
        .ok()?;
        let path = url.path()?.to_string();
        // Access starts before the existence check: in the sandbox the item cannot be stat'ed
        // until then.
        // SAFETY: plain Objective-C message on a valid file URL; access is kept for the app's life.
        let accessing = unsafe { url.startAccessingSecurityScopedResource() };
        if super::is_gone(&Path::new(&path).try_exists()) {
            if accessing {
                // SAFETY: balances the start above on the same URL.
                unsafe { url.stopAccessingSecurityScopedResource() };
            }
            return None;
        }
        let refreshed = if stale.as_bool() { bookmark_of(&url).ok() } else { None };
        Some(Started { refreshed, accessing })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bookmarks_only_a_missing_item_counts_as_gone() {
        use std::io::{Error, ErrorKind};
        assert!(!is_gone(&Ok(true)));
        assert!(is_gone(&Ok(false)));
        assert!(is_gone(&Err(Error::from(ErrorKind::NotFound))));
        assert!(!is_gone(&Err(Error::from(ErrorKind::PermissionDenied))));
    }

    #[test]
    fn bookmarks_keep_the_library_root_and_the_19_most_recent() {
        let mut b = Bookmarks::default();
        remember(&mut b, "root", "root".into(), "r".into());
        for i in 0..20 {
            remember(&mut b, "root", format!("export{i}"), format!("{i}"));
        }
        assert_eq!(b.len(), MAX_BOOKMARKS);
        assert_eq!(b.get("root"), Some("r"));
        assert_eq!(b.get("export0"), None);
        assert_eq!(b.get("export19"), Some("19"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn bookmarks_saved_folder_starts_after_reload() {
        let t = tempfile::tempdir().unwrap();
        let folder = t.path().join("picked");
        std::fs::create_dir(&folder).unwrap();
        let config = t.path().join("config.json");
        let mut settings = Settings { library_root: t.path().join("lib"), ..Settings::default() };
        save_bookmark(&mut settings, &folder).unwrap();
        settings.save_to(&config).unwrap();
        let mut reloaded = Settings::load_from(&config);
        assert_eq!(start_saved_bookmarks(&mut reloaded), vec![folder.clone()]);
        assert_eq!(reloaded.bookmarks.len(), 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn bookmarks_of_a_deleted_folder_are_dropped() {
        let t = tempfile::tempdir().unwrap();
        let kept = t.path().join("kept");
        let gone = t.path().join("gone");
        std::fs::create_dir(&kept).unwrap();
        std::fs::create_dir(&gone).unwrap();
        let mut settings = Settings { library_root: t.path().join("lib"), ..Settings::default() };
        save_bookmark(&mut settings, &kept).unwrap();
        save_bookmark(&mut settings, &gone).unwrap();
        std::fs::remove_dir(&gone).unwrap();
        assert_eq!(start_saved_bookmarks(&mut settings), vec![kept.clone()]);
        assert_eq!(settings.bookmarks.len(), 1);
        assert!(settings.bookmarks.get(&kept.to_string_lossy()).is_some());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn bookmarks_21_saves_keep_20_and_the_library_root() {
        let t = tempfile::tempdir().unwrap();
        let root = t.path().join("lib");
        std::fs::create_dir(&root).unwrap();
        let mut settings = Settings { library_root: root.clone(), ..Settings::default() };
        save_bookmark(&mut settings, &root).unwrap();
        let mut folders = Vec::new();
        for i in 0..20 {
            let f = t.path().join(format!("export{i}"));
            std::fs::create_dir(&f).unwrap();
            save_bookmark(&mut settings, &f).unwrap();
            folders.push(f);
        }
        assert_eq!(settings.bookmarks.len(), MAX_BOOKMARKS);
        assert!(settings.bookmarks.get(&root.to_string_lossy()).is_some());
        assert!(settings.bookmarks.get(&folders[0].to_string_lossy()).is_none());
        assert!(settings.bookmarks.get(&folders[19].to_string_lossy()).is_some());
    }

    /// The App Store build script stops before building when the team is not set.
    #[cfg(unix)]
    #[test]
    fn bookmarks_build_script_requires_the_team_id() {
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/appstore/build-mac.sh");
        let out = std::process::Command::new("bash").arg(&script).env_remove("APPLE_TEAM_ID").output().unwrap();
        assert_eq!(out.status.code(), Some(1));
        assert!(String::from_utf8_lossy(&out.stderr)
            .contains("Set APPLE_TEAM_ID (your Apple Developer team) before building for the App Store."));
    }
}
