//! Library data types.

use fng_engine::{Adjust, Geometry};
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
