//! Library data types.

use fng_engine::{Adjust, Geometry, ScanMeta};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum RollKind {
    Roll,
    Loose,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Frame {
    pub id: String,
    pub file_name: String,
    pub width: u32,
    pub height: u32,
    pub geometry: Geometry,
    pub adjust: Adjust,
    #[serde(default)]
    pub meta: Option<ScanMeta>,
    /// RFC 3339 UTC time of the last export.
    #[serde(default)]
    pub exported_at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Roll {
    pub id: String,
    pub kind: RollKind,
    pub name: String,
    pub film_stock: String,
    /// Box speed the roll was shot at.
    #[serde(default)]
    pub iso: Option<u32>,
    /// Date shot, `YYYY-MM-DD`.
    #[serde(default)]
    pub shot_on: Option<String>,
    #[serde(default)]
    pub dev_notes: String,
    pub created_at: String,
    pub adjust: Adjust,
    pub frames: Vec<Frame>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct RollSummary {
    pub id: String,
    pub kind: RollKind,
    pub name: String,
    pub film_stock: String,
    pub frame_count: usize,
    pub created_at: String,
    #[serde(default)]
    pub needs_review: usize,
    #[serde(default)]
    pub pending: usize,
    #[serde(default)]
    pub adjusted: usize,
    #[serde(default)]
    pub exported: usize,
    #[serde(default)]
    pub disk_bytes: u64,
    #[serde(default)]
    pub cover_frame_ids: Vec<String>,
    #[serde(default)]
    pub scanned_at: String,
    #[serde(default)]
    pub iso: Option<u32>,
    #[serde(default)]
    pub shot_on: Option<String>,
    #[serde(default)]
    pub dev_notes: String,
}

/// A roll's labels: what the Roll details dialog edits.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct RollInfo {
    pub name: String,
    #[serde(default)]
    pub film_stock: String,
    #[serde(default)]
    pub iso: Option<u32>,
    #[serde(default)]
    pub shot_on: Option<String>,
    #[serde(default)]
    pub dev_notes: String,
}

pub const MAX_ISO: u32 = 102_400;
pub const MAX_DEV_NOTES: usize = 4000;

impl RollInfo {
    /// The labels trimmed and checked: title not empty, ISO 1..=102400, a real date,
    /// notes at most 4000 characters. An empty date counts as none.
    pub fn validated(&self) -> Result<RollInfo, LibraryError> {
        let name = self.name.trim().to_string();
        if name.is_empty() {
            return Err(LibraryError::Invalid("Roll title is required".to_string()));
        }
        let (iso, shot_on, dev_notes) = validate_labels(self.iso, self.shot_on.as_deref(), &self.dev_notes)?;
        Ok(RollInfo { name, film_stock: self.film_stock.trim().to_string(), iso, shot_on, dev_notes })
    }
}

/// Checks ISO, date shot and notes; returns them normalized.
pub fn validate_labels(
    iso: Option<u32>,
    shot_on: Option<&str>,
    dev_notes: &str,
) -> Result<(Option<u32>, Option<String>, String), LibraryError> {
    if let Some(v) = iso {
        if !(1..=MAX_ISO).contains(&v) {
            return Err(LibraryError::Invalid(format!("ISO must be between 1 and {MAX_ISO}")));
        }
    }
    let shot_on = match shot_on.map(str::trim) {
        None | Some("") => None,
        Some(d) => {
            if chrono::NaiveDate::parse_from_str(d, "%Y-%m-%d").is_err() {
                return Err(LibraryError::Invalid("Date shot must be a date (YYYY-MM-DD)".to_string()));
            }
            Some(d.to_string())
        }
    };
    if dev_notes.chars().count() > MAX_DEV_NOTES {
        return Err(LibraryError::Invalid(format!(
            "Development notes can be at most {MAX_DEV_NOTES} characters"
        )));
    }
    Ok((iso, shot_on, dev_notes.to_string()))
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ImportTarget {
    Roll {
        name: String,
        film_stock: String,
        #[serde(default)]
        iso: Option<u32>,
        #[serde(default)]
        shot_on: Option<String>,
        #[serde(default)]
        dev_notes: String,
    },
    Loose,
}

impl ImportTarget {
    /// A roll target with a title and film stock and no other labels.
    pub fn roll(name: &str, film_stock: &str) -> ImportTarget {
        ImportTarget::Roll {
            name: name.to_string(),
            film_stock: film_stock.to_string(),
            iso: None,
            shot_on: None,
            dev_notes: String::new(),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ImportResult {
    pub roll: Roll,
    pub new_frame_ids: Vec<String>,
    pub skipped: Vec<String>,
    #[serde(default)]
    pub canceled: bool,
}

#[derive(thiserror::Error, Debug)]
pub enum LibraryError {
    #[error("not found: {0}")]
    NotFound(String),
    #[error("{0}")]
    Invalid(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A `roll.json` as written by the build on `main` before this change.
    const MAIN_ROLL_JSON: &str = r#"{
  "id": "0b6f6b8e-6a37-4b8e-9d0e-8f4f6f0c1a11",
  "kind": "roll",
  "name": "Slab",
  "film_stock": "Kodak Gold 200",
  "created_at": "2026-12-04T18:22:05.123456+00:00",
  "adjust": { "vividness": 0.0, "brightness": 0.0, "temperature": 0.0, "tint": 0.0 },
  "frames": [
    {
      "id": "6c1d1c0e-1d7a-4c55-8a9e-2c4b5d6e7f80",
      "file_name": "_DSF0001.RAF",
      "width": 7728,
      "height": 5152,
      "geometry": {
        "corners": [[0.1, 0.1], [0.9, 0.1], [0.9, 0.9], [0.1, 0.9]],
        "inset": 0.01, "rotation": 0, "flip_h": false, "status": "auto", "confidence": 0.92
      },
      "adjust": { "vividness": 1.5, "brightness": 10.0, "temperature": -5.0, "tint": 3.0 }
    },
    {
      "id": "7d2e2d1f-2e8b-4d66-9baf-3d5c6e7f8091",
      "file_name": "_DSF0002.RAF",
      "width": 0,
      "height": 0,
      "geometry": {
        "corners": [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
        "inset": 0.01, "rotation": 0, "flip_h": false, "status": "needs_review", "confidence": 0.0
      },
      "adjust": { "vividness": 0.0, "brightness": 0.0, "temperature": 0.0, "tint": 0.0 }
    }
  ]
}"#;

    #[test]
    fn model_roll_json_from_main_loads() {
        let roll: Roll = serde_json::from_str(MAIN_ROLL_JSON).unwrap();
        assert_eq!(roll.frames.len(), 2);
        for f in &roll.frames {
            assert_eq!(f.meta, None);
            assert_eq!(f.exported_at, None);
            assert_eq!(f.geometry.straighten, 0.0);
            assert!(!f.geometry.flip_v);
            assert_eq!(f.geometry.orientation, fng_engine::Orientation::Unset);
            assert_eq!(f.adjust.exposure, 0.0);
            assert_eq!(f.adjust.black_trim, [0.0; 3]);
        }
        assert_eq!(roll.frames[0].adjust.vividness, 1.5);
        assert_eq!(roll.iso, None);
        assert_eq!(roll.shot_on, None);
        assert_eq!(roll.dev_notes, "");
        // Round-trips with the new fields present.
        let again: Roll = serde_json::from_str(&serde_json::to_string(&roll).unwrap()).unwrap();
        assert_eq!(again, roll);
    }

    #[test]
    fn model_summary_and_result_defaults() {
        let s: RollSummary = serde_json::from_str(
            r#"{"id":"r","kind":"roll","name":"n","film_stock":"","frame_count":3,"created_at":"2026-12-04T00:00:00Z"}"#,
        )
        .unwrap();
        assert_eq!((s.needs_review, s.pending, s.adjusted, s.exported, s.disk_bytes), (0, 0, 0, 0, 0));
        assert!(s.cover_frame_ids.is_empty());
        assert_eq!((s.iso, s.shot_on.clone(), s.dev_notes.as_str()), (None, None, ""));
        let t: ImportTarget = serde_json::from_str(r#"{"kind":"roll","name":"n","film_stock":"s"}"#).unwrap();
        assert_eq!(t, ImportTarget::roll("n", "s"));
        let r: ImportResult = serde_json::from_str(&format!(
            r#"{{"roll":{MAIN_ROLL_JSON},"new_frame_ids":[],"skipped":[]}}"#
        ))
        .unwrap();
        assert!(!r.canceled);
    }
}
