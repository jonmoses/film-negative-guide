//! Export encoding.

use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::imageops::{self, FilterType};
use image::{ImageBuffer, Rgb};

use crate::{EngineError, ExportFormat, ExportPreset, Image16};

fn to_buffer16(img: &Image16) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
    ImageBuffer::from_raw(img.width, img.height, img.data.clone())
        .expect("Image16 data length must be width * height * 3")
}

fn to_buffer8(img: &Image16) -> ImageBuffer<Rgb<u8>, Vec<u8>> {
    let data = img.data.iter().map(|&v| ((v as u32 + 128) / 257) as u8).collect();
    ImageBuffer::from_raw(img.width, img.height, data)
        .expect("Image16 data length must be width * height * 3")
}

/// Shrinks so the longer side is `long_edge`; never enlarges.
pub fn resize_long_edge(img: &Image16, long_edge: u32) -> Image16 {
    let long = img.width.max(img.height);
    if long <= long_edge {
        return img.clone();
    }
    let short = |side: u32| ((side as f64 * long_edge as f64 / long as f64).round() as u32).max(1);
    let (w, h) = if img.width >= img.height {
        (long_edge, short(img.height))
    } else {
        (short(img.width), long_edge)
    };
    let out = imageops::resize(&to_buffer16(img), w, h, FilterType::Lanczos3);
    let (width, height) = out.dimensions();
    Image16 { width, height, data: out.into_raw() }
}

/// Resizes to exactly `width` x `height` with a triangle filter.
pub fn resize_to(img: &Image16, width: u32, height: u32) -> Image16 {
    let (width, height) = (width.max(1), height.max(1));
    if (width, height) == (img.width, img.height) {
        return img.clone();
    }
    let out = imageops::resize(&to_buffer16(img), width, height, FilterType::Triangle);
    let (width, height) = out.dimensions();
    Image16 { width, height, data: out.into_raw() }
}

/// File stem for an export: `{name}` original stem, `{roll}` roll name, `{frame}` index padded to 2 digits,
/// made a portable name (`names::portable_name`); the original stem, or `Frame`, when that leaves nothing.
pub fn export_name(pattern: &str, roll_name: &str, frame_index: usize, original_stem: &str) -> String {
    let pattern = if pattern.trim().is_empty() { "{name}" } else { pattern };
    let rendered = pattern
        .replace("{name}", original_stem)
        .replace("{roll}", roll_name)
        .replace("{frame}", &format!("{frame_index:02}"));
    let name = crate::names::portable_name(&rendered);
    if !name.is_empty() {
        return name;
    }
    let stem = crate::names::portable_name(original_stem);
    if stem.is_empty() { "Frame".to_string() } else { stem }
}

pub fn to_jpeg_bytes(img: &Image16, quality: u8) -> Vec<u8> {
    let buf = to_buffer8(img);
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, quality)
        .encode_image(&buf)
        .expect("JPEG encode");
    bytes
}

/// Writes `img` to exactly `path` according to `preset`.
pub fn encode(img: &Image16, preset: &ExportPreset, path: &Path) -> Result<(), EngineError> {
    let resized;
    let img = match preset.long_edge {
        Some(edge) => {
            resized = resize_long_edge(img, edge);
            &resized
        }
        None => img,
    };
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let err = |e: image::ImageError| EngineError::Decode(e.to_string());
    match preset.format {
        ExportFormat::Jpeg => std::fs::write(path, to_jpeg_bytes(img, preset.quality))?,
        ExportFormat::Tiff if preset.bit_depth == 8 => {
            to_buffer8(img).save_with_format(path, image::ImageFormat::Tiff).map_err(err)?
        }
        ExportFormat::Tiff => {
            to_buffer16(img).save_with_format(path, image::ImageFormat::Tiff).map_err(err)?
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::builtin_presets;

    fn gradient(w: u32, h: u32) -> Image16 {
        let mut data = Vec::with_capacity((w * h * 3) as usize);
        for y in 0..h {
            for x in 0..w {
                data.push(((x * 65535) / w.max(1)) as u16);
                data.push(((y * 65535) / h.max(1)) as u16);
                data.push((((x + y) * 7919) % 65536) as u16);
            }
        }
        Image16 { width: w, height: h, data }
    }

    fn preset(name: &str) -> ExportPreset {
        builtin_presets().into_iter().find(|p| p.name == name).unwrap()
    }

    #[test]
    fn export_resize_long_edge() {
        let r = resize_long_edge(&gradient(4000, 3000), 2048);
        assert_eq!((r.width, r.height), (2048, 1536));
        let small = gradient(1000, 500);
        assert_eq!(resize_long_edge(&small, 2048), small);
    }

    #[test]
    fn export_to_jpeg_bytes() {
        let bytes: Vec<u8> = to_jpeg_bytes(&gradient(120, 80), 90);
        assert_eq!(&bytes[..2], &[0xFF, 0xD8]);
        let back = image::load_from_memory(&bytes).unwrap();
        assert_eq!((back.width(), back.height()), (120, 80));
    }

    #[test]
    fn export_encode_highest_quality_tiff16() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub/out.tif");
        let img = gradient(64, 48);
        encode(&img, &preset("Highest Quality"), &path).unwrap();
        let back = image::open(&path).unwrap();
        assert!(matches!(back, image::DynamicImage::ImageRgb16(_)));
        assert_eq!(back.into_rgb16().into_raw(), img.data);
    }

    #[test]
    fn export_encode_social_media_jpeg() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("out.jpg");
        encode(&gradient(4000, 3000), &preset("Social Media"), &path).unwrap();
        let back = image::open(&path).unwrap();
        assert_eq!((back.width(), back.height()), (2048, 1536));
    }

    #[test]
    fn export_encode_tiff8() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("out.tif");
        let mut p = preset("Highest Quality");
        p.bit_depth = 8;
        encode(&gradient(64, 48), &p, &path).unwrap();
        let back = image::open(&path).unwrap();
        assert!(matches!(back, image::DynamicImage::ImageRgb8(_)));
    }

    #[test]
    fn export_resize_to() {
        let r = resize_to(&gradient(40, 30), 17, 50);
        assert_eq!((r.width, r.height), (17, 50));
        assert_eq!(r.data.len(), 17 * 50 * 3);
    }

    #[test]
    fn export_export_name() {
        assert_eq!(export_name("{roll}-{frame}", "Slab", 3, "_DSF9316"), "Slab-03");
        assert_eq!(export_name("", "Slab", 3, "_DSF9316"), "_DSF9316");
        assert_eq!(export_name("a/b:{name}", "Slab", 3, "_DSF9316"), "a-b-_DSF9316");
        assert_eq!(export_name("{frame}\\x", "Slab", 12, "s"), "12-x");
        assert_eq!(export_name("{roll}", "Roll?", 1, "s"), "Roll-");
        assert_eq!(export_name("{roll}", "CON", 1, "s"), "CON-");
        assert_eq!(export_name("{roll}.", "..", 1, "_DSF1"), "_DSF1");
    }
}
