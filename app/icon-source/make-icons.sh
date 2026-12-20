#!/usr/bin/env bash
# Developer tool, never run by builds. Renders the app icons from invertr.svg (the owner's design).
# Needs rsvg-convert (librsvg) and magick (ImageMagick) from Homebrew.
#   invertr-mac.png  the icon at 824 px, centered on a transparent 1024 canvas (Apple's macOS icon grid)
#   invertr-ios.png  square, opaque and full-bleed 1024 px; iPadOS rounds the corners itself
# Then: pnpm -C app tauri icon icon-source/invertr-mac.png
# iPad AppIcon set: pnpm -C app tauri icon icon-source/invertr-ios.png, keep only
# src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset from that run, then run
#   app/icon-source/make-icons.sh flatten-ios
# `tauri icon` writes RGBA PNGs; App Store Connect rejects an app icon with an alpha channel
# (ITMS-90717), so flatten-ios rewrites each one as opaque RGB. Verify: app/scripts/check-ios-bundle.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"

if [ "${1:-}" = "flatten-ios" ]; then
  command -v magick >/dev/null || { echo "make-icons: magick not found (brew install imagemagick)" >&2; exit 1; }
  for f in "$here/../src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset"/*.png; do
    magick "$f" -background '#171615' -flatten -alpha off -define png:color-type=2 "$f"
  done
  exit 0
fi
svg="$here/invertr.svg"
for tool in rsvg-convert magick; do
  command -v "$tool" >/dev/null || { echo "make-icons: $tool not found (brew install librsvg imagemagick)" >&2; exit 1; }
done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

rsvg-convert -w 824 -h 824 "$svg" -o "$tmp/mac-824.png"
magick -size 1024x1024 xc:none "$tmp/mac-824.png" -gravity center -composite \
  -define png:color-type=6 "$here/invertr-mac.png"

# Full bleed: drop the rounded clip and the final outline rect, then flatten onto the tile black.
sed -e 's/ clip-path="[^"]*"//' -e 's/<rect [^>]*stroke=[^>]*\/>\(<\/svg>\)$/\1/' "$svg" > "$tmp/ios.svg"
rsvg-convert -w 1024 -h 1024 "$tmp/ios.svg" -o "$tmp/ios-alpha.png"
magick "$tmp/ios-alpha.png" -background '#171615' -flatten -alpha off \
  -define png:color-type=2 "$here/invertr-ios.png"
