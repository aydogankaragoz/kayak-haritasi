"""Generate the static site in site/ from data/summary.json, data/snow.json and site/data/.

    python3 tools/build_site.py

Writes site/index.html (Turkey map and resort list), site/<slug>/index.html
(3D page per resort), site/sitemap.xml and site/robots.txt.
"""
import html, json, math, sys, urllib.parse
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from resorts import RESORTS, SITE_URL, SITE_NAME, BOOKING_AID, GOATCOUNTER, GOOGLE_SITE_VERIFICATION  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / "site"
SUM = json.loads((ROOT / "data" / "summary.json").read_text())
_snow_path = ROOT / "data" / "snow.json"
SNOW = json.loads(_snow_path.read_text()) if _snow_path.exists() else {"fetched": None, "centres": []}
SNOW_BY = {c["slug"]: c for c in SNOW["centres"] if c.get("slug")}
MGM = '<a href="https://www.mgm.gov.tr/tahmin/kayakmerkezleri.aspx">Meteoroloji Genel Müdürlüğü</a>'
AYLAR = "Ocak Şubat Mart Nisan Mayıs Haziran Temmuz Ağustos Eylül Ekim Kasım Aralık".split()
GUN = "Pzt Sal Çar Per Cum Cmt Paz".split()
E = lambda s: html.escape(str(s), quote=True)
THREE = ('<script defer src="https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js"></script>\n'
         '<script defer src="https://cdn.jsdelivr.net/npm/three@0.147.0/examples/js/controls/OrbitControls.js"></script>')
_FONT_CSS = "https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Barlow:wght@400;500;600&display=swap"
# Fonts load without blocking the first paint; text shows in the fallback face until they arrive.
FONTS = ('<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>'
         f'<link rel="preload" as="style" href="{_FONT_CSS}" onload="this.onload=null;this.rel=\'stylesheet\'">'
         f'<noscript><link rel="stylesheet" href="{_FONT_CSS}"></noscript>')
# Opened straight from disk (file://), a folder link shows a directory listing:
# point such links at the folder's index.html instead.
FILEFIX = ("<script>if(location.protocol==='file:')for(const a of document.querySelectorAll('a[href]')){"
           "const h=a.getAttribute('href');if(!/^[a-z]+:|^#/.test(h)&&/\\/$|^\\.\\.?$/.test(h.split('#')[0]))"
           "a.setAttribute('href',h.replace(/^([^#]*?)\\/?(#|$)/,'$1/index.html$2'))}</script>\n")
DIFF = [("novice", "Yeşil", "#2e9d4a"), ("easy", "Mavi", "#1f6fe0"), ("intermediate", "Kırmızı", "#e0262d"),
        ("advanced", "Siyah", "#151a22"), ("expert", "Çift siyah", "#151a22"), ("extreme", "Ekstrem", "#151a22"),
        ("freeride", "Freeride", "#f07c00"), ("unknown", "Belirtilmemiş", "#7d8796")]
DCOL = {k: c for k, _, c in DIFF}
DNAME = {k: n for k, n, _ in DIFF}
LIFT = {"cable_car": "Teleferik", "gondola": "Gondol", "mixed_lift": "Karma lift", "chair_lift": "Telesiyej", "drag_lift": "Teleski",
        "t-bar": "Teleski (T-bar)", "j-bar": "Teleski (J-bar)", "platter": "Teleski", "rope_tow": "İp lift", "magic_carpet": "Yürüyen bant"}
LODGE = {"hotel": "Otel", "chalet": "Dağ evi", "guest_house": "Pansiyon / konukevi", "apartment": "Apart", "hostel": "Hostel",
         "alpine_hut": "Dağ kulübesi", "motel": "Motel"}


def tr_time(iso):
    """UTC ISO time -> '23 Aralık 15:59' in Turkey time (UTC+3)."""
    from datetime import datetime, timedelta
    t = datetime.fromisoformat(iso.replace("Z", "+00:00")) + timedelta(hours=3)
    return f"{t.day} {AYLAR[t.month - 1]} {t:%H:%M}"


def day_name(d):
    y, m, dd = map(int, d.split("-"))
    return GUN[date(y, m, dd).weekday()]


def deg(v):
    return "–" if v is None else f"{v}°".replace("-", "−")


def tr_date(iso):
    from datetime import datetime, timedelta
    return datetime.fromisoformat(iso.replace("Z", "+00:00")) + timedelta(hours=3)


def age_days(iso):
    """Whole days between an MGM reading (UTC) and today in Turkey."""
    return (date.today() - tr_date(iso).date()).days


def age_note(iso):
    d = age_days(iso)
    return "" if d <= 1 else f'<strong class="old">{d} gün önceki ölçüm</strong>'


def upcoming(fc):
    """Forecast days from today on; MGM keeps past days in the list until the next update."""
    today = date.today().isoformat()
    return [f for f in fc if f["d"] and f["d"][:10] >= today]


