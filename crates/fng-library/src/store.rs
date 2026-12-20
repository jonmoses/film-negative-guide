//! The library on disk: rolls, loose frames, import and paths.

use std::fs;
use std::path::{Path, PathBuf};

use fng_engine::{Adjust, FrameStatus, Geometry};

use crate::model::*;
use crate::settings::write_atomic;

/// Union of the engine's RAW and raster extension lists.
pub const SUPPORTED_EXTENSIONS: &[&str] = &[
    "raf", "cr2", "cr3", "nef", "nrw", "arw", "srf", "sr2", "dng", "orf", "rw2", "pef", "raw",
    "rwl", "3fr", "fff", "iiq", "erf", "mrw", "x3f", "srw", "tif", "tiff", "jpg", "jpeg", "png",
];

const LOOSE_ID: &str = "loose";
const LOOSE_NAME: &str = "Loose Frames";
const UNTITLED: &str = "Untitled Roll";
const ROLL_FILE: &str = "roll.json";

pub struct Library {
    pub root: PathBuf,
}

fn is_supported_ext(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SUPPORTED_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

/// A folder name valid on every platform (`fng_engine::names::portable_name`), or `Untitled Roll`
/// when that leaves nothing.
pub fn sanitize(name: &str) -> String {
    let portable = fng_engine::names::portable_name(name);
    if portable.is_empty() { UNTITLED.to_string() } else { portable }
}

fn read_roll(path: &Path) -> Result<Roll, LibraryError> {
    let text = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&text)?)
}

fn write_roll(dir: &Path, roll: &Roll) -> Result<(), LibraryError> {
    let mut value = serde_json::to_value(roll)?;
    if let serde_json::Value::Object(map) = &mut value {
        map.insert("schema".to_string(), serde_json::Value::from(1));
    }
    let text = serde_json::to_string_pretty(&value)?;
    write_atomic(&dir.join(ROLL_FILE), text.as_bytes())
}

fn empty_loose() -> Roll {
    Roll {
        id: LOOSE_ID.to_string(),
        kind: RollKind::Loose,
        name: LOOSE_NAME.to_string(),
        film_stock: String::new(),
        iso: None,
        shot_on: None,
        dev_notes: String::new(),
        created_at: chrono::Utc::now().to_rfc3339(),
        adjust: Adjust::default(),
        frames: Vec::new(),
    }
}

fn summary(roll: &Roll, dir: &Path) -> RollSummary {
    let pending = roll.frames.iter().filter(|f| f.width == 0).count();
    let needs_review = roll
        .frames
        .iter()
        .filter(|f| f.width != 0 && f.geometry.status == FrameStatus::NeedsReview)
        .count();
    let adjusted = roll.frames.iter().filter(|f| f.adjust != Adjust::default()).count();
    let exported = roll.frames.iter().filter(|f| f.exported_at.is_some()).count();
    let cover_frame_ids =
        roll.frames.iter().filter(|f| f.width != 0).take(3).map(|f| f.id.clone()).collect();
    let scanned_at = roll
        .frames
        .iter()
        .filter_map(|f| f.meta.as_ref().and_then(|m| m.taken_at.clone()))
        .min()
        .unwrap_or_else(|| roll.created_at.clone());
    let files_dir = dir.join("Originals");
    let disk_bytes = roll
        .frames
        .iter()
        .filter_map(|f| fs::metadata(files_dir.join(&f.file_name)).ok())
        .map(|m| m.len())
        .sum();
    RollSummary {
        id: roll.id.clone(),
        kind: roll.kind,
        name: roll.name.clone(),
        film_stock: roll.film_stock.clone(),
        frame_count: roll.frames.len(),
        created_at: roll.created_at.clone(),
        needs_review,
        pending,
        adjusted,
        exported,
        disk_bytes,
        cover_frame_ids,
        scanned_at,
        iso: roll.iso,
        shot_on: roll.shot_on.clone(),
        dev_notes: roll.dev_notes.clone(),
    }
}

impl Library {
    pub fn open(root: &Path) -> Result<Library, LibraryError> {
        for sub in ["Rolls", "Frames", ".cache"] {
            fs::create_dir_all(root.join(sub))?;
        }
        Ok(Library { root: root.to_path_buf() })
    }

