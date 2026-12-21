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
    .library(name: "tauri-plugin-fng-ios", type: .static, targets: ["FngIosPlugin"])
  ],
  dependencies: [
    .package(name: "Tauri", path: "../.tauri/tauri-api")
  ],
  targets: [
    .target(
      name: "FngIosPlugin",
      dependencies: [.byName(name: "Tauri")],
      path: "Sources"
    ),
    .testTarget(
      name: "FngIosPluginTests",
      dependencies: ["FngIosPlugin"],
      path: "Tests/FngIosPluginTests"
    ),
  ]
)