def snow_block(c):
    if not c:
        return ""
    if c["cm"] is not None:
        head = (f'<div class="cm"><b>{c["cm"]} cm</b><span>kar kalınlığı<br>MGM ölçümü, {E(tr_time(c["at"]))}'
                f'{"<br>" + age_note(c["at"]) if age_note(c["at"]) else ""}</span></div>')
    else:
        head = '<div class="cm"><b>–</b><span>MGM bu merkez için<br>güncel ölçüm yayımlamadı</span></div>'
    days = "".join(f'<div><b>{day_name(f["d"])}</b><span>{E(f["w"])}</span><em>{deg(f["lo"])} / {deg(f["hi"])}</em></div>' for f in upcoming(c["fc"])[:5])
    if not days:
        return f'<section class="snow" aria-label="Kar ve hava">{head}</section>'
    return f'<section class="snow" aria-label="Kar ve hava">{head}<div class="fc">{days}</div></section>'


FC = json.loads((ROOT / "data" / "forecast.json").read_text()) if (ROOT / "data" / "forecast.json").exists() else {"r": {}}


def mountain_block(slug):
    """Summit and base forecast for the next three days (tools/build_forecast.py, MET Norway)."""
    f = FC["r"].get(slug)
    if not f:
        return ""
    top, base = f["top"], f["base"]
    head = "".join(f'<th scope="col">{day_name(x["d"])}</th>' for x in top[1])

    def cells(days):
        out = []
        for x in days:
            sn = f'<span class="s">{x["sn"]} cm kar</span>' if x["sn"] >= 1 else '<span class="s none">kar yok</span>'
            w = f'<span class="w{" hi" if x["w"] >= 45 else ""}">rüzgâr {x["w"]} km/sa</span>' if x["w"] >= 25 else ""
            out.append(f'<td><span class="t">{deg(x["lo"])} / {deg(x["hi"])}</span>{sn}{w}</td>')
        return "".join(out)
    windy = any(x["w"] >= 45 for x in top[1])
    return (f'<section class="mtn" aria-labelledby="mtnh"><h2 id="mtnh">Zirve ve etek tahmini</h2>'
            f'<table><thead><tr><td></td>{head}</tr></thead><tbody>'
            f'<tr><th scope="row">Zirve<small>{nf(top[0])} m</small></th>{cells(top[1])}</tr>'
            f'<tr><th scope="row">Etek<small>{nf(base[0])} m</small></th>{cells(base[1])}</tr></tbody></table>'
            + ('<p class="warn">Zirvede kuvvetli rüzgâr bekleniyor; üst liftler kapanabilir.</p>' if windy else '')
            + f'<p class="src">Yeni kar ve sıcaklık tahmini: MET Norway, {E(tr_time(FC["fetched"]))}</p></section>')


def snow_alarm():
    """The resorts with the most new snow forecast for the next three days, at the summit."""
    tot = sorted(((sum(x["sn"] for x in v["top"][1]), k) for k, v in FC["r"].items() if k in SUM), reverse=True)
    tot = [(cm, k) for cm, k in tot if cm >= 5][:3]
    if not tot:
        return ""
    names = {r["slug"]: r["name"] for r in RESORTS}
    items = ", ".join(f'<a href="{k}/">{E(names[k])}</a> {cm} cm' for cm, k in tot)
    return f'<p class="teaser alarm"><b>Kar alarmı:</b> önümüzdeki 3 günde en çok yeni kar {items}.</p>'


def nf(x, d=0):
    s = f"{x:,.{d}f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return s


THEME = r"""<script>
// light/dark: follows the system until the visitor picks one; the choice is kept in this browser
{const d=document.documentElement,k='tema';let t=null;try{t=localStorage.getItem(k)}catch(e){}
if(t)d.dataset.theme=t;
const dark=()=>d.dataset.theme?d.dataset.theme==='dark':matchMedia('(prefers-color-scheme: dark)').matches;
const MOON='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" fill="currentColor"/></svg>',
SUN='<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4.5" fill="currentColor"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
addEventListener('DOMContentLoaded',()=>{const b=document.createElement('button');b.type='button';b.id='theme';
const paint=()=>{const on=dark();b.innerHTML=on?SUN:MOON;b.setAttribute('aria-label',on?'Açık temaya geç':'Koyu temaya geç');b.title=b.getAttribute('aria-label')};
b.onclick=()=>{const t=dark()?'light':'dark';d.dataset.theme=t;try{localStorage.setItem(k,t)}catch(e){}paint();dispatchEvent(new Event('temachange'))};
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>{paint();dispatchEvent(new Event('temachange'))});
paint();(document.getElementById('panel')||document.querySelector('header.top')||document.body).appendChild(b)})}
</script>"""


def og_image(canonical):
    """Share picture for a page: its own og/<slug>.jpg, else the home picture."""
    slug = canonical[len(SITE_URL):].strip("/")
    name = slug if slug and (SITE / "og" / f"{slug}.jpg").exists() else "home"
    return f"{SITE_URL}/og/{name}.jpg"


def tracking():
    out = ""
    if GOOGLE_SITE_VERIFICATION:
        out += f'<meta name="google-site-verification" content="{E(GOOGLE_SITE_VERIFICATION)}">\n'
    if GOATCOUNTER:  # cookieless, no consent banner needed
        out += f'<script data-goatcounter="https://{E(GOATCOUNTER)}.goatcounter.com/count" async src="//gc.zgo.at/count.js"></script>\n'
    return out


