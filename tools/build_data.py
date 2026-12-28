"""Fetch OpenStreetMap and elevation data for every resort and write the data
files the site reads.

    python3 tools/build_data.py            # all resorts
    python3 tools/build_data.py erciyes    # just one

Downloads are cached in cache/ (delete a file to refresh it). Output:
site/data/<slug>/terrain.json, site/data/<slug>/features.json and
data/summary.json (figures for the site builder).
"""
import json, math, re, sys, time, urllib.parse, urllib.request
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).parent))
from resorts import RESORTS, AIRPORTS  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "cache"
OUT = ROOT / "site" / "data"
UA = {"User-Agent": "turkiye-kayak-haritasi-builder/1.0"}
Z = 14
LIFT_KINDS = {"cable_car", "gondola", "mixed_lift", "chair_lift", "drag_lift", "t-bar", "j-bar",
              "platter", "rope_tow", "magic_carpet"}
DIFFS = {"novice", "easy", "intermediate", "advanced", "expert", "freeride", "extreme"}
LODGING = {"hotel", "chalet", "guest_house", "apartment", "hostel", "alpine_hut", "motel"}


def fetch(url, path, data=None, tries=4):
    if path.exists() and path.stat().st_size > 0:
        return path.read_bytes()
    for i in range(tries):
        try:
            req = urllib.request.Request(url, data=data, headers=UA)
            with urllib.request.urlopen(req, timeout=240) as r:
                body = r.read()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(body)
            return body
        except Exception as e:  # network hiccup or Overpass rate limit
            print(f"  retry {i + 1}: {e}")
            time.sleep(15 * (i + 1))
    raise RuntimeError(f"could not fetch {url}")


def overpass(r):
    lat, lon = r["c"]
    R, R2 = r["r"], r["r"] + 2500
    q = f"""[out:json][timeout:180];
(
 way["aerialway"](around:{R},{lat},{lon});
 way["disused:aerialway"](around:{R},{lat},{lon});
 way["abandoned:aerialway"](around:{R},{lat},{lon});
 way["piste:type"="downhill"](around:{R},{lat},{lon});
 relation["piste:type"="downhill"](around:{R},{lat},{lon});
 way["natural"="wood"](around:{R},{lat},{lon});
 way["landuse"="forest"](around:{R},{lat},{lon});
 nwr["tourism"~"^(hotel|chalet|guest_house|apartment|hostel|alpine_hut|motel)$"](around:{R2},{lat},{lon});
 nwr["amenity"~"^(restaurant|cafe)$"]["name"](around:{R},{lat},{lon});
 nwr["shop"~"^(ski|sports)$"]["name"](around:{R2},{lat},{lon});
 node["natural"="peak"](around:{R2},{lat},{lon});
);
out body;>;out skel qt;"""
    body = fetch("https://overpass-api.de/api/interpreter", CACHE / "osm" / f"{r['slug']}.json",
                 urllib.parse.urlencode({"data": q}).encode())
    return json.loads(body)["elements"]