    fn rolls_dir(&self) -> PathBuf {
        self.root.join("Rolls")
    }

    fn loose_dir(&self) -> PathBuf {
        self.root.join("Frames")
    }

    /// `<root>/.staging`: where picked files wait (on iPad) until their import finishes.
    pub fn staging_dir(&self) -> PathBuf {
        self.root.join(".staging")
    }

    /// Removes `<root>/.staging` and everything in it, and nothing else. No folder is not an error.
    pub fn clear_staging(&self) -> std::io::Result<()> {
        match fs::remove_dir_all(self.staging_dir()) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            other => other,
        }
    }

    /// Every roll folder with a readable `roll.json`, with its roll.
    fn scan_rolls(&self) -> Result<Vec<(PathBuf, Roll)>, LibraryError> {
        let mut out = Vec::new();
        for entry in fs::read_dir(self.rolls_dir())? {
            let entry = entry?;
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            let dir = entry.path();
            if !dir.is_dir() {
                continue;
            }
            if let Ok(roll) = read_roll(&dir.join(ROLL_FILE)) {
                out.push((dir, roll));
            }
        }
        Ok(out)
    }

    pub fn list_rolls(&self) -> Result<Vec<RollSummary>, LibraryError> {
        let mut out = Vec::new();
        let loose = self.load_roll(LOOSE_ID)?;
        if !loose.frames.is_empty() {
            out.push(summary(&loose, &self.loose_dir()));
        }
        let mut rolls = self.scan_rolls()?;
        rolls.sort_by(|a, b| b.1.created_at.cmp(&a.1.created_at));
        out.extend(rolls.iter().map(|(d, r)| summary(r, d)));
        Ok(out)
    }

    pub fn load_roll(&self, roll_id: &str) -> Result<Roll, LibraryError> {
        if roll_id == LOOSE_ID {
            let path = self.loose_dir().join(ROLL_FILE);
            if !path.exists() {
                return Ok(empty_loose());
            }
            return read_roll(&path);
        }
        self.scan_rolls()?
            .into_iter()
            .find(|(_, r)| r.id == roll_id)
            .map(|(_, r)| r)
            .ok_or_else(|| LibraryError::NotFound(roll_id.to_string()))
    }

    pub fn save_roll(&self, roll: &Roll) -> Result<(), LibraryError> {
        let dir = self.roll_dir(&roll.id)?;
        write_roll(&dir, roll)
    }

    /// Replaces the roll's labels. The folder keeps its name.
    pub fn set_roll_info(&self, roll_id: &str, info: &RollInfo) -> Result<Roll, LibraryError> {
        if roll_id == LOOSE_ID {
            return Err(LibraryError::Invalid("Loose Frames have no roll details".to_string()));
        }
        let info = info.validated()?;
        let mut roll = self.load_roll(roll_id)?;
        roll.name = info.name;
        roll.film_stock = info.film_stock;
        roll.iso = info.iso;
        roll.shot_on = info.shot_on;
        roll.dev_notes = info.dev_notes;
        self.save_roll(&roll)?;
        Ok(roll)
    }

    pub fn import(&self, paths: &[PathBuf], target: &ImportTarget) -> Result<ImportResult, LibraryError> {
        self.import_with(paths, target, &mut |_, _, _| {})
    }

    /// `import`, calling `on_copied(done, total, file_name)` after each file is copied.
    pub fn import_with(
        &self,
        paths: &[PathBuf],
        target: &ImportTarget,
        on_copied: &mut dyn FnMut(usize, usize, &str),
    ) -> Result<ImportResult, LibraryError> {
        let mut files = Vec::new();
        for path in paths {
            if path.is_dir() {
                let mut inside: Vec<PathBuf> =
                    fs::read_dir(path)?.map(|e| e.map(|e| e.path())).collect::<Result<_, _>>()?;
                inside.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
                files.extend(inside);
            } else {
                files.push(path.clone());
            }
        }

        let mut accepted = Vec::new();
        let mut skipped = Vec::new();
        for file in files {
            let regular = fs::metadata(&file).map(|m| m.is_file()).unwrap_or(false);
            if regular && is_supported_ext(&file) {
                accepted.push(file);
            } else {
                skipped.push(file.to_string_lossy().to_string());
            }
        }

        let (dir, mut roll) = match target {
            ImportTarget::Loose => (self.loose_dir(), self.load_roll(LOOSE_ID)?),
            ImportTarget::Roll { name, film_stock, iso, shot_on, dev_notes } => {
                let (iso, shot_on, dev_notes) = validate_labels(*iso, shot_on.as_deref(), dev_notes)?;
                if accepted.is_empty() {
                    return Err(LibraryError::Invalid("No supported files to import".to_string()));
                }
                let base = sanitize(name);
                let mut dir = self.rolls_dir().join(&base);
                let mut n = 2;
                while dir.exists() {
                    dir = self.rolls_dir().join(format!("{base} {n}"));
                    n += 1;
                }
                fs::create_dir_all(&dir)?;
                let display = if name.trim().is_empty() { UNTITLED.to_string() } else { name.clone() };
                let roll = Roll {
                    id: uuid::Uuid::new_v4().to_string(),
                    kind: RollKind::Roll,
                    name: display,
                    film_stock: film_stock.trim().to_string(),
                    iso,
                    shot_on,
                    dev_notes,
                    created_at: chrono::Utc::now().to_rfc3339(),
                    adjust: Adjust::default(),
                    frames: Vec::new(),
                };
                (dir, roll)
            }
        };

        let originals = dir.join("Originals");
        fs::create_dir_all(&originals)?;
        let mut new_frame_ids = Vec::new();
        let total = accepted.len();
        for (i, file) in accepted.into_iter().enumerate() {
            let file_name = unique_name(&originals, &file);
            fs::copy(&file, originals.join(&file_name))?;
            on_copied(i + 1, total, &file_name);
            let id = uuid::Uuid::new_v4().to_string();
            roll.frames.push(Frame {
                id: id.clone(),
                file_name,
                width: 0,
                height: 0,
                geometry: Geometry::full(),
                adjust: Adjust::default(),
                meta: None,
                exported_at: None,
            });
            new_frame_ids.push(id);
        }
        write_roll(&dir, &roll)?;
        Ok(ImportResult { roll, new_frame_ids, skipped, canceled: false })
    }

    pub fn roll_dir(&self, roll_id: &str) -> Result<PathBuf, LibraryError> {
        if roll_id == LOOSE_ID {
            return Ok(self.loose_dir());
        }
        self.scan_rolls()?
            .into_iter()
            .find(|(_, r)| r.id == roll_id)
            .map(|(d, _)| d)
            .ok_or_else(|| LibraryError::NotFound(roll_id.to_string()))
    }

    pub fn original_path(&self, roll_id: &str, frame: &Frame) -> Result<PathBuf, LibraryError> {
        Ok(self.roll_dir(roll_id)?.join("Originals").join(&frame.file_name))
    }

    pub fn proxy_path(&self, roll_id: &str, frame_id: &str) -> PathBuf {
        self.root.join(".cache").join(roll_id).join(format!("{frame_id}.tif"))
    }

    pub fn export_dir(&self, roll_id: &str, preset_name: &str) -> Result<PathBuf, LibraryError> {
        Ok(self.roll_dir(roll_id)?.join("Exports").join(sanitize(preset_name)))
    }
}

/// The source's file name, or `<stem>-2.<ext>`, `<stem>-3.<ext>`, ... when taken in `dir`.
fn unique_name(dir: &Path, src: &Path) -> String {
    let name = src.file_name().unwrap_or_default().to_string_lossy().to_string();
    if !dir.join(&name).exists() {
        return name;
    }
    let stem = src.file_stem().unwrap_or_default().to_string_lossy().to_string();
    let ext = src.extension().unwrap_or_default().to_string_lossy().to_string();
    let mut n = 2;
    loop {
        let candidate = format!("{stem}-{n}.{ext}");
        if !dir.join(&candidate).exists() {
            return candidate;
        }
        n += 1;
    }
}
