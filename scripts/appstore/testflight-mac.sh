#!/usr/bin/env bash
# Builds the sandboxed Mac App Store app of Invertr and uploads it to App Store Connect (TestFlight).
# Xcode, signed in to the owner's personal Apple Developer account, makes the Mac App Store
# certificates and profile itself and re-signs the app while exporting: no profile or installer
# certificate is needed on this Mac.
#   APPLE_TEAM_ID   the owner's personal team (3LVC33G4FB)
# Raise "version" in app/src-tauri/tauri.conf.json before each upload: a build number is used once.
# Apple silicon only for now: swift-rs on Xcode 27 builds the StoreKit bridge for the host arch
# only, so an x86_64 slice does not link (see docs/BACKLOG.md).
set -euo pipefail

if [ -z "${APPLE_TEAM_ID:-}" ]; then
  echo "Set APPLE_TEAM_ID (your Apple Developer team) before building for the App Store." >&2
  exit 1
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

# Any local Apple Development certificate signs the build; the export re-signs it for the store.
export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:-Apple Development}"
pnpm -C app tauri build --target aarch64-apple-darwin \
  --config src-tauri/tauri.appstore.conf.json \
  --config '{"bundle":{"macOS":{"files":{"embedded.provisionprofile":null}}}}'

app="$root/target/aarch64-apple-darwin/release/bundle/macos/Invertr.app"
info="$app/Contents/Info.plist"
short=$(/usr/libexec/PlistBuddy -c "Print CFBundleShortVersionString" "$info")
build=$(/usr/libexec/PlistBuddy -c "Print CFBundleVersion" "$info")

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
archive="$work/Invertr.xcarchive"
mkdir -p "$archive/Products/Applications"
cp -R "$app" "$archive/Products/Applications/"
cat > "$archive/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>ApplicationProperties</key><dict>
<key>ApplicationPath</key><string>Applications/Invertr.app</string>
<key>Architectures</key><array><string>arm64</string></array>
<key>CFBundleIdentifier</key><string>com.filmnegativeguide.fng</string>
<key>CFBundleShortVersionString</key><string>$short</string>
<key>CFBundleVersion</key><string>$build</string>
<key>SigningIdentity</key><string>Apple Development</string>
<key>Team</key><string>$APPLE_TEAM_ID</string>
</dict>
<key>ArchiveVersion</key><integer>2</integer>
<key>CreationDate</key><date>$(date -u +%Y-%m-%dT%H:%M:%SZ)</date>
<key>Name</key><string>Invertr</string>
<key>SchemeName</key><string>Invertr</string>
</dict></plist>
EOF
cat > "$work/upload.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>method</key><string>app-store-connect</string>
<key>destination</key><string>upload</string>
<key>teamID</key><string>$APPLE_TEAM_ID</string>
<key>signingStyle</key><string>automatic</string>
<key>uploadSymbols</key><false/>
<key>manageAppVersionAndBuildNumber</key><false/>
</dict></plist>
EOF
xcodebuild -exportArchive -archivePath "$archive" -exportOptionsPlist "$work/upload.plist" \
  -exportPath "$work/out" -allowProvisioningUpdates
# The local build shares the app ID with the TestFlight copy in /Applications; unregister it so
# opening Invertr (or TestFlight's Open button) never starts this build instead.
/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister -u "$app" || true
echo "Uploaded Invertr $short ($build) for macOS; it appears in TestFlight once Apple has processed it."
