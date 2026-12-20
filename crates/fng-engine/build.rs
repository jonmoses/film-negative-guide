//! Builds the LibRaw shim. Apple targets (macOS, iOS) compile the vendored LibRaw 0.22.2 in
//! `vendor/LibRaw` with the shim; Linux finds LibRaw through pkg-config;
//! Windows (MSVC) finds it through vcpkg. Windows links LibRaw statically, with the static CRT
//! (`.cargo/config.toml` sets `+crt-static`, so the vcpkg triplet is `x64-windows-static`).

use std::env;

fn main() {
    // Without the `raw` feature nothing is compiled or linked: no shim, no LibRaw.
    if std::env::var_os("CARGO_FEATURE_RAW").is_none() {
        return;
    }
    println!("cargo:rerun-if-changed=src/raw_shim.cpp");
    if env::var("CARGO_CFG_TARGET_VENDOR").unwrap_or_default() == "apple" {
        vendored_libraw();
        return;
    }
    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    let include_paths = if target_os == "windows" && target_env == "msvc" {
        vcpkg_libraw()
    } else {
        pkg_config_libraw()
    };
    let mut build = cc::Build::new();
    build.cpp(true).std("c++17").file("src/raw_shim.cpp");
    for path in &include_paths {
        build.include(path);
    }
    build.compile("fng_raw_shim");
}

/// The `.cpp` files LibRaw's `Makefile.dist` lists under `LIB_OBJECTS`, relative to `vendor/LibRaw`.
const LIBRAW_SOURCES: &[&str] = &[
    "src/libraw_datastream.cpp",
    "src/libraw_c_api.cpp",
    "src/tables/cameralist.cpp",
    "src/decoders/fuji_compressed.cpp",
    "src/decoders/crx.cpp",
    "src/decoders/pana8.cpp",
    "src/decoders/fp_dng.cpp",
    "src/decoders/decoders_libraw.cpp",
    "src/decoders/olympus14.cpp",
    "src/decoders/sonycc.cpp",
    "src/decompressors/losslessjpeg.cpp",
    "src/decoders/unpack.cpp",
    "src/decoders/unpack_thumb.cpp",
    "src/integration/rawspeed_glue.cpp",
    "src/integration/dngsdk_glue.cpp",
    "src/tables/colorconst.cpp",
    "src/utils/utils_libraw.cpp",
    "src/utils/init_close_utils.cpp",
    "src/utils/decoder_info.cpp",
    "src/utils/open.cpp",
    "src/utils/phaseone_processing.cpp",
    "src/utils/thumb_utils.cpp",
    "src/write/tiff_writer.cpp",
    "src/preprocessing/subtract_black.cpp",
    "src/postprocessing/postprocessing_utils.cpp",
    "src/postprocessing/dcraw_process.cpp",
    "src/preprocessing/raw2image.cpp",
    "src/postprocessing/mem_image.cpp",
    "src/x3f/x3f_utils_patched.cpp",
    "src/x3f/x3f_parse_process.cpp",
    "src/utils/read_utils.cpp",
    "src/utils/curves.cpp",
    "src/utils/utils_dcraw.cpp",
    "src/tables/colordata.cpp",
    "src/decoders/canon_600.cpp",
    "src/decoders/decoders_dcraw.cpp",
    "src/decoders/decoders_libraw_dcrdefs.cpp",
    "src/decoders/generic.cpp",
    "src/decoders/kodak_decoders.cpp",
    "src/decoders/dng.cpp",
    "src/decoders/smal.cpp",
    "src/decoders/load_mfbacks.cpp",
    "src/metadata/sony.cpp",
    "src/metadata/nikon.cpp",
    "src/metadata/samsung.cpp",
    "src/metadata/cr3_parser.cpp",
    "src/metadata/canon.cpp",
    "src/metadata/epson.cpp",
    "src/metadata/olympus.cpp",
    "src/metadata/leica.cpp",
    "src/metadata/fuji.cpp",
    "src/metadata/adobepano.cpp",
    "src/metadata/pentax.cpp",
    "src/metadata/p1.cpp",
    "src/metadata/makernotes.cpp",
    "src/metadata/exif_gps.cpp",
    "src/metadata/kodak.cpp",
    "src/metadata/tiff.cpp",
    "src/metadata/ciff.cpp",
    "src/metadata/mediumformat.cpp",
    "src/metadata/minolta.cpp",
    "src/metadata/identify_tools.cpp",
    "src/metadata/hasselblad_model.cpp",
    "src/metadata/normalize_model.cpp",
    "src/metadata/identify.cpp",
    "src/metadata/misc_parsers.cpp",
    "src/tables/wblists.cpp",
    "src/postprocessing/postprocessing_aux.cpp",
    "src/postprocessing/postprocessing_utils_dcrdefs.cpp",
    "src/postprocessing/aspect_ratio.cpp",
    "src/demosaic/misc_demosaic.cpp",
    "src/demosaic/xtrans_demosaic.cpp",
    "src/demosaic/ahd_demosaic.cpp",
    "src/demosaic/dht_demosaic.cpp",
    "src/demosaic/aahd_demosaic.cpp",
    "src/demosaic/dcb_demosaic.cpp",
    "src/write/file_write.cpp",
    "src/preprocessing/ext_preprocess.cpp",
    "src/write/apply_profile.cpp",
];

