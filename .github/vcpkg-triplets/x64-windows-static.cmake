# The built-in x64-windows-static triplet, release libraries only: the vcpkg crate links lib/ and
# never debug/lib, so building debug LibRaw would only cost CI minutes.
set(VCPKG_TARGET_ARCHITECTURE x64)
set(VCPKG_CRT_LINKAGE static)
set(VCPKG_LIBRARY_LINKAGE static)
set(VCPKG_BUILD_TYPE release)
