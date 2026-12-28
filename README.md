# Türkiye Kayak Haritası

Türkiye'deki kayak merkezlerinin gerçek arazi üzerinde 3D pist haritaları. Statik bir sitedir: sunucu, veritabanı gerekmez.

## Yapı

- `tools/resorts.py`: merkez listesi (isim, il, bölge, konum), site adresi (`SITE_URL`) ve Booking ortaklık kimliği (`BOOKING_AID`).
- `tools/build_data.py`: her merkez için OpenStreetMap (Overpass) ve yükselti karolarını indirir, `site/data/<merkez>/` altına `terrain.json` ve `features.json` yazar. İndirilenler `cache/` içinde saklanır.
- `tools/build_snow.py`: Meteoroloji Genel Müdürlüğü'nden (MGM) kayak merkezlerinin güncel kar kalınlığını ve 5 günlük tahminini çeker, `data/snow.json` yazar.
- `tools/build_turkey.py`: uzaklaşınca görünen 3D Türkiye haritasının kaba yükselti verisini (`site/data/turkiye.js`) üretir; bir kez çalıştırmak yeterli.
- `tools/build_trees.py`: her merkezin orman örtüsünü ESA WorldCover 2021 (10 m, CC BY 4.0) uydu verisinden çıkarır (`site/data/<merkez>/trees.json`); haritadaki 3D çamlar buradan gelir. Bir kez çalıştırmak yeterli; GeoTIFF'ler `cache/worldcover/` altında tutulur.
- `tools/build_site.py`: `site/` içine ana sayfayı, her merkezin sayfasını, `sitemap.xml` ve `robots.txt` dosyalarını üretir.
- `overrides/<merkez>.json`: OSM'de ismi olmayan lift/pistlere elle bulunmuş isimler (şimdilik Palandöken).
- `site/assets/viewer.js`, `site/assets/style.css`: 3D görüntüleyici ve ortak stil.

## Güncelleme

```sh
pip install numpy pillow
rm -rf cache/osm            # OSM verisini tazelemek için (yükselti karoları kalabilir)
python3 tools/build_data.py # tümü; tek merkez için: python3 tools/build_data.py erciyes
python3 tools/build_snow.py # kar kalınlığı (sezonda günde 1-2 kez)
python3 tools/build_site.py
```

Sunucu gerekmez: `site/index.html` dosyası doğrudan tarayıcıda açılabilir (veriler `data.js` dosyalarından yüklenir).

Site `.github/workflows/pages.yml` ile GitHub Pages'ta yayınlanır: `main` dalına her push'ta ve günde iki kez (07:00 ve 14:00) MGM'den kar verisi tazelenerek. Ek bir gizli anahtar gerekmez. MGM servisi GitHub sunucularını engellerse derleme depodaki son kar verisiyle devam eder; o durumda `build_snow.py` kendi bilgisayarınızdan çalıştırılıp sonucu push'lanabilir.

Yeni merkez eklemek: `tools/resorts.py` içindeki listeye bir satır ekleyin (merkez koordinatı ve arama yarıçapı), iki komutu çalıştırın.

Yerelde bakmak: `cd site && python3 -m http.server 8000` ve http://localhost:8000

## Yayına alma (GitHub Pages)

Adres: https://aydogankaragoz.github.io/kayak-haritasi/

Kendi alan adına geçmek için:
1. Alan adını alın; `tools/resorts.py` içindeki `SITE_URL` değerini ona göre değiştirip push'layın.
2. Depo ayarlarında Settings → Pages → Custom domain alanına alan adını yazın; alan adının DNS'ine GitHub'ın verdiği kayıtları ekleyin.
3. Google Search Console'a siteyi ekleyip `sitemap.xml` adresini gönderin.

## Gelir

- Booking.com ortaklık programına katılın, aldığınız kimliği `BOOKING_AID` içine yazın. Otel linklerine kimlik ve `rel="sponsored"` eklenir, sayfalara ortaklık notu düşülür.
- Kayak okulu, kiralama ve transfer firmalarına sezonluk "öne çıkan işletme" yeri satılabilir.

## Veri ve lisans

- Pistler, liftler, oteller: © OpenStreetMap katkıcıları, ODbL. Atıf satırı her sayfada kalmalı.
- Yükselti: AWS Terrain Tiles (Mapzen Terrarium).
- Kar kalınlığı ve hava tahmini: Meteoroloji Genel Müdürlüğü. mgm.gov.tr sayfaları "Her Hakkı Saklıdır" notu taşıyor; site gelir getirmeye başlamadan önce MGM'den yazılı kullanım izni alın. İzin gelmezse `build_snow.py` adımını kaldırmak yeterli, site kar verisi olmadan da çalışır.
- Merkez işletmelerinin logo, marka ve resmî pist haritası görselleri kullanılmaz; site bağımsız olduğunu belirtir.
- OSM'de eksik pist veya isim varsa openstreetmap.org üzerinden eklenebilir; bir sonraki derlemede siteye gelir.
