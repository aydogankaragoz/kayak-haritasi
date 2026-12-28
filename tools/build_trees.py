"""Tree cover for each resort's 3D map, from ESA WorldCover 2021 (10 m, CC BY 4.0).

OpenStreetMap forest polygons are patchy in Turkey: Sarıkamış, whose pistes run
through Scots pine forest, has only a few small ones. WorldCover classifies
every 10 m pixel from Sentinel imagery, so its "tree cover" class gives the
real extent of the forest.

For each resort this writes site/data/<slug>/trees.json: a 1-bit grid over the
map frame ({"res": metres per cell, "cols", "rows", "b": base64 bits, row-major,
north row first}). build_site.py folds it into data.js.

The 3x3 degree GeoTIFFs (~75 MB each) are cached in cache/worldcover/ and only
the tiles a resort needs are decoded.

    python3 tools/build_trees.py            # every resort
    python3 tools/build_trees.py sarikamis  # just these
"""
import base64, json, math, struct, sys, urllib.request, zlib
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "cache" / "worldcover"
SITE = ROOT / "site"
RES = 10            # metres per mask cell
TREE = 10           # WorldCover class: tree cover
URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{}_Map.tif"
PX = 12000          # pixels per degree


def tile_name(lat, lon):
    la, lo = math.floor(lat / 3) * 3, math.floor(lon / 3) * 3
    return f"{'N' if la >= 0 else 'S'}{abs(la):02d}{'E' if lo >= 0 else 'W'}{abs(lo):03d}", la + 3, lo


class Cog:
    """Just enough of a tiled, deflate-compressed, 8-bit GeoTIFF to read windows."""

    def __init__(self, path):
        self.f = open(path, "rb")
        head = self.f.read(8)
        assert head[:4] == b"II*\x00", "little-endian classic TIFF expected"
        self.f.seek(struct.unpack("<I", head[4:])[0])
        n = struct.unpack("<H", self.f.read(2))[0]
        tags = {}
        for _ in range(n):
            tag, typ, cnt, val = struct.unpack("<HHII", self.f.read(12))
            tags[tag] = (typ, cnt, val)
        self.W, self.TW = self._one(tags[256]), self._one(tags[322])
        self.offs, self.lens = self._arr(tags[324]), self._arr(tags[325])
        assert self._one(tags[259]) == 8, "deflate expected"
        self.per_row = -(-self.W // self.TW)
        self.cache = {}

    def _one(self, t):
        typ, cnt, val = t
        return val & 0xFFFF if typ == 3 else val

    def _arr(self, t):
        typ, cnt, val = t
        size = {3: 2, 4: 4, 16: 8}[typ]
        if cnt * size <= 4:
            return [val]
        pos = self.f.tell(); self.f.seek(val)
        a = struct.unpack("<" + {3: "H", 4: "I", 16: "Q"}[typ] * cnt, self.f.read(cnt * size))
        self.f.seek(pos)
        return list(a)

    def tile(self, ty, tx):
        k = ty * self.per_row + tx
        if k not in self.cache:
            self.f.seek(self.offs[k])
            raw = zlib.decompress(self.f.read(self.lens[k]))
            self.cache[k] = np.frombuffer(raw, np.uint8).reshape(self.TW, self.TW)
        return self.cache[k]

    def sample(self, rows, cols):
        """Values at integer pixel rows/cols (same-shape arrays)."""
        out = np.zeros(rows.shape, np.uint8)
        ty, tx = rows // self.TW, cols // self.TW
        for a, b in set(zip(ty.ravel().tolist(), tx.ravel().tolist())):
            m = (ty == a) & (tx == b)
            out[m] = self.tile(a, b)[rows[m] - a * self.TW, cols[m] - b * self.TW]
        return out


def fetch(name):
    p = CACHE / f"{name}.tif"
    if not p.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        print(f"  downloading WorldCover {name} (~75 MB)")
        req = urllib.request.Request(URL.format(name), headers={"User-Agent": "kayak-haritasi/1.0"})
        with urllib.request.urlopen(req, timeout=600) as r, open(p.with_suffix(".part"), "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        p.with_suffix(".part").rename(p)
    return Cog(p)


def build(slug):
    d = SITE / "data" / slug
    with open(d / "terrain.json") as f:
        m = json.loads(f.readline().lstrip("[").rstrip().rstrip(","))
    cols, rows = math.ceil(m["w"] / RES), math.ceil(m["d"] / RES)
    MY, MX = 111132.0, 111320.0 * math.cos(math.radians(m["lat"]))
    x = -m["w"] / 2 + (np.arange(cols) + .5) * RES
    z = -m["d"] / 2 + (np.arange(rows) + .5) * RES
    X, Z = np.meshgrid(x, z)
    lon, lat = m["lon"] + X / MX, m["lat"] - Z / MY
    mask = np.zeros(X.shape, bool)
    for name in {tile_name(a, b)[0] for a in (lat.min(), lat.max()) for b in (lon.min(), lon.max())}:
        cog, top, left = fetch(name), int(name[1:3]) * (1 if name[0] == "N" else -1) + 3, int(name[4:7]) * (1 if name[3] == "E" else -1)
        r = np.floor((top - lat) * PX).astype(int); c = np.floor((lon - left) * PX).astype(int)
        inside = (r >= 0) & (r < cog.W) & (c >= 0) & (c < cog.W)
        vals = np.zeros(X.shape, np.uint8)
        vals[inside] = cog.sample(r[inside], c[inside])
        mask |= vals == TREE
    bits = np.packbits(mask.astype(np.uint8), axis=None)
    (d / "trees.json").write_text(json.dumps({"res": RES, "cols": cols, "rows": rows,
                                              "b": base64.b64encode(bits.tobytes()).decode()}, separators=(",", ":")))
    print(f"{slug}: {mask.mean() * 100:.1f}% tree cover, {mask.sum() * RES * RES / 1e6:.1f} km²")


if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).parent))
    from resorts import RESORTS
    want = sys.argv[1:] or [r["slug"] for r in RESORTS if (SITE / "data" / r["slug"] / "terrain.json").exists()]
    for s in want:
        build(s)