def head(title, desc, canonical, extra=""):
    img = og_image(canonical)
    return f"""<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{E(title)}</title>
<meta name="claude:search" content="{E(desc)}">
<meta name="description" content="{E(desc)}">
<link rel="canonical" href="{E(canonical)}">
<meta property="og:type" content="website"><meta property="og:title" content="{E(title)}">
<meta property="og:description" content="{E(desc)}"><meta property="og:url" content="{E(canonical)}"><meta property="og:locale" content="tr_TR"><meta property="og:site_name" content="{E(SITE_NAME)}">
<meta property="og:image" content="{img}"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="{E(title)}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:image" content="{img}">
{tracking()}<meta name="theme-color" content="#123c8c" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0d2350" media="(prefers-color-scheme: dark)">
{THEME}
<link rel="icon" href="{'../' if canonical.rstrip('/') != SITE_URL else ''}assets/favicon.svg" type="image/svg+xml">
{FONTS}
{extra}"""


def booking(name, il):
    q = {"ss": f"{name}, {il}"}
    if BOOKING_AID:
        q["aid"] = BOOKING_AID
    return "https://www.booking.com/searchresults.tr.html?" + urllib.parse.urlencode(q)


def dist(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (*a, *b))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 6371 * 2 * math.asin(math.sqrt(h))


def piste_label(n):
    import re
    return f"Pist {n}" if re.match(r"^\d+\s?[a-zç]?$", n, re.I) else n


