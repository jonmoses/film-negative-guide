fn main() {
    // fng-store links Swift objects that find the Swift runtime (in the OS, under /usr/lib/swift)
    // by @rpath; every macOS executable here (the app and its tests) needs that rpath.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }
    tauri_build::build()
}
