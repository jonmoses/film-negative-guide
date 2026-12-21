// The fng-ios plugin: Files and Photos pickers that copy into the library's staging folder, and
// Save to Photos. Each command is reached from JavaScript as `plugin:fng-ios|<snake_name>`; Tauri
// forwards it here as the camelCase method of the same name.

import Foundation
import UniformTypeIdentifiers

#if canImport(UIKit)
  import Photos
  import PhotosUI
  import Tauri
  import UIKit
  import WebKit
#endif

/// The message `save_to_photos` rejects with when adding to Photos is not allowed.
let photosDeniedMessage =
  "Invertr needs permission to add to Photos. Turn it on in Settings > Privacy > Photos."

/// Copies `source` into the folder `into`, keeping its file name. When that name is taken,
/// ` 2`, ` 3` and so on go before the extension. Returns the copy's URL.
func stageCopy(from source: URL, into folder: URL) throws -> URL {
  let fm = FileManager.default
  try fm.createDirectory(at: folder, withIntermediateDirectories: true)
  let name = source.lastPathComponent
  let ext = source.pathExtension
  let stem = ext.isEmpty ? name : String(name.dropLast(ext.count + 1))
  var target = folder.appendingPathComponent(name)
  var n = 2
  while fm.fileExists(atPath: target.path) {
    let numbered = ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)"
    target = folder.appendingPathComponent(numbered)
    n += 1
  }
  try fm.copyItem(at: source, to: target)
  return target
}

/// The type identifier to load for a Photos result: the first registered one that conforms to
/// `public.camera-raw-image`, else `public.tiff`, else `public.image`.
func preferredTypeIdentifier(_ identifiers: [String]) -> String? {
  for wanted in [UTType("public.camera-raw-image")!, UTType.tiff, UTType.image] {
    if let match = identifiers.first(where: { UTType($0)?.conforms(to: wanted) ?? false }) {
      return match
    }
  }
  return nil
}