def resort_page(r, s, all_r):
    slug, il = r["slug"], r["il"]
    feats = json.loads((SITE / "data" / slug / "features.json").read_text())
    lifts = [f for f in feats if f["t"] == "lift"]
    pistes = [f for f in feats if f["t"] == "piste"]

    def l3(f):
        return sum(math.hypot(math.hypot(b[0] - a[0], b[1] - a[1]), eb - ea)
                   for a, b, ea, eb in zip(f["p"], f["p"][1:], f["e"], f["e"][1:]))

    ap = s["airports"][0] if s["airports"] else None
    mapped = (f"OpenStreetMap'te {s['lifts']} lift ve yaklaşık {nf(s['km'], 1)} km pist haritalanmış" if s["km"]
              else f"OpenStreetMap'te {s['lifts']} lift haritalanmış, pistleri henüz çizilmemiş")
    intro = (f"{r['full']}, {il} ilinde {nf(s['bottom'])} ile {nf(s['top'])} metre arasında. " + mapped
             + (f"; en yakın havalimanı {ap['name']} ({ap['iata']}), kuş uçuşu {ap['km']} km." if ap else "."))
    desc = (f"{r['full']} 3D pist haritası: {s['lifts']} lift"
            + (f", {nf(s['km'], 1)} km pist" if s["km"] else "")
            + f", {nf(s['bottom'])}–{nf(s['top'])} m. Güncel kar kalınlığı ve 5 günlük hava tahmini, pist ve lift isimleri, oteller ve ulaşım. Gerçek arazi üzerinde döndürülebilir harita.")
    title = f"{r['name']} Kar Kalınlığı ve 3D Pist Haritası – Liftler, Pistler, Oteller"

    figs = [(f"{nf(s['top'])} m", "en yüksek lift"), (f"{nf(s['vertical'])} m", "lift dikeyi"),
            (str(s["lifts"]), "lift" + (f", {s['lifts_disused']} kullanım dışı" if s["lifts_disused"] else "")),
            (f"{nf(s['km'], 1)} km" if s["km"] else "–", "haritalanmış pist")]
    figs_html = "".join(f"<div><b>{E(a)}</b><span>{E(b)}</span></div>" for a, b in figs)
    mx = max(s["km_by"].values() or [1])
    bars = "".join(
        f'<div class="bar"><span>{n}</span><i style="width:{s["km_by"][k] / mx * 100:.0f}%;background:{c}"></i><em>{nf(s["km_by"][k], 1)} km</em></div>'
        for k, n, c in DIFF if s["km_by"].get(k)) or '<p class="muted">Bu merkezin pistleri OpenStreetMap\'te henüz çizilmemiş.</p>'

    lifts_sorted = sorted(lifts, key=lambda l: (l["s"] != "open", -max(l["e"])))
    lift_html = "".join(
        f'<button type="button" data-id="{E(l["id"])}"><span>{E(l["n"] or LIFT.get(l["k"], "Lift"))}</span><span>{nf(l3(l) / 1000, 1)} km</span>'
        f'<small>{E(LIFT.get(l["k"], "Lift"))}{" (kullanım dışı)" if l["s"] != "open" else ""} · {nf(min(l["e"]))} → {nf(max(l["e"]))} m</small></button>'
        for l in lifts_sorted)

    groups = {}
    for p in pistes:
        if p["n"]:
            g = groups.setdefault(p["n"], {"len": 0, "d": p["d"], "best": 0})
            L = l3(p)
            g["len"] += L
            if L > g["best"]:
                g["best"], g["d"] = L, p["d"]
    order = {k: i for i, (k, _, _) in enumerate(DIFF)}
    piste_html = "".join(
        f'<button type="button" class="chip" data-name="{E(n)}"><i style="background:{DCOL[g["d"]]}" aria-hidden="true"></i>{E(piste_label(n))}<span class="sr">, {DNAME[g["d"]].lower()} pist</span><em>{nf(g["len"] / 1000, 1)} km</em></button>'
        for n, g in sorted(groups.items(), key=lambda kv: (order[kv[1]["d"]], kv[0])))
    if not piste_html:
        piste_html = '<p class="muted">OpenStreetMap\'te isimli pist yok. Haritaya isim ekleyerek katkıda bulunabilirsiniz.</p>'

    ll = s["ll"]
    getthere = "".join(f"<li><b>{E(a['name'])}</b> ({E(a['iata'])}) · kuş uçuşu {a['km']} km</li>" for a in s["airports"])
    maps = f"https://www.google.com/maps/dir/?api=1&destination={ll[0]},{ll[1]}"
    lodging = s["lodging"]
    lodge_html = "".join(
        f'<li><span><b>{E(n)}</b><small>{E(LODGE.get(k, "Konaklama"))}{" · " + "★" * int(st) if str(st).isdigit() else ""}</small></span>'
        f'<span class="links"><a href="{E(booking(n, il))}" rel="{"sponsored " if BOOKING_AID else ""}nofollow noopener" target="_blank">Fiyatlar</a>'
        + (f'<a href="{E(w)}" rel="nofollow noopener" target="_blank">Web sitesi</a>' if w else "") + "</span></li>"
        for n, k, st, w in lodging[:20]) or '<li class="muted">Yakında haritalanmış konaklama yok.</li>'
    near = sorted((x for x in all_r if x["slug"] != slug and x["slug"] in SUM), key=lambda x: dist(r["c"], x["c"]))[:4]
    near_html = "".join(f'<li><a href="../{x["slug"]}/">{E(x["name"])}</a> <small>{E(x["il"])} · {round(dist(r["c"], x["c"]))} km</small></li>' for x in near)
    src = f"<br>İsim eşleştirmeleri: {E(s['override_source'])}." if s.get("override_source") else ""

    ld = {"@context": "https://schema.org", "@type": "SkiResort", "name": r["full"], "url": f"{SITE_URL}/{slug}/",
          "address": {"@type": "PostalAddress", "addressRegion": il, "addressCountry": "TR"},
          "geo": {"@type": "GeoCoordinates", "latitude": ll[0], "longitude": ll[1]}}
    cfg = {"slug": slug, "lat": ll[0], "lon": ll[1], "name": r["name"]}
    return head(title, desc, f"{SITE_URL}/{slug}/", f"""<link rel="stylesheet" href="../assets/style.css">
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
</head>
<body class="viewer">
<a class="skip" href="#panel">Bilgilere geç</a>
<main>
<div id="scene" role="img" aria-label="{E(r['name'])} pist haritası, gerçek arazi üzerinde 3D. Liftler ve pistler yan paneldeki listelerde."></div>
<div id="labels" aria-hidden="true"></div>
<div id="load"><p>{E(r['name'])} 3D<br><span id="loadmsg">Arazi yükleniyor…</span></p></div>
<div id="tip" aria-hidden="true"></div>
<aside id="panel" tabindex="-1" aria-label="{E(r['name'])} bilgileri">
  <button id="sheet" type="button" aria-expanded="true" aria-controls="panel">Haritayı büyüt</button>
  <nav class="crumb" aria-label="Konum"><a href="../">{E(SITE_NAME)}</a> · {E(r['bolge'])} · <a href="../kar-kalinligi/">Kar kalınlıkları</a></nav>
  <h1>{E(r['name'])}</h1>
  <p class="sub">{E(intro)}</p>
  <p class="how"><span class="d">Sürükleyerek kaydırın, sağ tık ya da Ctrl ile sürükleyerek döndürün; tekerlekle imlecin olduğu yere yakınlaşın. Bir piste veya lifte tıklayın.</span><span class="t">Tek parmakla kaydırın, iki parmakla yakınlaşın ve döndürün. Bir piste veya lifte dokunun.</span></p>
  <div class="figs">{figs_html}</div>
  {snow_block(SNOW_BY.get(slug))}
  {mountain_block(slug)}
  <h2>Zorluğa göre pistler</h2>
  {bars}
  <div class="key" aria-label="Haritadaki etiketler"><span class="lf">Lift</span><span class="ps novice">Yeşil</span><span class="ps easy">Mavi</span><span class="ps intermediate">Kırmızı</span><span class="ps advanced">Siyah</span><span class="ht">Otel</span></div>
  <h2>Görünüm</h2>
  <div class="row">
    <button id="v-below" type="button">Aşağıdan</button>
    <button id="v-summit" type="button">Zirveden</button>
    <button id="v-map" type="button">Harita</button>
    <button id="v-ride" type="button">Liftle çık</button>
    <button id="v-me" type="button">Konumum</button>
    <button id="v-tr" type="button">Türkiye'ye uzaklaş</button>
  </div>
  <details>
  <summary><h2>Işık ve ölçek</h2></summary>
  <div class="rng"><span id="sunlbl">Güneş</span><input id="time" type="range" min="6" max="19" step="0.25" value="13" aria-labelledby="sunlbl"><output id="timeo">13:00</output></div>
  <div class="rng"><span id="exlbl">Dağları abart</span><input id="ex" type="range" min="1" max="2.5" step="0.1" value="1.4" aria-labelledby="exlbl"><output id="exo">1,4</output></div>
  <div class="row">
    <label><input id="lab" type="checkbox" checked> Etiketler</label>
    <label><input id="snow" type="checkbox" checked> Kar yağışı</label>
    <label><input id="spin" type="checkbox"> Yavaş dönüş</label>
  </div>
  </details>
  <details>
  <summary><h2>Liftler <small>{len(lifts)}</small></h2></summary>
  <div id="lifts" class="list">{lift_html}</div>
  </details>
  <details>
  <summary><h2>Pistler <small>{len(groups)}</small></h2></summary>
  <div class="chips">{piste_html}</div>
  </details>
  <h2>Nasıl gidilir</h2>
  <ul class="plain">{getthere}</ul>
  <p><a class="btn" href="{E(maps)}" target="_blank" rel="noopener">Google Haritalar'da yol tarifi</a></p>
  <details>
  <summary><h2>Konaklama <small>{min(len(lodging), 20)}</small></h2></summary>
  <ul class="lodge">{lodge_html}</ul>
  </details>
  <h2>Yakındaki merkezler</h2>
  <ul class="plain">{near_html}</ul>
  <p class="foot">Pistler, liftler ve yerler © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap katkıcıları</a> (ODbL). Kar kalınlığı ve hava tahmini: {MGM}. Yükselti: AWS Terrain Tiles (Mapzen Terrarium), yaklaşık 20 m çözünürlük.{' Ağaçlar: ESA WorldCover 2021 (CC BY 4.0), Sentinel uydu verisinden 10 m çözünürlükte orman örtüsü.' if (SITE / 'data' / r['slug'] / 'trees.json').exists() else ''}{src} Bağımsız bir haritadır; kayak merkezi işletmesiyle bağlantısı yoktur. Lift ve pistlerin açık olup olmadığını işletmeden kontrol edin.{" Otel linkleri ortaklık linkidir." if BOOKING_AID else ""}</p>
</aside>
<div id="info" style="display:none" role="region" aria-live="polite" aria-labelledby="infot"><button id="infox" type="button" aria-label="Seçimi kapat">×</button><h2 id="infot"></h2><dl id="infod"></dl></div>
<div id="mapctl"><button type="button" id="compass" aria-label="Haritayı kuzeye çevir" title="Kuzeye çevir"><svg viewBox="-18 -18 36 36" id="needle" aria-hidden="true"><path d="M0-15 6 2H-6Z" fill="#d6246e"/><path d="M0 15 6 2H-6Z" fill="#8a96a8"/></svg></button><span class="zoom"><button type="button" id="zin" aria-label="Yakınlaştır" title="Yakınlaştır">+</button><button type="button" id="zout" aria-label="Uzaklaştır" title="Uzaklaştır">−</button></span></div>
<button id="ride" type="button">Yolculuğu durdur</button>
</main>
<script id="cfg" type="application/json">{json.dumps(cfg)}</script>
{THREE}
<script defer src="../assets/viewer.js"></script>
</body>
</html>
""")


