#!/usr/bin/env bash
# Builds the iPad App Store package of Invertr: dist-appstore/Invertr.ipa.
# Nothing secret is stored in the repository; everything comes from the environment:
#   APPLE_TEAM_ID   your Apple Developer team (the owner's personal account); Xcode signs
#                   automatically with that team's distribution certificate and profile
set -euo pipefail

if [ -z "${APPLE_TEAM_ID:-}" ]; then
  echo "Set APPLE_TEAM_ID (your Apple Developer team) before building for the App Store." >&2
  exit 1
fi
# tauri ios build reads the signing team from APPLE_DEVELOPMENT_TEAM.
export APPLE_DEVELOPMENT_TEAM="$APPLE_TEAM_ID"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

pnpm -C app tauri ios build --export-method app-store-connect

ipa="$(find app/src-tauri/gen/apple/build -name '*.ipa' -type f -print0 | xargs -0 ls -t 2>/dev/null | head -n 1)"
if [ -z "$ipa" ] || [ ! -f "$ipa" ]; then
  echo "The build did not produce an .ipa under app/src-tauri/gen/apple/build" >&2
  exit 1
fi

mkdir -p dist-appstore
cp "$ipa" dist-appstore/Invertr.ipa
echo "Wrote $root/dist-appstore/Invertr.ipa"
