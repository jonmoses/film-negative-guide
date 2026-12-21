// Links the StoreBridge Swift package (StoreKit 2) on Apple targets only; elsewhere the crate
// compiles its fallbacks and needs no Swift toolchain.
fn main() {
    println!("cargo:rerun-if-changed=swift/Package.swift");
    println!("cargo:rerun-if-changed=swift/Sources/StoreBridge/StoreBridge.swift");
    if std::env::var("CARGO_CFG_TARGET_VENDOR").as_deref() == Ok("apple") {
        // Inside an Xcode build (tauri ios build) SDKROOT and the deployment targets point at the
        // iPhone SDK; `swift build` would then compile Package.swift for the Mac host against it
        // and fail ("unable to load standard library"). swift-rs picks the target SDK itself.
        for var in ["SDKROOT", "IPHONEOS_DEPLOYMENT_TARGET", "MACOSX_DEPLOYMENT_TARGET", "PLATFORM_NAME"] {
            // SAFETY: a build script is single-threaded; nothing else reads the environment meanwhile.
            unsafe { std::env::remove_var(var) };
        }
        swift_rs::SwiftLinker::new("13")
            .with_ios("17")
            .with_package("StoreBridge", "swift/")
            .link();
        // The Swift runtime ships with the OS (in the dyld cache under /usr/lib/swift); the Swift
        // objects reference it by @rpath. This reaches only this crate's own tests: an executable
        // that links fng-store on macOS adds the same rpath itself.
        if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
            println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
        }
    }
}
