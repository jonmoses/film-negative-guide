// swift-tools-version:5.9
// The iPad side of the fng-ios Tauri plugin: Files and Photos pickers, Save to Photos.
// build.rs links it through tauri-plugin; the library product is named after the crate.

import PackageDescription

let package = Package(
  name: "FngIosPlugin",
  platforms: [
    .iOS(.v17)
  ],
  products: [
    .library(name: "tauri-plugin-fng-ios", type: .static, targets: ["tauri-plugin-fng-ios"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    // Named after the crate, like Tauri's own plugins: on Xcode 27 swift-rs re-exports the
    // @_cdecl init only from the object file named after the package.
    .target(
      name: "tauri-plugin-fng-ios",
      dependencies: [.byName(name: "Tauri")],
      path: "Sources"
    ),
    .testTarget(
      name: "FngIosPluginTests",
      dependencies: ["tauri-plugin-fng-ios"],
      path: "Tests/FngIosPluginTests"
    ),
  ]
)
