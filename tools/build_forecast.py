"""Mountain forecast for every resort at its summit and base: data/forecast.json.

Source: MET Norway Locationforecast 2.0 (free, commercial use allowed, CC BY 4.0
with attribution). It corrects the temperature for the altitude we pass, so one
point at the top-lift height and one at the bottom-lift height give the two
forecasts skiers care about. New snow is the precipitation that falls at or
below +0.5 °C, taken as 1 cm per mm (10:1).

Run by the Pages workflow with build_snow.py, twice a day.
"""
import json, sys, time, urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).parent))
from resorts import RESORTS, SITE_URL  # noqa: E402

TR = timezone(timedelta(hours=3))
URL = "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat={:.4f}&lon={:.4f}&altitude={}"
UA = f"kayak-haritasi/1.0 {SITE_URL}"   # MET asks for an identifying User-Agent; the site URL serves as contact


def days(lat, lon, alt):
    req = urllib.request.Request(URL.format(lat, lon, alt), headers={"User-Agent": UA})
    ts = json.loads(urllib.request.urlopen(req, timeout=30).read())["properties"]["timeseries"]
    d = defaultdict(lambda: {"lo": 99, "hi": -99, "sn": 0.0, "w": 0.0, "n": 0})
    covered = set()
    for e in ts:
        t = datetime.fromisoformat(e["time"].replace("Z", "+00:00"))
        day = t.astimezone(TR).date().isoformat()
        x = e["data"]["instant"]["details"]
        g = d[day]; g["n"] += 1
        g["lo"] = min(g["lo"], x["air_temperature"]); g["hi"] = max(g["hi"], x["air_temperature"])
        g["w"] = max(g["w"], x.get("wind_speed", 0) * 3.6)
        # precipitation: hourly while it lasts, then 6-hourly blocks, never counting an hour twice
        for key, hrs in (("next_1_hours", 1), ("next_6_hours", 6)):
            p = e["data"].get(key, {}).get("details", {}).get("precipitation_amount")
            if p is None:
                continue
            span = {t + timedelta(hours=h) for h in range(hrs)}
            if span & covered:
                break
            covered |= span
            if x["air_temperature"] <= 0.5:
                g["sn"] += p
            break
    out = []
    for day in [k for k in sorted(d) if d[k]["n"] >= 6][:3]:   # skip what's left of today once evening comes
        g = d[day]
        out.append({"d": day, "lo": round(g["lo"]), "hi": round(g["hi"]), "sn": round(g["sn"]), "w": round(g["w"])})
    return out


def main():
    summ = json.loads((ROOT / "data" / "summary.json").read_text())
    res = {}
    for r in RESORTS:
        s = summ.get(r["slug"])
        if not s or not s.get("top"):
            continue
        lat, lon = s["ll"]
        try:
            res[r["slug"]] = {"top": [s["top"], days(lat, lon, s["top"])], "base": [s["bottom"], days(lat, lon, s["bottom"])]}
        except Exception as e:  # one resort failing shouldn't sink the rest
            print(f"{r['slug']}: {e}")
        time.sleep(.3)
    (ROOT / "data" / "forecast.json").write_text(json.dumps(
        {"fetched": datetime.now(timezone.utc).isoformat(timespec="minutes"), "r": res}, ensure_ascii=False, separators=(",", ":")))
    print(f"forecast for {len(res)} resorts")


if __name__ == "__main__":
    main()
