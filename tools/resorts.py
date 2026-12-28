"""Ski areas of Turkey covered by the site.

Each entry: slug, display name, province, region, search centre (lat, lon) and
radius in metres. The data build fetches lifts and pistes within the radius from
OpenStreetMap and frames the 3D terrain around what it finds. "exclude" is a
regex on lift names to leave out (city cable cars that run far from the slopes).
"""

RESORTS = [
    dict(slug="erciyes", name="Erciyes", full="Erciyes Kayak Merkezi", il="Kayseri", bolge="İç Anadolu", c=(38.550, 35.495), r=6000),
    dict(slug="palandoken", name="Palandöken", full="Palandöken Kayak Merkezi", il="Erzurum", bolge="Doğu Anadolu", c=(39.850, 41.285), r=4200),
    dict(slug="uludag", name="Uludağ", full="Uludağ Kayak Merkezi", il="Bursa", bolge="Marmara", c=(40.103, 29.130), r=3200, exclude="Teferrüç|Kurbağakaya"),
    dict(slug="kartalkaya", name="Kartalkaya", full="Kartalkaya Kayak Merkezi", il="Bolu", bolge="Karadeniz", c=(40.588, 31.803), r=3000),
    dict(slug="sarikamis", name="Sarıkamış", full="Sarıkamış Cıbıltepe Kayak Merkezi", il="Kars", bolge="Doğu Anadolu", c=(40.306, 42.590), r=4500),
    dict(slug="davraz", name="Davraz", full="Davraz Kayak Merkezi", il="Isparta", bolge="Akdeniz", c=(37.771, 30.751), r=2800),
    dict(slug="kartepe", name="Kartepe", full="Kartepe Kayak Merkezi", il="Kocaeli", bolge="Marmara", c=(40.652, 30.100), r=2800, exclude="Teleferik"),
    dict(slug="ilgaz", name="Ilgaz", full="Ilgaz Kayak Merkezi", il="Kastamonu / Çankırı", bolge="Karadeniz", c=(41.064, 33.712), r=3800),
    dict(slug="konakli", name="Konaklı", full="Konaklı Kayak Merkezi", il="Erzurum", bolge="Doğu Anadolu", c=(39.780, 41.205), r=2500),
    dict(slug="ergan", name="Ergan Dağı", full="Ergan Dağı Kayak Merkezi", il="Erzincan", bolge="Doğu Anadolu", c=(39.612, 39.499), r=3500),
    dict(slug="denizli", name="Denizli", full="Denizli Kayak Merkezi", il="Denizli", bolge="Ege", c=(37.311, 29.190), r=1800),
    dict(slug="saklikent", name="Saklıkent", full="Saklıkent Kayak Merkezi", il="Antalya", bolge="Akdeniz", c=(36.834, 30.330), r=1500),
    dict(slug="bozdag", name="Bozdağ", full="Bozdağ Kayak Merkezi", il="İzmir", bolge="Ege", c=(38.329, 28.112), r=1500),
    dict(slug="keltepe", name="Keltepe", full="Keltepe Kayak Merkezi", il="Karabük", bolge="Karadeniz", c=(41.065, 32.463), r=1500),
    dict(slug="cambasi", name="Çambaşı", full="Çambaşı Kayak Merkezi", il="Ordu", bolge="Karadeniz", c=(40.631, 37.938), r=1500),
    dict(slug="akdag", name="Akdağ", full="Akdağ Kayak Merkezi", il="Samsun", bolge="Karadeniz", c=(40.874, 35.913), r=1500),
    dict(slug="yildizdagi", name="Yıldız Dağı", full="Yıldız Dağı Kayak Merkezi", il="Sivas", bolge="İç Anadolu", c=(40.130, 36.930), r=1500),
    dict(slug="merga-butan", name="Merga Bütan", full="Merga Bütan Kayak Merkezi", il="Hakkari", bolge="Doğu Anadolu", c=(37.569, 43.674), r=1500),
    dict(slug="hesarek", name="Hesarek", full="Hesarek Kayak Merkezi", il="Bingöl", bolge="Doğu Anadolu", c=(38.885, 40.288), r=1500),
    dict(slug="abali", name="Abalı", full="Abalı Kayak Merkezi", il="Van", bolge="Doğu Anadolu", c=(38.264, 43.209), r=1500),
    dict(slug="nemrut", name="Nemrut", full="Nemrut Kayak Merkezi", il="Bitlis", bolge="Doğu Anadolu", c=(38.582, 42.267), r=1500),
    dict(slug="bitlis", name="Bitlis", full="Bitlis Kayak Merkezi", il="Bitlis", bolge="Doğu Anadolu", c=(38.405, 42.097), r=1200),
    dict(slug="salda", name="Salda", full="Salda Kayak Merkezi", il="Burdur", bolge="Akdeniz", c=(37.468, 29.670), r=1200),
    dict(slug="ovacik", name="Ovacık", full="Ovacık Kayak Merkezi", il="Tunceli", bolge="Doğu Anadolu", c=(39.344, 39.214), r=1200),
]

# Airports with scheduled passenger flights (IATA), used for "nearest airport".
AIRPORTS = set("""IST SAW ESB ADB AYT DLM BJV COV TZX ERZ ASR NAV VAS ERC KSY VAN MSR DIY GZT MLX
ADF ISE DNZ USQ KZR AOE YEI KYA SZF MZH OGU RZV NOP KFS ONQ TJK AJI IGD BAL SXZ NKT MQM GNY HTY
KCM GZP EDO CKZ TEQ""".split())

# Optional: your site address and Booking.com affiliate id. Leave aid empty to
# link hotels without affiliate tracking.
SITE_URL = "https://aydogankaragoz.github.io/kayak-haritasi"  # change to the own domain once bought
SITE_NAME = "Türkiye Kayak Haritası"
BOOKING_AID = ""
GOATCOUNTER = ""  # GoatCounter site code, e.g. "skiturk" -> skiturk.goatcounter.com
GOOGLE_SITE_VERIFICATION = ""  # Search Console HTML-tag verification code
