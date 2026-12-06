fn main() {
    // Without the `raw` feature nothing is compiled or linked: no shim, no LibRaw.
    if std::env::var_os("CARGO_FEATURE_RAW").is_none() {
        return;
    }
    println!("cargo:rerun-if-changed=src/raw_shim.cpp");
    // Homebrew's libraw.pc lists `-lstdc++`, which macOS does not ship; `cc` links the
    // platform C++ runtime itself, so emit the probed link lines without it.
    let lib = pkg_config::Config::new()
        .cargo_metadata(false)
        .probe("libraw")
        .expect("LibRaw not found through pkg-config");
    for path in &lib.link_paths {
        println!("cargo:rustc-link-search=native={}", path.display());
    }
    for name in lib.libs.iter().filter(|l| l.as_str() != "stdc++") {
        println!("cargo:rustc-link-lib={name}");
    }
    let mut build = cc::Build::new();
    build.cpp(true).flag("-std=c++17").file("src/raw_shim.cpp");
    for path in &lib.include_paths {
        build.include(path);
    }
    build.compile("fng_raw_shim");
}
