// swift-tools-version:5.9
// The StoreKit 2 side of fng-store. build.rs links it on Apple targets through swift-rs.

import PackageDescription

let package = Package(
    name: "StoreBridge",
    platforms: [
        .macOS(.v13),
        .iOS(.v17),
    ],
    products: [
        .library(name: "StoreBridge", type: .static, targets: ["StoreBridge"]),
    ],
    dependencies: [
        .package(url: "https://github.com/Brendonovich/swift-rs", from: "1.0.0"),
    ],
    targets: [
        .target(
            name: "StoreBridge",
            dependencies: [.product(name: "SwiftRs", package: "swift-rs")],
            path: "Sources/StoreBridge"
        ),
    ]
)
