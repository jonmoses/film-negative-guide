//! Builds the LibRaw shim. macOS and Linux find LibRaw through pkg-config (Homebrew on macOS);
//! Windows (MSVC) finds it through vcpkg. Windows links LibRaw statically, with the static CRT
//! (`.cargo/config.toml` sets `+crt-static`, so the vcpkg triplet is `x64-windows-static`).

use std::env;

fn main() {
    // Without the `raw` feature nothing is compiled or linked: no shim, no LibRaw.
    if std::env::var_os("CARGO_FEATURE_RAW").is_none() {
        return;
    }
    println!("cargo:rerun-if-changed=src/raw_shim.cpp");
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
