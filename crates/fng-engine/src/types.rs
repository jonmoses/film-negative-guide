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
    pub brightness: f32,
    pub temperature: f32,
    pub tint: f32,
}

impl Adjust {
    /// Field-wise sum, clamped to the allowed ranges.
    pub fn combined(&self, offset: &Adjust) -> Adjust {
        Adjust {
            vividness: (self.vividness + offset.vividness).clamp(-10.0, 10.0),
            brightness: (self.brightness + offset.brightness).clamp(-100.0, 100.0),
            temperature: (self.temperature + offset.temperature).clamp(-100.0, 100.0),
            tint: (self.tint + offset.tint).clamp(-100.0, 100.0),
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
}

impl Default for Tuning {
    fn default() -> Self {
        Tuning { clip_rule: ClipRule::Offset, edge_percentile: 0.1 }
    }
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum FrameStatus {
    Auto,
    NeedsReview,
    Confirmed,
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
}

pub fn builtin_presets() -> Vec<ExportPreset> {
    let p = |name: &str, format, bit_depth, quality, long_edge| ExportPreset {
        name: name.to_string(),
        builtin: true,
        format,
        bit_depth,
        quality,
        long_edge,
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
    fn tuning_default_and_clip_rule_serde() {
        let t = Tuning::default();
        assert_eq!(t.clip_rule, ClipRule::Offset);
        assert_eq!(t.edge_percentile, 0.1);
        assert_eq!(serde_json::to_string(&ClipRule::WidthFraction).unwrap(), "\"width_fraction\"");
    }

    #[test]
    fn geometry_full_serializes() {
        let s = serde_json::to_string(&Geometry::full()).unwrap();
        assert!(s.contains("\"status\":\"needs_review\""), "{s}");
        assert!(s.contains("\"rotation\":0"), "{s}");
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