# ---------------- Turkey outline from world-atlas TopoJSON ----------------
def turkey_path():
    topo = json.loads((ROOT / "data" / "countries-50m.json").read_text())
    sc, tr = topo["transform"]["scale"], topo["transform"]["translate"]
    arcs = []
    for a in topo["arcs"]:
        x = y = 0
        pts = []
        for dx, dy in a:
            x += dx; y += dy
            pts.append((x * sc[0] + tr[0], y * sc[1] + tr[1]))
        arcs.append(pts)
    geom = next(g for g in topo["objects"]["countries"]["geometries"] if g.get("id") == "792")
    polys = geom["arcs"] if geom["type"] == "MultiPolygon" else [geom["arcs"]]
    rings = []
    for poly in polys:
        for ring in poly:
            pts = []
            for i in ring:
                seg = arcs[i] if i >= 0 else arcs[~i][::-1]
                pts.extend(seg[1:] if pts else seg)
            rings.append(pts)
    return rings


def home(all_r):
    live = [r for r in all_r if r["slug"] in SUM]

    mx = max(SUM[r["slug"]]["km"] for r in live) or 1
    regions = sorted({r["bolge"] for r in live})
    rows = []
    for r in sorted(live, key=lambda r: -SUM[r["slug"]]["km"]):
        s = SUM[r["slug"]]
        ap = s["airports"][0] if s["airports"] else None
        segs = "".join(f'<i style="width:{v / mx * 100:.1f}%;background:{DCOL[k]}"></i>' for k, _, _ in DIFF for kk, v in s["km_by"].items() if kk == k)
        sc = SNOW_BY.get(r["slug"]) or {}
        cm = sc.get("cm")
        rows.append(
            f'<a class="res" href="{r["slug"]}/" data-r="{E(r["bolge"])}" data-snow="{cm if cm is not None else -1}" data-km="{s["km"]}" data-top="{s["top"]}" data-lifts="{s["lifts"]}" data-ap="{ap["km"] if ap else 999}" data-q="{E((r["full"] + " " + r["il"] + " " + r["bolge"]).lower())}">'
            f'<span class="nm"><b>{E(r["name"])}</b><small>{E(r["il"])} · {E(r["bolge"])}</small></span>'
            f'<span class="kb"><span class="stack">{segs}</span><em>{nf(s["km"], 1) + " km" if s["km"] else "pist verisi yok"}</em></span>'
            f'<span class="fx"><span class="sn">{f"<b>{cm}</b> cm kar" if cm is not None else "kar verisi yok"}</span><span><b>{s["lifts"]}</b> lift</span><span><b>{nf(s["top"])}</b> m</span><span><b>{nf(s["vertical"])}</b> m dikey</span></span>'
            f'<small class="ap">{E(ap["iata"]) + " havalimanı " + str(ap["km"]) + " km" if ap else ""}</small></a>')
    total_km = sum(SUM[r["slug"]]["km"] for r in live)
    total_l = sum(SUM[r["slug"]]["lifts"] for r in live)
    chips = '<button type="button" class="on" data-f="">Tümü</button>' + "".join(f'<button type="button" data-f="{E(g)}">{E(g)}</button>' for g in regions)
    legend = "".join(f'<span><i style="background:{c}"></i>{n}</span>' for k, n, c in DIFF[:4] + DIFF[-1:])
    desc = (f"Türkiye'deki {len(live)} kayak merkezinin güncel kar kalınlığı ve gerçek arazi üzerinde 3D pist haritaları: Uludağ, Erciyes, Palandöken, Kartalkaya, Sarıkamış ve diğerleri. "
            "Pistler, liftler, oteller ve ulaşım tek yerde.")
    ld = {"@context": "https://schema.org", "@type": "ItemList", "name": "Türkiye kayak merkezleri",
          "itemListElement": [{"@type": "ListItem", "position": i + 1, "url": f"{SITE_URL}/{r['slug']}/", "name": r["full"]}
                              for i, r in enumerate(sorted(live, key=lambda r: -SUM[r["slug"]]["km"]))]}
    return head(f"{SITE_NAME} – Kar Kalınlıkları ve 3D Pist Haritaları", desc, f"{SITE_URL}/", f"""<link rel="stylesheet" href="assets/style.css">
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
</head>
<body class="home">
<a class="skip" href="#rows">Merkez listesine geç</a>
<header class="band top">
  <h1>{E(SITE_NAME)}</h1>
  <p>Türkiye'deki {len(live)} kayak merkezi, gerçek arazi üzerinde 3D: {total_l} lift ve yaklaşık {nf(total_km)} km haritalanmış pist. Bir merkeze tıklayın, pistleri ve liftleri dağın üzerinde görün.</p>
  {snow_teaser()}
  {snow_alarm()}
  <p class="ctas"><a class="btn fly" href="palandoken/#turkiye">Tüm merkezleri 3D Türkiye haritasında gez</a>
  <button type="button" id="locate" class="btn ghost">Konumuma göre öner</button></p>
</header>
<main>
<section id="near" class="band near" hidden aria-live="polite" aria-label="Konumunuza göre öneriler"></section>
<section class="band reslist">
  <div class="tools">
    <input id="q" type="search" placeholder="Merkez, il veya bölge ara" aria-label="Merkez ara" autocomplete="off">
    <select id="sort" aria-label="Sırala"><option value="km">Pist uzunluğuna göre</option><option value="snow">Kar kalınlığına göre</option><option value="top">Yüksekliğe göre</option><option value="lifts">Lift sayısına göre</option><option value="ap">Havalimanına yakınlığa göre</option></select>
  </div>
  <div class="chiprow" id="reg">{chips}</div>
  <div class="legend">{legend}</div>
  <div id="rows">{"".join(rows)}</div>
  <p id="none" class="muted" hidden>Aramanızla eşleşen merkez yok. Başka bir il ya da bölge adı deneyin veya “Tümü”nü seçin.</p>
</section>
</main>
<footer class="band foot">
  <p>Veriler: pistler, liftler, oteller © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap katkıcıları</a> (ODbL); kar kalınlığı ve tahmin {MGM}; yükselti AWS Terrain Tiles. Pist uzunlukları OpenStreetMap'te çizilen çizgilerden hesaplanır ve resmî rakamlardan farklı olabilir. Bağımsız bir sitedir; kayak merkezi işletmeleriyle bağlantısı yoktur. Son güncelleme: {date.today().strftime('%d.%m.%Y')}.</p>
</footer>
<script defer src="assets/konum.js"></script>
<script>
{{
const $ = id => document.getElementById(id);
const rows = [...document.querySelectorAll('.res')];
let reg = '';
function apply() {{
  const q = $('q').value.trim().toLocaleLowerCase('tr'), k = $('sort').value;
  const asc = k === 'ap';
  rows.sort((a, b) => asc ? a.dataset[k] - b.dataset[k] : b.dataset[k] - a.dataset[k]).forEach(r => $('rows').appendChild(r));
  let n = 0;
  for (const r of rows) {{ const ok = (!reg || r.dataset.r === reg) && (!q || r.dataset.q.includes(q)); r.hidden = !ok; n += ok; }}
  $('none').hidden = n > 0;
}}
$('q').addEventListener('input', apply);
$('sort').addEventListener('change', apply);
$('reg').addEventListener('click', e => {{
  const b = e.target.closest('button'); if (!b) return;
  reg = b.dataset.f; document.querySelectorAll('#reg button').forEach(x => x.classList.toggle('on', x === b)); apply();
}});
}}
</script>
<script type="module">const h=self.claude?.hot,$=i=>document.getElementById(i),v=e=>/checkbox|radio/.test(e.type)?e.checked:e.value,was={{}},t={{}},L=new Promise(r=>addEventListener('DOMContentLoaded',r)).then(()=>document.querySelectorAll('input,textarea,select').forEach(e=>{{if(/^[cr]|-o/.test(e.type)||!/[^a-z](file|select-m.*|pass(wd|words?|code|phrase|port)?|pwd|[a-z]*(secret|token)|(api|private)[\\W_]*keys?|cc(n.*)?|(credit|debit)?card(n.*)?|cv[vc]|security[\\W_]*(code|num.*)|ssn|iban|pin(code)?|t?otp|(account|routing)[\\W_]*n(um(ber)?|o)|one-time)[^a-z]/i.test(['',e.type,e.id,e.name,e.autocomplete,e.ariaLabel,e.placeholder,e.labels?.[0]?.textContent,''].join().replace(/[A-Z]+/g,c=>' '+c)))was[e.id]=v(e)}}));let n=0;for(const x of['keydown','pointerdown'])addEventListener(x,e=>e.isTrusted&&(n=0),true);addEventListener('input',e=>{{t[e.target.id]=1;h?.snapshot(()=>({{_:Object.keys(t).filter(i=>i in was&&$(i)).map(i=>[i,was[i],v($(i))]),n:n+1}}))}},true);h?.ready(async d=>{{await L;if((n=d.n|0)<9)d._?.forEach(([i,a,b])=>{{const e=$(i),c=e&&v(e);if(e&&was[i]===a&&c!==b)if(b===!!b)e.click();else if(e.value=b,e.value!==b)e.value=c;else for(const x of['input','change'])e.dispatchEvent(new Event(x,{{bubbles:true}}))}})}})</script>
</body>
</html>
""")


