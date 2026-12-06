//! Decoding RAW and raster scans, and proxies.

#[cfg(feature = "raw")]
use std::os::raw::c_int;
use std::os::raw::c_char;
use std::path::Path;
use std::sync::Mutex;
#[cfg(feature = "raw")]
use std::sync::MutexGuard;

use image::imageops::{self, FilterType};
use image::{ImageBuffer, Rgb};

use crate::{EngineError, Image16, ScanMeta};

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

/// Which LibRaw output size to decode; raster files ignore it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RawSize {
    Full,
    Half,
}

/// A scan's Full-decode dimensions and its camera details.
#[derive(Clone, Debug, PartialEq)]
pub struct ScanInfo {
    pub width: u32,
    pub height: u32,
    pub meta: ScanMeta,
}

/// Only one LibRaw call runs at a time in the process.
pub static RAW_GATE: Mutex<()> = Mutex::new(());

#[cfg(feature = "raw")]
fn raw_gate() -> MutexGuard<'static, ()> {
    RAW_GATE.lock().unwrap_or_else(|e| e.into_inner())
}

pub fn decode_file(path: &Path) -> Result<Image16, EngineError> {
    decode_file_sized(path, RawSize::Full)
}

pub fn decode_file_sized(path: &Path, size: RawSize) -> Result<Image16, EngineError> {
    let ext = extension(path);
    if RASTER_EXTENSIONS.contains(&ext.as_str()) {
        let img = image::open(path).map_err(|e| EngineError::Decode(e.to_string()))?.into_rgb16();
        Ok(from_buffer(img))
    } else if RAW_EXTENSIONS.contains(&ext.as_str()) {
        decode_raw(path, size)
    } else {
        Err(EngineError::Unsupported(ext))
    }
}

pub fn scan_info(path: &Path) -> Result<ScanInfo, EngineError> {
    let ext = extension(path);
    if RASTER_EXTENSIONS.contains(&ext.as_str()) {
        let (width, height) =
            image::image_dimensions(path).map_err(|e| EngineError::Decode(e.to_string()))?;
        let file_bytes = std::fs::metadata(path)?.len();
        Ok(ScanInfo { width, height, meta: ScanMeta { file_bytes, ..ScanMeta::default() } })
    } else if RAW_EXTENSIONS.contains(&ext.as_str()) {
        let info = raw_info(path)?;
        let file_bytes = std::fs::metadata(path)?.len();
        let make = c_text(&info.make);
        let model = c_text(&info.model);
        let camera = if make.is_empty() || model.starts_with(&make) {
            model
        } else if model.is_empty() {
            make
        } else {
            format!("{make} {model}")
        };
        let some = |v: f32| if v != 0.0 && v.is_finite() { Some(v) } else { None };
        Ok(ScanInfo {
            width: info.width,
            height: info.height,
            meta: ScanMeta {
                camera,
                lens: c_text(&info.lens),
                iso: some(info.iso),
                shutter_s: some(info.shutter),
                aperture: some(info.aperture),
                focal_mm: some(info.focal),
                taken_at: if info.timestamp == 0 { None } else { Some(rfc3339_utc(info.timestamp)) },
                file_bytes,
            },
        })
    } else {
        Err(EngineError::Unsupported(ext))
    }
}

fn c_text(bytes: &[c_char]) -> String {
    let bytes: Vec<u8> = bytes.iter().take_while(|&&b| b != 0).map(|&b| b as u8).collect();
    String::from_utf8_lossy(&bytes).trim().to_string()
}

/// Seconds since the Unix epoch as `YYYY-MM-DDTHH:MM:SSZ`.
fn rfc3339_utc(secs: i64) -> String {
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    // Howard Hinnant's civil_from_days.
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60
    )
}

#[cfg(feature = "raw")]
#[repr(C)]
struct FngRawImage {
    data: *mut u16,
    width: u32,
    height: u32,
    error: i32,
}

