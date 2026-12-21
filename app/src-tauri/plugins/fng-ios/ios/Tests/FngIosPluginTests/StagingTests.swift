import XCTest

@testable import tauri_plugin_fng_ios

final class StagingTests: XCTestCase {
  private var source: URL!
  private var staging: URL!

  override func setUpWithError() throws {
    let base = FileManager.default.temporaryDirectory
      .appendingPathComponent(UUID().uuidString, isDirectory: true)
    source = base.appendingPathComponent("source", isDirectory: true)
    staging = base.appendingPathComponent("staging", isDirectory: true)
    try FileManager.default.createDirectory(at: source, withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
  }

  override func tearDownWithError() throws {
    try? FileManager.default.removeItem(at: source.deletingLastPathComponent())
  }

  private func makeFile(_ name: String) throws -> URL {
    let url = source.appendingPathComponent(name)
    try Data("raw".utf8).write(to: url)
    return url
  }

  func testCopyIntoEmptyFolderKeepsTheName() throws {
    let file = try makeFile("a.dng")
    let copied = try stageCopy(from: file, into: staging)
    XCTAssertEqual(copied.lastPathComponent, "a.dng")
    XCTAssertTrue(FileManager.default.fileExists(atPath: copied.path))
  }

  func testSecondCopyGetsANumberBeforeTheExtension() throws {
    let file = try makeFile("a.dng")
    let first = try stageCopy(from: file, into: staging)
    let second = try stageCopy(from: file, into: staging)
    XCTAssertEqual(first.lastPathComponent, "a.dng")
    XCTAssertEqual(second.lastPathComponent, "a 2.dng")
    let names = try FileManager.default.contentsOfDirectory(atPath: staging.path).sorted()
    XCTAssertEqual(names, ["a 2.dng", "a.dng"])
  }

  func testRawIsPreferredOverJpeg() {
    XCTAssertEqual(
      preferredTypeIdentifier(["public.jpeg", "com.adobe.raw-image"]), "com.adobe.raw-image")
  }

  func testHeicFallsToImage() {
    XCTAssertEqual(preferredTypeIdentifier(["public.heic"]), "public.heic")
  }
}