def snow_teaser():
    have = sorted((c for c in SNOW["centres"] if c["cm"] is not None), key=lambda c: -c["cm"])
    if not have:
        return ""
    top = ", ".join(f"{E(c['name'])} {c['cm']} cm" for c in have[:3])
    newest = max(c["at"] for c in have[:3])
    when = "Bugün" if age_days(newest) == 0 else f"{tr_date(newest).day} {AYLAR[tr_date(newest).month - 1]} ölçümüyle"
    return f'<p class="teaser">{when} en çok kar: {top}. <a href="kar-kalinligi/">Tüm kar kalınlıkları</a></p>'


def snow_page():
    cs = SNOW["centres"]
    have = sorted((c for c in cs if c["cm"] is not None), key=lambda c: -c["cm"])
    none = sorted((c for c in cs if c["cm"] is None), key=lambda c: c["name"])
    mx = max([c["cm"] for c in have] or [1])
    when = tr_time(SNOW["fetched"]) if SNOW["fetched"] else ""
    slugs = {r["slug"] for r in RESORTS if r["slug"] in SUM}

    def row(c):
        nm = f'<a href="../{c["slug"]}/">{E(c["name"])}</a>' if c["slug"] in slugs else E(c["name"])
        fc = " · ".join(f'{day_name(f["d"])} {E(f["w"].lower())} {deg(f["lo"])}/{deg(f["hi"])}' for f in upcoming(c["fc"])[:3])
        bar = f'<span class="stack"><i style="width:{c["cm"] / mx * 100:.1f}%;background:#1f6fe0"></i></span>' if c["cm"] is not None else '<span class="stack"></span>'
        val = f'{c["cm"]} cm' if c["cm"] is not None else "ölçüm yok"
        meta = ", ".join(x for x in [c.get("il") or "", f"ölçüm {tr_time(c['at'])}" if c.get("at") else ""] if x)
        old = age_note(c["at"]) if c.get("at") and c["cm"] is not None else ""
        return (f'<div class="res snowrow"><span class="nm"><b>{nm}</b><small>{E(meta)}</small>{old}</span>'
                f'<span class="kb">{bar}<em>{val}</em></span><small class="ap">{fc}</small></div>')
    desc = ("Türkiye'deki kayak merkezlerinde bugünkü kar kalınlığı: " + ", ".join(f"{c['name']} {c['cm']} cm" for c in have[:6])
            + ". Meteoroloji Genel Müdürlüğü ölçümleri ve 5 günlük tahmin.")
    return head(f"Kayak Merkezleri Kar Kalınlığı Bugün – {SITE_NAME}", desc, f"{SITE_URL}/kar-kalinligi/", """<link rel="stylesheet" href="../assets/style.css">
</head>
<body class="home">""") + f"""
<header class="band top">
  <nav class="crumb"><a href="../">{E(SITE_NAME)}</a></nav>
  <h1>Kayak merkezlerinde kar kalınlığı</h1>
  <p>{len(have)} merkezde ölçüm var; en çok kar {E(have[0]['name']) + ' ' + str(have[0]['cm']) + ' cm' if have else '–'}. Meteoroloji Genel Müdürlüğü ölçümleri, {E(when)} itibarıyla. Satıra tıklayınca merkezin 3D pist haritası açılır.</p>
</header>
<main class="band reslist">
  <div id="rows">{"".join(row(c) for c in have + none)}</div>
</main>
<footer class="band foot"><p>Kar kalınlığı ve hava tahmini: {MGM} (mgm.gov.tr). Değerler MGM'nin kayak merkezleri için yayımladığı istasyon ölçümleridir; bazı merkezlerde ölçüm yakındaki bir istasyondan gelir. Pist ve lift durumu için işletmeye danışın.</p></footer>
</body>
</html>
"""


