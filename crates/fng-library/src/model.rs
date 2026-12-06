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
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ImportTarget {
    Roll { name: String, film_stock: String },
    Loose,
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
            assert_eq!(f.adjust.exposure, 0.0);
            assert_eq!(f.adjust.black_trim, [0.0; 3]);
        }
        assert_eq!(roll.frames[0].adjust.vividness, 1.5);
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
        let r: ImportResult = serde_json::from_str(&format!(
            r#"{{"roll":{MAIN_ROLL_JSON},"new_frame_ids":[],"skipped":[]}}"#
        ))
        .unwrap();
        assert!(!r.canceled);
    }
}
