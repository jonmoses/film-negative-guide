#!/usr/bin/env bash
# Builds the sandboxed Mac App Store package of Invertr: dist-appstore/Invertr.pkg.
# Nothing secret is stored in the repository; everything comes from the environment:
#   APPLE_TEAM_ID                     your Apple Developer team (the owner's personal account)
#   APPLE_PROVISIONING_PROFILE_MAC    path to the Mac App Store provisioning profile
#   APPLE_SIGNING_IDENTITY_APP        optional, signs the app (default "3rd Party Mac Developer Application")
#   APPLE_SIGNING_IDENTITY_INSTALLER  optional, signs the pkg (default "3rd Party Mac Developer Installer")
set -euo pipefail

if [ -z "${APPLE_TEAM_ID:-}" ]; then
  echo "Set APPLE_TEAM_ID (your Apple Developer team) before building for the App Store." >&2
  exit 1
fi
if [ -z "${APPLE_PROVISIONING_PROFILE_MAC:-}" ]; then
  echo "Set APPLE_PROVISIONING_PROFILE_MAC before building for the App Store." >&2
  exit 1
fi
APPLE_SIGNING_IDENTITY_APP="${APPLE_SIGNING_IDENTITY_APP:-3rd Party Mac Developer Application}"
APPLE_SIGNING_IDENTITY_INSTALLER="${APPLE_SIGNING_IDENTITY_INSTALLER:-3rd Party Mac Developer Installer}"
# tauri build signs the app with APPLE_SIGNING_IDENTITY.
export APPLE_SIGNING_IDENTITY="$APPLE_SIGNING_IDENTITY_APP"
if [ ! -f "$APPLE_PROVISIONING_PROFILE_MAC" ]; then
  echo "APPLE_PROVISIONING_PROFILE_MAC does not name a file: $APPLE_PROVISIONING_PROFILE_MAC" >&2
  exit 1
fi

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"
profile="$(cd "$(dirname "$APPLE_PROVISIONING_PROFILE_MAC")" && pwd)/$(basename "$APPLE_PROVISIONING_PROFILE_MAC")"

# tauri.appstore.conf.json names the profile as $APPLE_PROVISIONING_PROFILE_MAC; a second config
# merged after it puts in the real path.
profile_json="$(python3 -c 'import json, sys; print(json.dumps({"bundle": {"macOS": {"files": {"embedded.provisionprofile": sys.argv[1]}}}}))' "$profile")"

pnpm -C app tauri build --target universal-apple-darwin \
  --config src-tauri/tauri.appstore.conf.json --config "$profile_json"

app="$root/target/universal-apple-darwin/release/bundle/macos/Invertr.app"
if [ ! -d "$app" ]; then
  echo "The build did not produce $app" >&2
  exit 1
fi

mkdir -p dist-appstore
rm -f dist-appstore/Invertr.pkg
productbuild --component "$app" /Applications --sign "$APPLE_SIGNING_IDENTITY_INSTALLER" dist-appstore/Invertr.pkg

echo "Entitlements of $app:"
codesign -d --entitlements - "$app"
echo "Wrote $root/dist-appstore/Invertr.pkg"