#if canImport(UIKit)

  struct PickArgs: Decodable {
    let stagingDir: String
  }

  struct SaveArgs: Decodable {
    let paths: [String]
  }

  class FngIosPlugin: Plugin, UIDocumentPickerDelegate, PHPickerViewControllerDelegate {
    private var pendingFiles: (invoke: Invoke, staging: URL)?
    private var pendingPhotos: (invoke: Invoke, staging: URL)?

    private func present(_ controller: UIViewController) {
      DispatchQueue.main.async {
        self.manager.viewController?.present(controller, animated: true)
      }
    }

    // MARK: pick_files

    @objc public func pickFiles(_ invoke: Invoke) throws {
      let args = try invoke.parseArgs(PickArgs.self)
      let staging = URL(fileURLWithPath: args.stagingDir, isDirectory: true)
      DispatchQueue.main.async {
        let picker = UIDocumentPickerViewController(
          forOpeningContentTypes: [.rawImage, .tiff, .jpeg, .png], asCopy: true)
        picker.allowsMultipleSelection = true
        picker.delegate = self
        self.pendingFiles = (invoke, staging)
        self.manager.viewController?.present(picker, animated: true)
      }
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
      guard let (invoke, staging) = pendingFiles else { return }
      pendingFiles = nil
      do {
        let paths = try urls.map { try stageCopy(from: $0, into: staging).path }
        invoke.resolve(["paths": paths])
      } catch {
        invoke.reject(error.localizedDescription)
      }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
      guard let (invoke, _) = pendingFiles else { return }
      pendingFiles = nil
      invoke.resolve(["paths": [String]()])
    }

    // MARK: pick_photos

    @objc public func pickPhotos(_ invoke: Invoke) throws {
      let args = try invoke.parseArgs(PickArgs.self)
      let staging = URL(fileURLWithPath: args.stagingDir, isDirectory: true)
      DispatchQueue.main.async {
        var config = PHPickerConfiguration()
        config.filter = .images
        config.selectionLimit = 0
        config.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: config)
        picker.delegate = self
        self.pendingPhotos = (invoke, staging)
        self.manager.viewController?.present(picker, animated: true)
      }
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
      guard let (invoke, staging) = pendingPhotos else {
        picker.dismiss(animated: true)
        return
      }
      pendingPhotos = nil
      if results.isEmpty {
        picker.dismiss(animated: true)
        invoke.resolve(["paths": [String]()])
        return
      }
      // A progress indicator stays up while the files download from iCloud and copy.
      picker.dismiss(animated: true) {
        // Staging starts only once the progress overlay has finished presenting, so the overlay's
        // dismiss below never lands while its presentation is still in progress (UIKit would
        // ignore it and the invoke would never settle).
        self.showProgress { progress in
          self.stagePhotos(results, into: staging) { paths, failure in
            DispatchQueue.main.async {
              let settle = {
                if let failure, paths.isEmpty {
                  invoke.reject(failure)
                } else {
                  invoke.resolve(["paths": paths])
                }
              }
              if let progress {
                progress.dismiss(animated: true, completion: settle)
              } else {
                settle()
              }
            }
          }
        }
      }
    }

    /// Presents the progress overlay and calls `presented` once its presentation has completed,
    /// with the overlay, or with nil at once when there is no view controller to present it on.
    private func showProgress(_ presented: @escaping (UIViewController?) -> Void) {
      guard let host = manager.viewController else {
        presented(nil)
        return
      }
      let controller = UIViewController()
      controller.modalPresentationStyle = .overFullScreen
      controller.modalTransitionStyle = .crossDissolve
      controller.view.backgroundColor = UIColor.black.withAlphaComponent(0.4)
      let spinner = UIActivityIndicatorView(style: .large)
      spinner.color = .white
      spinner.translatesAutoresizingMaskIntoConstraints = false
      spinner.startAnimating()
      controller.view.addSubview(spinner)
      NSLayoutConstraint.activate([
        spinner.centerXAnchor.constraint(equalTo: controller.view.centerXAnchor),
        spinner.centerYAnchor.constraint(equalTo: controller.view.centerYAnchor),
      ])
      host.present(controller, animated: true) {
        presented(controller)
      }
    }

    /// Copies each result into `staging` in picking order; a result that fails is skipped.
    private func stagePhotos(
      _ results: [PHPickerResult], into staging: URL,
      done: @escaping ([String], String?) -> Void
    ) {
      var staged = [String?](repeating: nil, count: results.count)
      var failure: String?
      let lock = NSLock()
      let group = DispatchGroup()
      for (index, result) in results.enumerated() {
        let provider = result.itemProvider
        guard let type = preferredTypeIdentifier(provider.registeredTypeIdentifiers) else {
          continue
        }
        group.enter()
        provider.loadFileRepresentation(forTypeIdentifier: type) { url, error in
          defer { group.leave() }
          // The provided file is removed when this handler returns, so it is copied here.
          var path: String?
          var message = error?.localizedDescription
          if let url {
            do {
              let named = provider.suggestedName.map { name -> String in
                let ext = url.pathExtension
                return ext.isEmpty || name.hasSuffix(".\(ext)") ? name : "\(name).\(ext)"
              }
              let source: URL
              if let named, named != url.lastPathComponent {
                let temp = FileManager.default.temporaryDirectory
                  .appendingPathComponent(UUID().uuidString, isDirectory: true)
                try FileManager.default.createDirectory(at: temp, withIntermediateDirectories: true)
                source = temp.appendingPathComponent(named)
                try FileManager.default.copyItem(at: url, to: source)
              } else {
                source = url
              }
              lock.lock()
              do {
                path = try stageCopy(from: source, into: staging).path
              } catch {
                message = error.localizedDescription
              }
              lock.unlock()
              if source != url {
                try? FileManager.default.removeItem(at: source.deletingLastPathComponent())
              }
            } catch {
              message = error.localizedDescription
            }
          }
          lock.lock()
          staged[index] = path
          if path == nil, failure == nil { failure = message }
          lock.unlock()
        }
      }
      group.notify(queue: .global()) {
        done(staged.compactMap { $0 }, failure)
      }
    }

    // MARK: save_to_photos

    @objc public func saveToPhotos(_ invoke: Invoke) throws {
      let args = try invoke.parseArgs(SaveArgs.self)
      PHPhotoLibrary.requestAuthorization(for: .addOnly) { status in
        guard status == .authorized || status == .limited else {
          invoke.reject(photosDeniedMessage)
          return
        }
        PHPhotoLibrary.shared().performChanges({
          for path in args.paths {
            let request = PHAssetCreationRequest.forAsset()
            request.addResource(with: .photo, fileURL: URL(fileURLWithPath: path), options: nil)
          }
        }) { ok, error in
          if ok {
            invoke.resolve(["saved": args.paths.count])
          } else {
            invoke.reject(error?.localizedDescription ?? "Could not save to Photos.")
          }
        }
      }
    }
  }

  @_cdecl("init_plugin_fng_ios")
  func initPlugin() -> Plugin {
    return FngIosPlugin()
  }

#endif