#[repr(C)]
struct FngRawInfo {
    error: i32,
    width: u32,
    height: u32,
    make: [c_char; 64],
    model: [c_char; 64],
    lens: [c_char; 128],
    iso: f32,
    shutter: f32,
    aperture: f32,
    focal: f32,
    timestamp: i64,
}

/// The shim's path character: UTF-16 `wchar_t` on Windows, UTF-8 bytes elsewhere.
#[cfg(all(feature = "raw", windows))]
type PathChar = u16;
#[cfg(all(feature = "raw", not(windows)))]
type PathChar = c_char;

#[cfg(feature = "raw")]
extern "C" {
    fn fng_raw_decode(path: *const PathChar, half: c_int) -> FngRawImage;
    fn fng_raw_info(path: *const PathChar) -> FngRawInfo;
    fn fng_raw_free(data: *mut u16);
}

/// The path as LibRaw opens it, nul-terminated.
#[cfg(all(feature = "raw", not(windows)))]
fn c_path(path: &Path) -> Result<Vec<PathChar>, EngineError> {
    use std::os::unix::ffi::OsStrExt;
    let bytes = path.as_os_str().as_bytes();
    if bytes.contains(&0) {
        return Err(EngineError::Decode(format!("{}: path contains a nul byte", path.display())));
    }
    Ok(bytes.iter().map(|&b| b as PathChar).chain(std::iter::once(0)).collect())
}

/// The path as LibRaw opens it, nul-terminated UTF-16. An existing file is canonicalized to its
/// `\\?\` form, so paths past the 260-character limit open too.
#[cfg(all(feature = "raw", windows))]
fn c_path(path: &Path) -> Result<Vec<PathChar>, EngineError> {
    use std::os::windows::ffi::OsStrExt;
    let full = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let wide: Vec<u16> = full.as_os_str().encode_wide().collect();
    if wide.contains(&0) {
        return Err(EngineError::Decode(format!("{}: path contains a nul character", path.display())));
    }
    Ok(wide.into_iter().chain(std::iter::once(0)).collect())
}

/// LibRaw's `LIBRAW_IO_ERROR`: the file could not be opened or read.
#[cfg(feature = "raw")]
const LIBRAW_IO_ERROR: i32 = -100_009;

#[cfg(feature = "raw")]
fn libraw_error(path: &Path, code: i32) -> EngineError {
    if code == LIBRAW_IO_ERROR {
        EngineError::Decode(format!("LibRaw could not open {} (LibRaw error {code})", path.display()))
    } else {
        EngineError::Decode(format!("LibRaw error {code}"))
    }
}

#[cfg(feature = "raw")]
fn raw_info(path: &Path) -> Result<FngRawInfo, EngineError> {
    let c_path = c_path(path)?;
    let info = {
        let _gate = raw_gate();
        // SAFETY: the shim only reads the path and returns a plain struct by value.
        unsafe { fng_raw_info(c_path.as_ptr()) }
    };
    if info.error != 0 {
        return Err(libraw_error(path, info.error));
    }
    Ok(info)
}

#[cfg(feature = "raw")]
fn decode_raw(path: &Path, size: RawSize) -> Result<Image16, EngineError> {
    let c_path = c_path(path)?;
    let half = c_int::from(size == RawSize::Half);
    // SAFETY: the shim returns either an error with null data, or a malloc'd buffer of
    // width * height * 3 u16 values that we copy and then free exactly once.
    let raw = {
        let _gate = raw_gate();
        unsafe { fng_raw_decode(c_path.as_ptr(), half) }
    };
    if raw.error != 0 {
        if !raw.data.is_null() {
            unsafe { fng_raw_free(raw.data) };
        }
        return Err(libraw_error(path, raw.error));
    }
    let n = raw.width as usize * raw.height as usize * 3;
    let data = unsafe { std::slice::from_raw_parts(raw.data, n) }.to_vec();
    unsafe { fng_raw_free(raw.data) };
    Ok(Image16 { width: raw.width, height: raw.height, data })
}

