"""Build the coarse elevation model of Turkey that the viewer shows when you
zoom out of a resort.

    python3 tools/build_turkey.py

Reads AWS Terrain Tiles (Terrarium) at zoom 6, cached in cache/tiles, and the
Turkey outline from data/countries-50m.json. Writes site/data/turkiye.js,
which sets window.TR_DEM: a grid of heights in 24 m steps (base64 bytes, 0 =
sea) over a plain lon/lat box, plus the outline rings.
"""
import base64, json, math, sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from build_data import fetch, CACHE  # noqa: E402
from build_site import turkey_path  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
Z = 6
LON0, LON1, LAT0, LAT1 = 25.0, 45.4, 35.4, 42.7
COLS = 600
STEP = 24


def txy(lat, lon):
    n = 2 ** Z
    return ((lon + 180) / 360 * n,
            (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)


def main():
    x0, y0 = (int(v) for v in txy(LAT1, LON0))
    x1, y1 = (int(v) for v in txy(LAT0, LON1))
    m = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for tx in range(x0, x1 + 1):
        for ty in range(y0, y1 + 1):
            p = CACHE / "tiles" / f"{Z}_{tx}_{ty}.png"
            fetch(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png", p)
            a = np.asarray(Image.open(p).convert("RGB"), dtype=float)
            m[(ty - y0) * 256:(ty - y0 + 1) * 256, (tx - x0) * 256:(tx - x0 + 1) * 256] = \
                a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    kx = 111.32 * math.cos(math.radians((LAT0 + LAT1) / 2))
    rows = round(COLS * (LAT1 - LAT0) * 110.57 / ((LON1 - LON0) * kx))
    out = np.zeros((rows, COLS), dtype=np.uint8)
    for r in range(rows):
        lat = LAT1 - (LAT1 - LAT0) * r / (rows - 1)
        for c in range(COLS):
            lon = LON0 + (LON1 - LON0) * c / (COLS - 1)
            x, y = txy(lat, lon)
            px, py = (x - x0) * 256 - .5, (y - y0) * 256 - .5
            i, j = int(py), int(px)
            fy, fx = py - i, px - j
            h = (m[i, j] * (1 - fx) * (1 - fy) + m[i, j + 1] * fx * (1 - fy)
                 + m[i + 1, j] * (1 - fx) * fy + m[i + 1, j + 1] * fx * fy)
            out[r, c] = 0 if h <= 0 else min(255, max(1, round(h / STEP)))
    rings = [[[round(lo, 3), round(la, 3)] for lo, la in ring[::2]] for ring in turkey_path() if len(ring) > 8]
    dem = {"lon0": LON0, "lon1": LON1, "lat0": LAT0, "lat1": LAT1, "cols": COLS, "rows": rows, "step": STEP,
           "kx": round(kx, 3), "ky": 110.57, "h": base64.b64encode(out.tobytes()).decode(), "rings": rings}
    p = ROOT / "site" / "data" / "turkiye.js"
    p.write_text("window.TR_DEM=" + json.dumps(dem, separators=(",", ":")) + ";\n")
    print(f"{p}: {COLS}x{rows}, {p.stat().st_size // 1024} KB, max {int(out.max()) * STEP} m")


if __name__ == "__main__":
    main()