def tile_xy(lat, lon):
    n = 2 ** Z
    return ((lon + 180) / 360 * n,
            (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * n)


class Elevation:
    def __init__(self, S, N, W, E):
        tx0, ty0 = (int(v) for v in tile_xy(N, W))
        tx1, ty1 = (int(v) for v in tile_xy(S, E))
        self.tx0, self.ty0 = tx0, ty0
        self.m = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256))
        for tx in range(tx0, tx1 + 1):
            for ty in range(ty0, ty1 + 1):
                p = CACHE / "tiles" / f"{Z}_{tx}_{ty}.png"
                fetch(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png", p)
                a = np.asarray(Image.open(p).convert("RGB"), dtype=float)
                self.m[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = \
                    a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768

    def __call__(self, lat, lon):
        x, y = tile_xy(lat, lon)
        px, py = (x - self.tx0) * 256 - .5, (y - self.ty0) * 256 - .5
        i = min(max(int(py), 0), self.m.shape[0] - 2)
        j = min(max(int(px), 0), self.m.shape[1] - 2)
        fy, fx = py - i, px - j
        m = self.m
        return float(m[i, j] * (1 - fx) * (1 - fy) + m[i, j + 1] * fx * (1 - fy)
                     + m[i + 1, j] * (1 - fx) * fy + m[i + 1, j + 1] * fx * fy)


def haversine(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def airports():
    seen, out = set(), []
    for e in json.loads((CACHE / "airports.json").read_text())["elements"]:
        t = e["tags"]
        code = t.get("iata")
        if code not in AIRPORTS or code in seen or re.search(r"Komutanl|Üs", t.get("name", "")):
            continue
        c = e.get("center") or {"lat": e["lat"], "lon": e["lon"]}
        seen.add(code)
        name = re.sub(r"\s*\(\w+\)\s*$", "", t.get("name", code)).strip()
        out.append({"iata": code, "name": name, "ll": (c["lat"], c["lon"])})
    return out


def build(r, aps):
    slug = r["slug"]
    print(f"{slug}: OSM")
    els = overpass(r)
    nodes = {e["id"]: e for e in els if e["type"] == "node" and "lat" in e}
    ways = {e["id"]: e for e in els if e["type"] == "way"}
    rels = [e for e in els if e["type"] == "relation"]
    excl = re.compile(r["exclude"]) if r.get("exclude") else None

    # names and difficulty that piste relations give their member ways
    rel_info = {}
    for rel in rels:
        t = rel.get("tags", {})
        if t.get("piste:type") != "downhill":
            continue
        for m in rel.get("members", []):
            if m["type"] == "way":
                rel_info.setdefault(m["ref"], {}).update(
                    {k: v for k, v in (("name", t.get("name") or t.get("piste:name") or t.get("ref")),
                                       ("piste:difficulty", t.get("piste:difficulty"))) if v})

    def coords(w):
        return [(nodes[n]["lat"], nodes[n]["lon"]) for n in w.get("nodes", []) if n in nodes]

    lifts, pistes, woods, lodging, places = [], [], [], [], []
    for w in ways.values():
        t = w.get("tags", {})
        pts = coords(w)
        if len(pts) < 2:
            continue
        kind = t.get("aerialway") or t.get("disused:aerialway") or t.get("abandoned:aerialway")
        if kind in LIFT_KINDS:
            name = t.get("name") or t.get("ref") or ""
            if excl and excl.search(name):
                continue
            lifts.append({"id": str(w["id"]), "k": kind, "s": "open" if "aerialway" in t else "disused",
                          "n": name, "ll": pts, "cap": t.get("aerialway:capacity"), "occ": t.get("aerialway:occupancy")})
        elif t.get("piste:type") == "downhill":
            ri = rel_info.get(w["id"], {})
            d = t.get("piste:difficulty") or ri.get("piste:difficulty") or "unknown"
            if d not in DIFFS:
                d = "unknown"
            name = t.get("piste:name") or t.get("name") or ri.get("name") or t.get("piste:ref") or t.get("ref") or ""
            area = t.get("area") == "yes" or (w["nodes"][0] == w["nodes"][-1] and len(pts) > 3)
            pistes.append({"id": str(w["id"]), "d": d, "n": name, "ll": pts, "area": area,
                           "night": t.get("piste:lit") == "yes" or t.get("lit") == "yes",
                           "groom": t.get("piste:grooming", "")})
        elif (t.get("natural") == "wood" or t.get("landuse") == "forest") and len(pts) > 2:
            woods.append(pts)

    def centre(e):
        if e["type"] == "node":
            return (e["lat"], e["lon"])
        pts = coords(e) if e["type"] == "way" else []
        return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)) if pts else None

    for e in els:
        t = e.get("tags", {})
        if not t or e["type"] == "relation":
            continue
        if t.get("tourism") in LODGING and t.get("name"):
            c = centre(e)
            if c:
                lodging.append({"n": t["name"], "k": t["tourism"], "ll": c, "stars": t.get("stars"), "web": t.get("website") or t.get("contact:website")})
        elif (t.get("amenity") in ("restaurant", "cafe") or t.get("shop") in ("ski", "sports")) and t.get("name"):
            c = centre(e)
            if c:
                places.append({"n": t["name"], "k": t.get("amenity") or "shop_" + t["shop"], "ll": c})
    peaks = [{"n": e["tags"].get("name", ""), "ele": e["tags"].get("ele"), "ll": (e["lat"], e["lon"])}
             for e in els if e["type"] == "node" and e.get("tags", {}).get("natural") == "peak"]

    # Palandöken (and any other resort) may carry researched names for unnamed ways
    ov_path = ROOT / "overrides" / f"{slug}.json"
    ov = json.loads(ov_path.read_text()) if ov_path.exists() else {"lifts": {}, "pistes": {}}
    for coll, key in ((lifts, "lifts"), (pistes, "pistes")):
        for f in coll:
            o = ov[key].get(f["id"])
            if o and not f["n"]:
                f.update(o)
            elif o and "o" in o and key == "lifts":
                f["o"] = o["o"]

    if not lifts and not pistes:
        print(f"  {slug}: nothing mapped, skipped")
        return None

    # frame: everything skiable plus a margin, at least 2.4 km a side
    lats = [p[0] for f in lifts + pistes for p in f["ll"]]
    lons = [p[1] for f in lifts + pistes for p in f["ll"]]
    lat0 = (min(lats) + max(lats)) / 2
    MY, MX = 111_132.0, 111_320.0 * math.cos(math.radians(lat0))
    margin = 700
    S, N = min(lats) - margin / MY, max(lats) + margin / MY
    W, E = min(lons) - margin / MX, max(lons) + margin / MX
    if (N - S) * MY < 2400:
        c = (N + S) / 2; S, N = c - 1200 / MY, c + 1200 / MY
    if (E - W) * MX < 2400:
        c = (E + W) / 2; W, E = c - 1200 / MX, c + 1200 / MX
    LAT0, LON0 = (S + N) / 2, (W + E) / 2
    width_m, depth_m = (E - W) * MX, (N - S) * MY
    cell = max(16.0, max(width_m, depth_m) / 340)
    COLS, ROWS = int(width_m / cell) + 1, int(depth_m / cell) + 1

    print(f"  {slug}: elevation {width_m:.0f}x{depth_m:.0f} m, grid {COLS}x{ROWS}")
    elev = Elevation(S, N, W, E)
    grid = [[round(elev(N - (N - S) * i / (ROWS - 1), W + (E - W) * j / (COLS - 1))) for j in range(COLS)]
            for i in range(ROWS)]

    inside = lambda p: S <= p[0] <= N and W <= p[1] <= E
    proj = lambda p: [round((p[1] - LON0) * MX, 1), round((LAT0 - p[0]) * MY, 1)]

    def line(f):
        pts = [p for p in f.pop("ll") if inside(p)]
        f["p"] = [proj(p) for p in pts]
        f["e"] = [round(elev(*p)) for p in pts]
        return len(pts) >= 2

    lifts = [f for f in lifts if line(f)]
    pistes = [f for f in pistes if line(f)]
    woods = [[proj(p) for p in w] for w in woods]
    pts_out = []
    for p in peaks:
        if inside(p["ll"]):
            pts_out.append({"k": "peak", "n": p["n"], "ele": p["ele"], "p": proj(p["ll"]), "e": round(elev(*p["ll"]))})
    for h in lodging + places:
        if inside(h["ll"]):
            pts_out.append({"k": h["k"], "n": h["n"], "p": proj(h["ll"]), "e": round(elev(*h["ll"]))})

    # figures
    def length3(f):
        d = 0.0
        for a, b, ea, eb in zip(f["p"], f["p"][1:], f["e"], f["e"][1:]):
            d += math.hypot(math.hypot(b[0] - a[0], b[1] - a[1]), eb - ea)
        return d

    open_lifts = [l for l in lifts if l["s"] == "open"]
    km_by = {}
    for p in pistes:
        if not p["area"]:
            km_by[p["d"]] = km_by.get(p["d"], 0) + length3(p) / 1000
    tops = [max(l["e"]) for l in open_lifts] or [max(p["e"]) for p in pistes]
    bots = [min(l["e"]) for l in open_lifts] or [min(p["e"]) for p in pistes]
    near = sorted(({"iata": a["iata"], "name": a["name"], "km": round(haversine(r["c"], a["ll"]))} for a in aps),
                  key=lambda a: a["km"])[:2]
    named_peaks = sorted((p for p in peaks if p["ele"] and re.match(r"^\d+(\.\d+)?$", p["ele"])),
                         key=lambda p: -float(p["ele"]))
    kinds = {}
    for l in open_lifts:
        kinds[l["k"]] = kinds.get(l["k"], 0) + 1
    summary = {
        "slug": slug, "lifts": len(open_lifts), "lifts_disused": len(lifts) - len(open_lifts), "kinds": kinds,
        "km": round(sum(km_by.values()), 1), "km_by": {k: round(v, 1) for k, v in km_by.items()},
        "pistes": len(pistes), "named_pistes": sorted({p["n"] for p in pistes if p["n"]}),
        "named_lifts": sorted({l["n"] for l in lifts if l["n"]}),
        "top": max(tops), "bottom": min(bots), "vertical": max(tops) - min(bots),
        "peak": {"n": named_peaks[0]["n"], "ele": round(float(named_peaks[0]["ele"]))} if named_peaks else None,
        "airports": near, "ll": [round(LAT0, 4), round(LON0, 4)],
        "lodging": sorted({(h["n"], h["k"], h.get("stars") or "", h.get("web") or "") for h in lodging}),
        "places": sorted({(h["n"], h["k"]) for h in places}),
        "override_source": ov.get("source"),
    }

    d = OUT / slug
    d.mkdir(parents=True, exist_ok=True)
    meta = {"w": round(width_m, 1), "d": round(depth_m, 1), "cols": COLS, "rows": ROWS, "lat": round(LAT0, 4), "lon": round(LON0, 4)}
    with open(d / "terrain.json", "w") as f:
        f.write("[" + json.dumps(meta))
        for row in grid:
            f.write(",\n" + json.dumps(row, separators=(",", ":")))
        f.write("\n]\n")
    recs = ([{"t": "piste", **p} for p in pistes] + [{"t": "lift", **l} for l in lifts]
            + [{"t": "wood", "p": w} for w in woods] + [{"t": "point", **p} for p in pts_out])
    with open(d / "features.json", "w") as f:
        f.write("[\n" + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in recs) + "\n]\n")
    print(f"  {slug}: {len(open_lifts)} lifts, {len(pistes)} pistes, {summary['km']} km, {summary['bottom']}–{summary['top']} m")
    return summary


def main():
    aps = airports()
    only = set(sys.argv[1:])
    sp = ROOT / "data" / "summary.json"
    summary = json.loads(sp.read_text()) if sp.exists() else {}
    for r in RESORTS:
        if only and r["slug"] not in only:
            continue
        s = build(r, aps)
        if s:
            summary[r["slug"]] = s
        else:
            summary.pop(r["slug"], None)
        time.sleep(2)
    sp.write_text(json.dumps(summary, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
