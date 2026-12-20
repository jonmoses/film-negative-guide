# Vendored third-party code

## LibRaw 0.22.2

- Copyright LibRaw LLC (see `LibRaw/COPYRIGHT`).
- Used under CDDL-1.0, one of the two licenses LibRaw offers (the other is LGPL-2.1); the license text is `LibRaw/LICENSE.CDDL`.
- Source available at https://www.libraw.org and in this folder, unmodified.
- Downloaded from https://www.libraw.org/data/LibRaw-0.22.2.tar.gz
- Tarball sha256 (computed 2026-12-20): `de86b035655accff8d4010f1a221fdf50d353cb7b1422ba26f14a0db92612cfa`
- Published sha256: none; libraw.org's download page (https://www.libraw.org/download) lists no checksum for its tarballs. Instead, `src/`, `internal/` and `libraw/` were checked identical to the `0.22.2` tag of https://github.com/LibRaw/LibRaw.
- Copied: `src/`, `internal/`, `libraw/`, `LICENSE.CDDL`, `COPYRIGHT`. No samples, docs or build files.

`crates/fng-engine/build.rs` compiles it on Apple targets (macOS, iOS) in C++17 with `USE_ZLIB=1` (the SDK's zlib) and `LIBRAW_NODLL`, without LCMS, libjpeg or OpenMP: every source `Makefile.dist` lists under `LIB_OBJECTS`. Windows and Linux link their own LibRaw (vcpkg, pkg-config).