/// Apple targets: LibRaw from `vendor/LibRaw` (unmodified 0.22.2), compiled with the shim in
/// C++17 against the SDK's zlib, without LCMS, libjpeg or OpenMP.
fn vendored_libraw() {
    println!("cargo:rerun-if-changed=vendor/LibRaw");
    let mut libraw = cc::Build::new();
    libraw
        .cpp(true)
        .std("c++17")
        .include("vendor/LibRaw")
        .define("USE_ZLIB", "1")
        .define("LIBRAW_NODLL", None)
        .warnings(false)
        .extra_warnings(false)
        .flag_if_supported("-w");
    for source in LIBRAW_SOURCES {
        libraw.file(std::path::Path::new("vendor/LibRaw").join(source));
    }
    let mut shim = cc::Build::new();
    shim.cpp(true)
        .std("c++17")
        .include("vendor/LibRaw")
        .define("USE_ZLIB", "1")
        .define("LIBRAW_NODLL", None)
        .file("src/raw_shim.cpp");
    // The shim is linked first, then the LibRaw it calls.
    shim.compile("fng_raw_shim");
    libraw.compile("fng_libraw");
    println!("cargo:rustc-link-lib=z");
}

fn pkg_config_libraw() -> Vec<std::path::PathBuf> {
    // Homebrew's libraw.pc lists `-lstdc++`, which macOS does not ship; `cc` links the
    // platform C++ runtime itself, so emit the probed link lines without it.
    let lib = pkg_config::Config::new()
        .cargo_metadata(false)
        .probe("libraw")
        .expect("LibRaw not found through pkg-config (macOS: brew install libraw pkg-config)");
    for path in &lib.link_paths {
        println!("cargo:rustc-link-search=native={}", path.display());
    }
    for name in lib.libs.iter().filter(|l| l.as_str() != "stdc++") {
        println!("cargo:rustc-link-lib={name}");
    }
    lib.include_paths
}

fn vcpkg_libraw() -> Vec<std::path::PathBuf> {
    println!("cargo:rerun-if-env-changed=VCPKG_ROOT");
    // Emits the link lines for raw_r.lib and its dependencies (lcms2, jasper, zlib).
    let lib = vcpkg::Config::new().find_package("libraw").unwrap_or_else(|e| {
        panic!(
            "LibRaw not found through vcpkg ({e}). Install it with \
             `vcpkg install libraw:x64-windows-static` and set VCPKG_ROOT."
        )
    });
    // LibRaw calls ntohs/htonl from Winsock; the static library does not carry that dependency.
    println!("cargo:rustc-link-lib=ws2_32");
    lib.include_paths
}
