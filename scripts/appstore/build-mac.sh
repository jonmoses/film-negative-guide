#!/usr/bin/env bash
# Builds the sandboxed Mac App Store package of Invertr: dist-appstore/Invertr.pkg.
# Nothing secret is stored in the repository; everything comes from the environment:
#   APPLE_TEAM_ID                     your Apple Developer team (the owner's personal account)
#   APPLE_SIGNING_IDENTITY            "Apple Distribution: <name> (<team>)", signs the app
#   APPLE_SIGNING_IDENTITY_INSTALLER  "3rd Party Mac Developer Installer: <name> (<team>)", signs the pkg
#   APPLE_PROVISIONING_PROFILE_MAC    path to the Mac App Store provisioning profile
set -euo pipefail

if [ -z "${APPLE_TEAM_ID:-}" ]; then
  echo "Set APPLE_TEAM_ID (your Apple Developer team) before building for the App Store." >&2
  exit 1
fi
for name in APPLE_SIGNING_IDENTITY APPLE_SIGNING_IDENTITY_INSTALLER APPLE_PROVISIONING_PROFILE_MAC; do
  if [ -z "${!name:-}" ]; then
    echo "Set $name before building for the App Store." >&2
    exit 1
  fi
done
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