def _ver(name):
    import hashlib
    return hashlib.sha1((SITE / "assets" / name).read_bytes()).hexdigest()[:8]


def page(p, text):
    # content hash on asset URLs, so a new deploy is never mixed with a cached stylesheet or viewer
    for name in ("style.css", "viewer.js", "konum.js"):
        text = text.replace(f'assets/{name}"', f'assets/{name}?v={_ver(name)}"')
    p.write_text(text.replace("</body>", FILEFIX + "</body>"))


def data_js(slug):
    """The viewer loads a resort with a <script> tag, which also works from file://."""
    d = SITE / "data" / slug
    t, f = (json.loads((d / n).read_text()) for n in ("terrain.json", "features.json"))
    out = {"t": t, "f": f}
    if (d / "trees.json").exists():  # tools/build_trees.py: ESA WorldCover tree cover
        out["tr"] = json.loads((d / "trees.json").read_text())
    (d / "data.js").write_text(f"(window.KH=window.KH||{{}})[{json.dumps(slug)}]="
                               + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n")


def resorts_js(live):
    """Pins of the zoomed-out Turkey view: every resort with its snow depth."""
    def frame(slug):
        """Centre and half-diagonal (m) of the resort's 3D map, for 'are you at this resort?'."""
        with open(SITE / "data" / slug / "terrain.json") as f:
            m = json.loads(f.readline().lstrip("[").rstrip().rstrip(","))
        return round(math.hypot(m["w"], m["d"]) / 2)

    out = [{"s": r["slug"], "n": r["name"], "il": r["il"], "lat": r["c"][0], "lon": r["c"][1], "km": SUM[r["slug"]]["km"],
            "fl": SUM[r["slug"]]["ll"], "fr": frame(r["slug"]),
            "ap": [SUM[r["slug"]]["airports"][0]["iata"], SUM[r["slug"]]["airports"][0]["km"]] if SUM[r["slug"]]["airports"] else None,
            "top": SUM[r["slug"]]["top"], "cm": (SNOW_BY.get(r["slug"]) or {}).get("cm")} for r in live]
    air = json.loads((ROOT / "data" / "airports.json").read_text())
    (SITE / "data" / "merkezler.js").write_text("window.TR_RES=" + json.dumps(out, ensure_ascii=False, separators=(",", ":")) + ";\n"
                                                + "window.TR_AIR=" + json.dumps(air, ensure_ascii=False, separators=(",", ":")) + ";\n")


def main():
    live = [r for r in RESORTS if r["slug"] in SUM]
    page(SITE / "index.html", home(RESORTS))
    (SITE / "kar-kalinligi").mkdir(exist_ok=True)
    page(SITE / "kar-kalinligi" / "index.html", snow_page())
    resorts_js(live)
    for r in live:
        d = SITE / r["slug"]
        d.mkdir(exist_ok=True)
        page(d / "index.html", resort_page(r, SUM[r["slug"]], RESORTS))
        data_js(r["slug"])
    urls = [f"{SITE_URL}/", f"{SITE_URL}/kar-kalinligi/"] + [f"{SITE_URL}/{r['slug']}/" for r in live]
    today = date.today().isoformat()
    (SITE / "sitemap.xml").write_text('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n'
                                      + "".join(f"<url><loc>{u}</loc><lastmod>{today}</lastmod></url>\n" for u in urls) + "</urlset>\n")
    (SITE / "robots.txt").write_text(f"User-agent: *\nAllow: /\nSitemap: {SITE_URL}/sitemap.xml\n")
    print(f"{len(live)} resort pages + home written to {SITE}")


if __name__ == "__main__":
    main()
