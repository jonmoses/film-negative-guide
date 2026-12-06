"""Writes the synthetic 600 by 400 16-bit negative scan the CLI tests use (crates/fng-cli/tests/cli.rs,
`write_scan`) as a PNG, with the Python standard library only. Used by the CI smoke step.

Usage: python make_scan.py <output.png>
"""
import struct
import sys
import zlib

M = (1 << 64) - 1


def hash01(x, y):
    z = ((x & M) * 0x9E3779B97F4A7C15 & M) ^ ((y & M) * 0xC2B2AE3D27D4EB4F & M)
    z ^= z >> 33
    z = (z * 0xFF51AFD7ED558CCD) & M
    z ^= z >> 33
    return (z >> 11) / float(1 << 53)


def pixel(x, y, w, h):
    fx, fy = x + 0.5, y + 0.5
    if fx < 0.12 * w or fx >= 0.88 * w or fy < 0.12 * h or fy >= 0.88 * h:
        v = (0.05, 0.05, 0.05)
    elif 0.2 * w <= fx < 0.8 * w and 0.2 * h <= fy < 0.8 * h:
        l = 0.15 + 0.45 * hash01(int(fx // 8), int(fy // 8))
        v = (l * 1.15, l, l * 0.85)
    else:
        v = (0.8, 0.8, 0.8)
    return [int(round(min(max(c, 0.0), 1.0) * 65535.0)) for c in v]


def chunk(kind, data):
    body = kind + data
    return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)


def main(path):
    w, h = 600, 400
    rows = bytearray()
    for y in range(h):
        rows.append(0)
        for x in range(w):
            rows += struct.pack(">HHH", *pixel(x, y, w, h))
    png = b"\x89PNG\r\n\x1a\n"
    png += chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 16, 2, 0, 0, 0))
    png += chunk(b"IDAT", zlib.compress(bytes(rows), 6))
    png += chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(png)


if __name__ == "__main__":
    main(sys.argv[1])
