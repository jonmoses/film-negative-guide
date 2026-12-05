//! Decoding RAW and raster scans, and proxies.

use std::ffi::CString;
use std::path::Path;

use image::imageops::{self, FilterType};
use image::{ImageBuffer, Rgb};

use crate::{EngineError, Image16};

pub const RAW_EXTENSIONS: &[&str] = &[
    "raf", "cr2", "cr3", "nef", "nrw", "arw", "srf", "sr2", "dng", "orf", "rw2", "pef", "raw", "rwl",
    "3fr", "fff", "iiq", "erf", "mrw", "x3f", "srw",
];
pub const RASTER_EXTENSIONS: &[&str] = &["tif", "tiff", "jpg", "jpeg", "png"];

fn extension(path: &Path) -> String {
    path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub fn is_supported(path: &Path) -> bool {
    let ext = extension(path);
    RAW_EXTENSIONS.contains(&ext.as_str()) || RASTER_EXTENSIONS.contains(&ext.as_str())
}

pub fn decode_file(path: &Path) -> Result<Image16, EngineError> {
    let ext = extension(path);
    if RASTER_EXTENSIONS.contains(&ext.as_str()) {
        let img = image::open(path).map_err(|e| EngineError::Decode(e.to_string()))?.into_rgb16();
        Ok(from_buffer(img))
    } else if RAW_EXTENSIONS.contains(&ext.as_str()) {
        decode_raw(path)
    } else {
        Err(EngineError::Unsupported(ext))
    }
}

#[repr(C)]
struct FngRawImage {
    data: *mut u16,
    width: u32,
    height: u32,
    error: i32,
}

extern "C" {
    fn fng_raw_decode(path: *const std::os::raw::c_char) -> FngRawImage;
    fn fng_raw_free(data: *mut u16);
}

fn decode_raw(path: &Path) -> Result<Image16, EngineError> {
    let c_path = CString::new(path.to_string_lossy().as_bytes())
        .map_err(|e| EngineError::Decode(e.to_string()))?;
    // SAFETY: the shim returns either an error with null data, or a malloc'd buffer of
    // width * height * 3 u16 values that we copy and then free exactly once.
    let raw = unsafe { fng_raw_decode(c_path.as_ptr()) };
    if raw.error != 0 {
        if !raw.data.is_null() {
            unsafe { fng_raw_free(raw.data) };
        }
        let error = raw.error;
        return Err(EngineError::Decode(format!("LibRaw error {error}")));
    }
    let n = raw.width as usize * raw.height as usize * 3;
    let data = unsafe { std::slice::from_raw_parts(raw.data, n) }.to_vec();
    unsafe { fng_raw_free(raw.data) };
    Ok(Image16 { width: raw.width, height: raw.height, data })
}

fn to_buffer(img: &Image16) -> ImageBuffer<Rgb<u16>, Vec<u16>> {
    ImageBuffer::from_raw(img.width, img.height, img.data.clone())
        .expect("Image16 data length must be width * height * 3")
}

fn from_buffer(buf: ImageBuffer<Rgb<u16>, Vec<u16>>) -> Image16 {
    let (width, height) = buf.dimensions();
    Image16 { width, height, data: buf.into_raw() }
}

pub fn make_proxy(img: &Image16, long_edge: u32) -> Image16 {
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
    from_buffer(imageops::resize(&to_buffer(img), w, h, FilterType::Triangle))
}

pub fn save_tiff16(img: &Image16, path: &Path) -> Result<(), EngineError> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    to_buffer(img)
        .save_with_format(path, image::ImageFormat::Tiff)
        .map_err(|e| EngineError::Decode(e.to_string()))
}

pub fn load_tiff16(path: &Path) -> Result<Image16, EngineError> {
    let img = image::open(path).map_err(|e| EngineError::Decode(e.to_string()))?.into_rgb16();
    Ok(from_buffer(img))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn blank(width: u32, height: u32) -> Image16 {
        Image16 { width, height, data: vec![0; (width * height * 3) as usize] }
    }

    #[test]
    fn decode_png_8bit_scales_by_257() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.png");
        ImageBuffer::from_pixel(2, 2, Rgb([255u8, 0, 128])).save(&path).unwrap();
        let img = decode_file(&path).unwrap();
        assert_eq!((img.width, img.height), (2, 2));
        assert_eq!(&img.data[0..3], &[65535, 0, 32896]);
    }

    #[test]
    fn decode_tiff16_round_trip() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("sub/dir/p.tif");
        let data: Vec<u16> = (0..(5 * 3 * 3)).map(|i| (i * 1451) as u16).collect();
        let img = Image16 { width: 5, height: 3, data };
        save_tiff16(&img, &path).unwrap();
        let a = load_tiff16(&path).unwrap();
        let b = decode_file(&path).unwrap();
        assert_eq!(a, img);
        assert_eq!(b.data, img.data);
        assert_eq!((b.width, b.height), (5, 3));
    }

    #[test]
    fn decode_jpeg_dimensions() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jpg");
        ImageBuffer::from_pixel(20, 10, Rgb([10u8, 20, 30])).save(&path).unwrap();
        let img = decode_file(&path).unwrap();
        assert_eq!((img.width, img.height, img.data.len()), (20, 10, 600));
    }

    #[test]
    fn decode_errors() {
        match decode_file(Path::new("x.txt")) {
            Err(EngineError::Unsupported(e)) => assert_eq!(e, "txt"),
            other => panic!("expected Unsupported, got {other:?}"),
        }
        let dir = tempfile::tempdir().unwrap();
        for name in ["bad.raf", "bad.jpg"] {
            let path = dir.path().join(name);
            std::fs::write(&path, "not an image").unwrap();
            assert!(matches!(decode_file(&path), Err(EngineError::Decode(_))), "{name}");
        }
    }

    #[test]
    fn decode_make_proxy_sizes() {
        let p = make_proxy(&blank(4000, 2000), 1600);
        assert_eq!((p.width, p.height, p.data.len()), (1600, 800, 1600 * 800 * 3));
        let small = blank(800, 600);
        assert_eq!(make_proxy(&small, 1600), small);
    }

    #[test]
    fn decode_is_supported_extensions() {
        assert!(is_supported(Path::new("A.RAF")));
        assert!(is_supported(Path::new("b.TIFF")));
        assert!(!is_supported(Path::new("c.heic")));
    }

    #[test]
    #[ignore]
    fn decodes_real_raw() {
        let dir = std::env::var("FNG_SAMPLES").expect("FNG_SAMPLES");
        let mut raws: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().map_or(false, |e| e.eq_ignore_ascii_case("raf")))
            .collect();
        raws.sort();
        let path = raws.first().expect("no .RAF in FNG_SAMPLES");
        let img = decode_file(path).unwrap();
        assert!(img.width > 1000 && img.height > 1000, "{}x{}", img.width, img.height);
    }
}
