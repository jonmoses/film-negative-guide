#!/usr/bin/env bash
# Checks the iPad bundle inputs App Store Connect and Constraint 5 depend on:
#   - Entitlements.ios.plist grants com.apple.developer.kernel.increased-memory-limit (true)
#   - every PNG in the iOS AppIcon set has no alpha channel (ITMS-90717)
set -euo pipefail
app="$(cd "$(dirname "$0")/.." && pwd)"
ent="$app/src-tauri/Entitlements.ios.plist"
icons="$app/src-tauri/gen/apple/Assets.xcassets/AppIcon.appiconset"
fail=0

plutil -lint "$ent" >/dev/null
if [ "$(/usr/libexec/PlistBuddy -c "Print :com.apple.developer.kernel.increased-memory-limit" "$ent" 2>/dev/null)" != "true" ]; then
  echo "FAIL: $ent lacks com.apple.developer.kernel.increased-memory-limit = true" >&2
  fail=1
fi

shopt -s nullglob
pngs=("$icons"/*.png)
[ ${#pngs[@]} -gt 0 ] || { echo "FAIL: no PNGs in $icons" >&2; exit 1; }
for f in "${pngs[@]}"; do
  if sips -g hasAlpha "$f" | grep -q 'hasAlpha: yes'; then
    echo "FAIL: $(basename "$f") has an alpha channel" >&2
    fail=1
  fi
done

[ "$fail" -eq 0 ] && echo "check-ios-bundle: ok (${#pngs[@]} icons opaque, memory entitlement present)"
exit "$fail"
