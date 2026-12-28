"""Fetch today's snow depth and 5-day forecast for Turkish ski centres from the
Turkish State Meteorological Service (MGM) and write data/snow.json.

    python3 tools/build_snow.py

Run it before tools/build_site.py, once or twice a day in season. Source:
the JSON services behind https://www.mgm.gov.tr/tahmin/kayakmerkezleri.aspx
"""
import json, sys, urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
API = "https://servis.mgm.gov.tr/web/"
HEAD = {"User-Agent": "turkiye-kayak-haritasi/1.0", "Origin": "https://www.mgm.gov.tr", "Referer": "https://www.mgm.gov.tr/"}

# our resort slug -> MGM ski centre station number (istNo)
SLUG_TO_IST = {
    "bozdag": 19135, "cambasi": 18525, "davraz": 17888, "erciyes": 18149, "nemrut": 18584, "akdag": 19037,
    "kartepe": 94102, "ilgaz": 18904, "kartalkaya": 18174, "saklikent": 18840, "palandoken": 17777,
    "sarikamis": 18196, "yildizdagi": 18672, "denizli": 92022, "merga-butan": 93006, "salda": 90723,
    "konakli": 20104, "ergan": 20105, "abali": 20111, "hesarek": 20112, "keltepe": 20115, "ovacik": 20116,
    "bitlis": 20118, "uludag": 17676,
}
CODES = {"A": "Açık", "AB": "Az bulutlu", "PB": "Parçalı bulutlu", "CB": "Çok bulutlu", "HY": "Hafif yağmurlu",
         "Y": "Yağmurlu", "KY": "Kuvvetli yağmurlu", "KKY": "Karla karışık yağmur", "HKY": "Hafif kar yağışlı",
         "K": "Kar yağışlı", "KYK": "Yoğun kar yağışlı", "HSY": "Hafif sağanak", "SY": "Sağanak", "KSY": "Kuvvetli sağanak",
         "MSY": "Mevzi sağanak", "DY": "Dolu", "GSY": "Gök gürültülü sağanak", "KGSY": "Kuvvetli gök gürültülü sağanak",
         "SIS": "Sisli", "PUS": "Puslu", "DNM": "Dumanlı", "KF": "Toz fırtınası", "R": "Rüzgarlı",
         "GKR": "Güneyli kuvvetli rüzgar", "KKR": "Kuzeyli kuvvetli rüzgar", "SCK": "Sıcak", "SGK": "Soğuk"}


def get(path):
    with urllib.request.urlopen(urllib.request.Request(API + path, headers=HEAD), timeout=60) as r:
        return json.loads(r.read())


def tr_title(s):
    s = s.replace("*", "").replace(" KAYAK MERKEZİ", "").strip()
    out = []
    for w in s.split():
        low = w.replace("I", "ı").replace("İ", "i").lower()
        first = {"i": "İ", "ı": "I"}.get(low[0], low[0].upper())
        out.append(first + low[1:])
    return " ".join(out)


def main():
    centres = get("istasyonlar/kayakMerkezleri")
    depth = {x["istNo"]: x for x in get("sondurumlar/kar")}
    fc = {x["istNo"]: x for x in get("tahminler/kayakMerkezleri")}
    ist_to_slug = {v: k for k, v in SLUG_TO_IST.items()}
    out, seen = [], set()
    for c in centres:
        ist = c["istNo"]
        if ist not in fc:            # duplicate entries without a forecast
            continue
        name = tr_title(c["merkezAd"])
        if name in seen:
            continue
        seen.add(name)
        d = depth.get(c.get("sondurumNo")) or depth.get(ist)
        cm = d["karYukseklik"] if d and d.get("karYukseklik") not in (None, -9999) else None
        f = fc[ist]
        days = []
        for i in range(1, 6):
            lo, hi = f.get(f"enDusukGun{i}"), f.get(f"enYuksekGun{i}")
            days.append({"d": (f.get(f"tarihGun{i}") or "")[:10], "lo": None if lo == -9999 else lo,
                         "hi": None if hi == -9999 else hi, "w": CODES.get(f.get(f"hadiseGun{i}"), "")})
        out.append({"ist": ist, "name": name, "slug": ist_to_slug.get(ist), "cm": cm,
                    "at": d["veriZamani"] if d and cm is not None else None,
                    "station": d["istAd"] if d and cm is not None else None,
                    "il": d.get("il") if d else None, "fc": days})
    res = {"fetched": datetime.now(timezone.utc).isoformat(timespec="minutes"), "centres": out}
    (ROOT / "data" / "snow.json").write_text(json.dumps(res, ensure_ascii=False, indent=1))
    have = sum(1 for x in out if x["cm"] is not None)
    print(f"{len(out)} centres, {have} with snow depth")
    if have == 0:
        sys.exit("no snow depths returned")


if __name__ == "__main__":
    main()