/// Built without the `raw` feature: RAW files are not supported.
#[cfg(not(feature = "raw"))]
fn raw_info(path: &Path) -> Result<FngRawInfo, EngineError> {
    Err(EngineError::Unsupported(extension(path)))
}

/// Built without the `raw` feature: RAW files are not supported.
#[cfg(not(feature = "raw"))]
fn decode_raw(path: &Path, _size: RawSize) -> Result<Image16, EngineError> {
    Err(EngineError::Unsupported(extension(path)))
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

    #[cfg(not(feature = "raw"))]
    #[test]
    fn decode_raw_unsupported_without_feature() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.RAF");
        std::fs::write(&path, "not an image").unwrap();
        assert!(matches!(decode_file(&path), Err(EngineError::Unsupported(e)) if e == "raf"));
        assert!(matches!(scan_info(&path), Err(EngineError::Unsupported(_))));
    }

    #[cfg(feature = "raw")]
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
    fn decode_scan_info_raster() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("c.jpg");
        ImageBuffer::from_pixel(20, 10, Rgb([10u8, 20, 30])).save(&path).unwrap();
        let info = scan_info(&path).unwrap();
        assert_eq!((info.width, info.height), (20, 10));
        assert_eq!(info.meta.file_bytes, std::fs::metadata(&path).unwrap().len());
        assert!(info.meta.camera.is_empty());
    }

    #[test]
    fn decode_sized_half_raster_equals_full() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.png");
        ImageBuffer::from_pixel(6, 4, Rgb([255u8, 0, 128])).save(&path).unwrap();
        assert_eq!(decode_file_sized(&path, RawSize::Half).unwrap(), decode_file(&path).unwrap());
    }

    #[cfg(feature = "raw")]
    #[test]
    fn decode_scan_info_bad_raw() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.raf");
        std::fs::write(&path, "not an image").unwrap();
        assert!(matches!(scan_info(&path), Err(EngineError::Decode(_))));
    }

    #[test]
    fn decode_raw_missing_file_is_io_error() {
        let dir = tempfile::tempdir().unwrap();
        match scan_info(&dir.path().join("missing.raf")) {
            Err(EngineError::Decode(m)) => assert!(m.contains("-100009"), "{m}"),
            other => panic!("expected a Decode error, got {other:?}"),
        }
    }

    /// A folder and file name outside ASCII (and outside any ANSI code page) reach LibRaw intact:
    /// the file opens and LibRaw rejects its content, instead of failing to open it.
    #[test]
    fn decode_raw_opens_non_ascii_path() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("Zoë Ünïcødé 写真");
        std::fs::create_dir_all(&sub).unwrap();
        let path = sub.join("négatif ñ.raf");
        std::fs::write(&path, vec![0x55u8; 4096]).unwrap();
        for result in [scan_info(&path).map(|_| ()), decode_file(&path).map(|_| ())] {
            match result {
                Err(EngineError::Decode(m)) => {
                    assert!(m.starts_with("LibRaw error"), "{m}");
                    assert!(!m.contains("-100009"), "LibRaw could not open the file: {m}");
                }
                other => panic!("expected a Decode error, got {other:?}"),
            }
        }
    }

    /// One real RAW file, `FNG_RAW_SAMPLE`, copied under a non-ASCII folder and decoded there.
    /// CI fetches a CC0 sample for it; locally `FNG_RAW_SAMPLE=<file.raf> cargo test -p fng-engine raw_sample -- --ignored`.
    #[test]
    #[ignore = "needs FNG_RAW_SAMPLE"]
    fn decode_raw_sample_under_non_ascii_path() {
        let src = std::path::PathBuf::from(std::env::var("FNG_RAW_SAMPLE").expect("FNG_RAW_SAMPLE"));
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("Zoë Ünïcødé 写真");
        std::fs::create_dir_all(&sub).unwrap();
        let path = sub.join(format!("négatif.{}", src.extension().unwrap().to_string_lossy()));
        std::fs::copy(&src, &path).unwrap();
        let info = scan_info(&path).unwrap();
        let full = decode_file(&path).unwrap();
        assert_eq!((info.width, info.height), (full.width, full.height));
        assert!(full.width > 500 && full.height > 500, "{}x{}", full.width, full.height);
        assert!(full.data.iter().any(|&v| v > 0));
        let half = decode_file_sized(&path, RawSize::Half).unwrap();
        assert!((half.width as i64 - (full.width / 2) as i64).abs() <= 2, "{} vs {}", half.width, full.width);
        eprintln!("decoded {} ({}): {}x{}", src.display(), info.meta.camera, full.width, full.height);
    }

    #[test]
    fn decode_rfc3339_utc() {
        assert_eq!(rfc3339_utc(0), "1970-01-01T00:00:00Z");
        assert_eq!(rfc3339_utc(951_782_400), "2000-02-29T00:00:00Z");
        assert_eq!(rfc3339_utc(1_764_934_245), "2025-12-05T11:30:45Z");
    }

    #[cfg(feature = "raw")]
    fn sample_raws() -> Vec<std::path::PathBuf> {
        let dir = std::env::var("FNG_SAMPLES").expect("FNG_SAMPLES");
        let mut raws: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().map_or(false, |e| e.eq_ignore_ascii_case("raf")))
            .collect();
        raws.sort();
        raws
    }

    #[cfg(feature = "raw")]
    #[test]
    #[ignore]
    fn decode_real_raw_scan_info_and_half() {
        let raws = sample_raws();
        let path = raws.first().expect("no .RAF in FNG_SAMPLES");
        for p in &raws {
            let i = scan_info(p).unwrap();
            let f = decode_file(p).unwrap();
            assert_eq!((i.width, i.height), (f.width, f.height), "{}", p.display());
        }
        // A copy whose EXIF orientation says 90 degrees: scan_info must still match the decode.
        let mut bytes = std::fs::read(path).unwrap();
        let tag = [0x12u8, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00];
        let mut patched = 0;
        for i in 0..bytes.len().saturating_sub(10) {
            if bytes[i..i + 8] == tag {
                bytes[i + 8] = 6;
                bytes[i + 9] = 0;
                patched += 1;
            }
        }
        assert!(patched > 0, "no orientation tag in {}", path.display());
        let dir = tempfile::tempdir().unwrap();
        let rotated = dir.path().join("rotated.RAF");
        std::fs::write(&rotated, &bytes).unwrap();
        let ri = scan_info(&rotated).unwrap();
        let rf = decode_file(&rotated).unwrap();
        assert_eq!((ri.width, ri.height), (rf.width, rf.height), "rotated copy");
        let info = scan_info(path).unwrap();
        let full = decode_file(path).unwrap();
        assert_eq!((info.width, info.height), (full.width, full.height));
        let half = decode_file_sized(path, RawSize::Half).unwrap();
        assert!((half.width as i64 - (full.width / 2) as i64).abs() <= 2, "{} vs {}", half.width, full.width);
        assert!((half.height as i64 - (full.height / 2) as i64).abs() <= 2, "{} vs {}", half.height, full.height);
        assert!(!info.meta.camera.is_empty());
        assert!(info.meta.iso.is_some());
    }

    #[cfg(feature = "raw")]
    #[test]
    #[ignore]
    fn decode_real_raw_half_four_threads() {
        let raws = sample_raws();
        assert!(raws.len() >= 4, "need 4 RAF files");
        let start = std::time::Instant::now();
        let handles: Vec<_> = raws
            .into_iter()
            .take(4)
            .map(|p| std::thread::spawn(move || decode_file_sized(&p, RawSize::Half)))
            .collect();
        for h in handles {
            assert!(h.join().unwrap().is_ok());
        }
        let elapsed = start.elapsed();
        assert!(elapsed.as_secs_f64() < 12.0, "{elapsed:?}");
    }

    #[cfg(feature = "raw")]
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
