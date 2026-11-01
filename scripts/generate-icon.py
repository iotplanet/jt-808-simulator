"""Generate the small RGBA application icon without third party image tools."""
from pathlib import Path
import struct
import zlib

size = 128
rows = []
for y in range(size):
    row = bytearray([0])
    for x in range(size):
        radius = ((x - 64) ** 2 + (y - 64) ** 2) ** 0.5
        color = (12, 16, 30, 255)
        if 40 < radius < 46:
            color = (92, 225, 230, 255)
        if 22 < radius < 27 and x > 45:
            color = (165, 132, 255, 255)
        if (x - 64) ** 2 + (y - 64) ** 2 < 65:
            color = (255, 165, 105, 255)
        row.extend(color)
    rows.append(row)

def chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

data = b"\x89PNG\r\n\x1a\n"
data += chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0))
data += chunk(b"IDAT", zlib.compress(b"".join(rows)))
data += chunk(b"IEND", b"")
target = Path(__file__).resolve().parents[1] / "apps/desktop/src-tauri/icons/icon.png"
target.parent.mkdir(parents=True, exist_ok=True)
target.write_bytes(data)
