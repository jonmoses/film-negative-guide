//! Shared engine types.

use serde::{Deserialize, Serialize};

/// RGB interleaved, `data.len() == width * height * 3`.
#[derive(Clone, Debug, PartialEq)]
pub struct Image16 {
    pub width: u32,
    pub height: u32,
    pub data: Vec<u16>,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
pub struct Adjust {
    pub vividness: f32,
    /// Stops, -3.0..=3.0.
    #[serde(default)]
    pub exposure: f32,
    pub brightness: f32,
    pub temperature: f32,
    pub tint: f32,
    /// Per-channel black point trim, -0.2..=0.2.
    #[serde(default)]
    pub black_trim: [f32; 3],
    /// Per-channel white point trim, -0.2..=0.2.
    #[serde(default)]
    pub white_trim: [f32; 3],
}

impl Adjust {
    /// Field-wise sum, clamped to the allowed ranges.
    pub fn combined(&self, offset: &Adjust) -> Adjust {
        let trim = |a: [f32; 3], b: [f32; 3]| std::array::from_fn(|i| (a[i] + b[i]).clamp(-0.2, 0.2));
        Adjust {
            vividness: (self.vividness + offset.vividness).clamp(-10.0, 10.0),
            exposure: (self.exposure + offset.exposure).clamp(-3.0, 3.0),
            brightness: (self.brightness + offset.brightness).clamp(-100.0, 100.0),
            temperature: (self.temperature + offset.temperature).clamp(-100.0, 100.0),
            tint: (self.tint + offset.tint).clamp(-100.0, 100.0),
            black_trim: trim(self.black_trim, offset.black_trim),
            white_trim: trim(self.white_trim, offset.white_trim),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
#[serde(rename_all = "snake_case")]
pub enum ClipRule {
    #[default]
    Offset,
    WidthFraction,
    PixelShare,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Tuning {
    pub clip_rule: ClipRule,
    pub edge_percentile: f32,
    /// Room the automatic white point leaves above the histogram's high edge, as a share of its width.
    #[serde(default = "default_white_room")]
    pub white_room: f32,
    /// Room the automatic black point leaves below the low edge, as a share of the width.
    #[serde(default = "default_black_room")]
    pub black_room: f32,
}

fn default_white_room() -> f32 {
    0.08
}

fn default_black_room() -> f32 {
    0.04
}

impl Default for Tuning {
    fn default() -> Self {
        Tuning { clip_rule: ClipRule::Offset, edge_percentile: 0.1, white_room: default_white_room(), black_room: default_black_room() }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum FrameStatus {
    Auto,
    NeedsReview,
    Confirmed,
}

/// Who set a frame's `rotation`: nobody yet (older rolls), the detector (`Auto`), nobody because
/// the detector was unsure (`Unsure`: left as scanned, shown as "Check rotation"), or the
/// photographer (`Manual`; auto-rotate never changes it).
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum Orientation {
    #[default]
    Unset,
    Auto,
    Unsure,
    Manual,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Geometry {
    /// TL, TR, BR, BL; x and y normalized 0..1 in scan coordinates.
    pub corners: [[f32; 2]; 4],
    pub inset: f32,
    /// 0, 90, 180 or 270, clockwise.
    pub rotation: u16,
    pub flip_h: bool,
    pub status: FrameStatus,
    pub confidence: f32,
    /// Degrees, -10.0..=10.0.
    #[serde(default)]
    pub straighten: f32,
    #[serde(default)]
    pub flip_v: bool,
    #[serde(default)]
    pub orientation: Orientation,
}

impl Geometry {
    pub fn full() -> Geometry {
        Geometry {
            corners: [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.0, 1.0]],
            inset: 0.01,
            rotation: 0,
            flip_h: false,
            status: FrameStatus::NeedsReview,
            confidence: 0.0,
            straighten: 0.0,
            flip_v: false,
            orientation: Orientation::Unset,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ExportFormat {
    Jpeg,
    Tiff,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct ExportPreset {
    pub name: String,
    pub builtin: bool,
    pub format: ExportFormat,
    pub bit_depth: u8,
    pub quality: u8,
    pub long_edge: Option<u32>,
    #[serde(default = "default_naming")]
    pub naming: String,
}

fn default_naming() -> String {
    "{name}".to_string()
}

/// Camera and exposure details read from a scan; `taken_at` is RFC 3339 UTC.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
pub struct ScanMeta {
    pub camera: String,
    pub lens: String,
    pub iso: Option<f32>,
    pub shutter_s: Option<f32>,
    pub aperture: Option<f32>,
    pub focal_mm: Option<f32>,
    pub taken_at: Option<String>,
    pub file_bytes: u64,
}

pub fn builtin_presets() -> Vec<ExportPreset> {
    let p = |name: &str, format, bit_depth, quality, long_edge| ExportPreset {
        name: name.to_string(),
        builtin: true,
        format,
        bit_depth,
        quality,
        long_edge,
        naming: default_naming(),
    };
    vec![
        p("Highest Quality", ExportFormat::Tiff, 16, 100, None),
        p("Social Media", ExportFormat::Jpeg, 8, 85, Some(2048)),
        p("Full-Size JPEG", ExportFormat::Jpeg, 8, 95, None),
    ]
}

#[derive(Debug, thiserror::Error)]
pub enum EngineError {
    #[error("unsupported file type: {0}")]
    Unsupported(String),
    #[error("could not decode: {0}")]
    Decode(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

#[cfg(test)]
mod tests {
    use super::*;

    fn a(vividness: f32, brightness: f32) -> Adjust {
        Adjust { vividness, brightness, ..Default::default() }
    }

    #[test]
    fn combined_sums_and_clamps() {
        assert_eq!(a(8.0, 0.0).combined(&a(5.0, 0.0)).vividness, 10.0);
        assert_eq!(a(0.0, 60.0).combined(&a(0.0, 70.0)).brightness, 100.0);
        assert_eq!(a(0.0, -60.0).combined(&a(0.0, -70.0)).brightness, -100.0);
    }

    #[test]
    fn types_adjust_without_new_fields_deserializes() {
        let a: Adjust = serde_json::from_str(r#"{"vividness":1.0,"brightness":2.0,"temperature":3.0,"tint":4.0}"#).unwrap();
        assert_eq!(a.black_trim, [0.0; 3]);
        assert_eq!(a.white_trim, [0.0; 3]);
        assert_eq!(a.exposure, 0.0);
        assert_eq!((a.vividness, a.brightness, a.temperature, a.tint), (1.0, 2.0, 3.0, 4.0));
    }

    #[test]
    fn types_geometry_without_new_fields_deserializes() {
        let g: Geometry = serde_json::from_str(
            r#"{"corners":[[0,0],[1,0],[1,1],[0,1]],"inset":0.01,"rotation":0,"flip_h":false,"status":"auto","confidence":0.9}"#,
        )
        .unwrap();
        assert_eq!(g.straighten, 0.0);
        assert!(!g.flip_v);
        assert_eq!(g.orientation, Orientation::Unset);
    }

    #[test]
    fn types_combined_clamps_exposure_and_trims() {
        let t = Adjust { black_trim: [0.15, 0.0, -0.15], white_trim: [0.15; 3], exposure: 2.0, ..Default::default() };
        let c = t.combined(&t);
        assert_eq!(c.black_trim, [0.2, 0.0, -0.2]);
        assert_eq!(c.white_trim, [0.2; 3]);
        assert_eq!(c.exposure, 3.0);
        let n = Adjust { exposure: -2.0, ..Default::default() };
        assert_eq!(n.combined(&n).exposure, -3.0);
    }

    #[test]
    fn types_export_preset_naming_default() {
        let p: ExportPreset = serde_json::from_str(
            r#"{"name":"Mine","builtin":false,"format":"jpeg","bit_depth":8,"quality":90,"long_edge":null}"#,
        )
        .unwrap();
        assert_eq!(p.naming, "{name}");
        assert!(builtin_presets().iter().all(|p| p.naming == "{name}"));
        assert_eq!(ScanMeta::default().file_bytes, 0);
    }

    #[test]
    fn tuning_default_and_clip_rule_serde() {
        let t = Tuning::default();
        assert_eq!(t.clip_rule, ClipRule::Offset);
        assert_eq!(t.edge_percentile, 0.1);
        assert_eq!((t.white_room, t.black_room), (0.08, 0.04));
        let old: Tuning = serde_json::from_str(r#"{"clip_rule":"offset","edge_percentile":0.1}"#).unwrap();
        assert_eq!(old, t);
        assert_eq!(serde_json::to_string(&ClipRule::WidthFraction).unwrap(), "\"width_fraction\"");
    }

    #[test]
    fn geometry_full_serializes() {
        let s = serde_json::to_string(&Geometry::full()).unwrap();
        assert!(s.contains("\"status\":\"needs_review\""), "{s}");
        assert!(s.contains("\"rotation\":0"), "{s}");
        assert!(s.contains("\"orientation\":\"unset\""), "{s}");
        assert_eq!(serde_json::to_string(&Orientation::Unsure).unwrap(), "\"unsure\"");
    }

    #[test]
    fn builtin_presets_table() {
        let p = builtin_presets();
        assert_eq!(p.len(), 3);
        assert!(p.iter().all(|x| x.builtin));
        assert_eq!(
            (p[0].name.as_str(), p[0].format, p[0].bit_depth, p[0].quality, p[0].long_edge),
            ("Highest Quality", ExportFormat::Tiff, 16, 100, None)
        );
        assert_eq!(
            (p[1].name.as_str(), p[1].format, p[1].bit_depth, p[1].quality, p[1].long_edge),
            ("Social Media", ExportFormat::Jpeg, 8, 85, Some(2048))
        );
        assert_eq!(
            (p[2].name.as_str(), p[2].format, p[2].bit_depth, p[2].quality, p[2].long_edge),
            ("Full-Size JPEG", ExportFormat::Jpeg, 8, 95, None)
        );
    }
}
