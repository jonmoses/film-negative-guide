#!/bin/sh
# Builds the fng-lr helper (release, no LibRaw) and assembles
# lightroom/dist/FilmNegativeGuide.lrplugin with the helper under bin/mac/fng-lr.
#
# usage: lightroom/build.sh [path/to/fng-lr.exe]
#   The optional argument is a Windows helper built elsewhere
#   (cargo build -p fng-lr --release on Windows); it goes to bin/win/fng-lr.exe.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/.." && pwd)
win_exe=${1:-}

if [ -n "$win_exe" ] && [ ! -f "$win_exe" ]; then
	echo "build.sh: no such file: $win_exe" >&2
	exit 1
fi

# Built on its own, so the engine's `raw` feature is off and nothing links LibRaw.
(cd "$root" && cargo build -p fng-lr --release)
helper="$root/target/release/fng-lr"

if command -v otool >/dev/null 2>&1; then
	if otool -L "$helper" | tail -n +2 | grep -v -E '^[[:space:]]*/(usr/lib|System)/' | grep -q .; then
		echo "build.sh: fng-lr links a library outside the system:" >&2
		otool -L "$helper" >&2
		exit 1
	fi
fi

# The Lua tests and a syntax check of every module (Lightroom runs Lua 5.1).
if command -v luajit >/dev/null 2>&1; then
	for f in "$here"/FilmNegativeGuide.lrplugin/*.lua; do
		luajit -bl "$f" >/dev/null
	done
	luajit "$here/tests/run.lua"
else
	echo "build.sh: luajit not found; skipping the Lua checks" >&2
fi

dist="$here/dist"
out="$dist/FilmNegativeGuide.lrplugin"
rm -rf "$out"
mkdir -p "$out/bin/mac"
cp "$here"/FilmNegativeGuide.lrplugin/*.lua "$out/"
cp "$helper" "$out/bin/mac/fng-lr"
chmod 755 "$out/bin/mac/fng-lr"
if [ -n "$win_exe" ]; then
	mkdir -p "$out/bin/win"
	cp "$win_exe" "$out/bin/win/fng-lr.exe"
fi

echo "built $out"
find "$out" -type f | sed "s|^$dist/||" | sort
