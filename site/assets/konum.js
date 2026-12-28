// "Konumuma göre öner" on the home page. Asks for the location only when the
// button is pressed, and uses it only in this browser: nothing is sent anywhere.
// At a resort it offers that resort's map with the visitor's position; otherwise
// it lists the nearest resorts to drive to and the best ones to fly to.
{
const $ = id => document.getElementById(id);
const btn = $('locate'), box = $('near');
const esc = v => String(v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const fmt = n => Math.round(n).toLocaleString('tr-TR');
const page = slug => `${slug}/${location.protocol === 'file:' ? 'index.html' : ''}`;
// destination only: Google Maps starts from the device's own position, so ours never goes into a URL
const route = r => `https://www.google.com/maps/dir/?api=1&destination=${r.lat},${r.lon}`;
const km = (a, b, c, d) => {
  const r = Math.PI / 180, h = Math.sin((c - a) * r / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin((d - b) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const snow = r => r.cm != null ? `<span class="cm">${r.cm} cm kar</span>` : '<span class="cm none">kar verisi yok</span>';

function load() {
  if (window.TR_RES) return Promise.resolve();
  return new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = `data/merkezler.js?h=${Math.floor(Date.now() / 36e5)}`;
    s.onload = ok; s.onerror = no; document.head.appendChild(s);
  });
}
function show(html) { box.innerHTML = html; box.hidden = false; box.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); }
function busy(on) { btn.disabled = on; btn.textContent = on ? 'Konum alınıyor…' : 'Konumuma göre öner'; }

const NOTE = '<p class="privacy">Konumunuz yalnızca bu tarayıcıda kullanıldı; hiçbir yere gönderilmedi ya da kaydedilmedi.</p>';

function suggest(lat, lon, acc) {
  const all = window.TR_RES.map(r => ({ ...r, d: km(lat, lon, r.lat, r.lon), df: km(lat, lon, r.fl[0], r.fl[1]) * 1000 }));
  const here = all.filter(r => r.df < r.fr + 1500).sort((a, b) => a.df - b.df)[0];
  if (here) {
    show(`<h2>Şu an ${esc(here.n)}'desiniz</h2>
      <p>Haritada mavi nokta olarak görünürsünüz; en yakın lift ve pist de yazar.</p>
      <p class="ctas"><a class="btn" href="${page(here.s)}#konum">${esc(here.n)} haritasında konumumu göster</a></p>${NOTE}`);
    return;
  }
  const drive = [...all].sort((a, b) => a.d - b.d).slice(0, 3);
  const airports = window.TR_AIR.map(a => ({ ...a, d: km(lat, lon, a.lat, a.lon) })).sort((a, b) => a.d - b.d);
  const home = airports[0];
  // fly: resorts with an airport close by, far enough that flying beats driving; the biggest per airport
  const air = Object.fromEntries(window.TR_AIR.map(a => [a.i, a]));
  const fly = home && home.d < 150 ? all.filter(r => r.ap && r.ap[1] <= 60 && r.ap[0] !== home.i && r.d > 350 && r.km >= 10)
    .sort((a, b) => b.km - a.km).filter((r, i, l) => l.findIndex(q => q.ap[0] === r.ap[0]) === i).slice(0, 3) : [];
  const row = (r, extra) => `<li><a href="${page(r.s)}"><b>${esc(r.n)}</b></a><span>${extra}</span>${snow(r)}
      <a class="route" href="${route(r)}" target="_blank" rel="noopener">Yol tarifi</a></li>`;
  show(`<h2>Size en yakın kayak merkezleri</h2>
    <ul class="near-list">${drive.map(r => row(r, `${esc(r.il)} · kuş uçuşu ${fmt(r.d)} km`)).join('')}</ul>
    ${fly.length ? `<h2>Uçakla gidilecek büyük merkezler</h2>
    <p class="muted">Size en yakın havalimanı: ${esc(home.c)} (${home.i}), ${fmt(home.d)} km.</p>
    <ul class="near-list">${fly.map(r => { const a = air[r.ap[0]]; return `<li><a href="${page(r.s)}"><b>${esc(r.n)}</b></a>
      <span>${home.i} → ${esc(a ? a.c : r.ap[0])} (${r.ap[0]}), havalimanından ${r.ap[1]} km · ${fmt(r.km)} km pist</span>${snow(r)}</li>`; }).join('')}</ul>
    <p class="muted">Direkt uçuş olmayabilir; sefer ve aktarmaları havayolundan kontrol edin.</p>` : ''}
    ${acc > 3000 ? '<p class="muted">Konum yaklaşık alındı; mesafeler birkaç km sapabilir.</p>' : ''}${NOTE}`);
}

btn?.addEventListener('click', () => {
  if (!navigator.geolocation) { show('<h2>Konum kullanılamıyor</h2><p>Tarayıcınız konum paylaşmayı desteklemiyor. Aşağıdaki listeden bir merkez seçebilirsiniz.</p>'); return; }
  busy(true);
  navigator.geolocation.getCurrentPosition(
    p => load().then(() => suggest(p.coords.latitude, p.coords.longitude, p.coords.accuracy))
      .catch(() => show('<h2>Merkez listesi yüklenemedi</h2><p>Bağlantınızı kontrol edip yeniden deneyin.</p>'))
      .finally(() => busy(false)),
    e => {
      busy(false);
      const why = e.code === 1 ? 'Konum izni verilmedi. İzin vermek isterseniz tarayıcının adres çubuğundaki konum simgesinden açıp yeniden deneyin.'
        : e.code === 3 ? 'Konum zamanında alınamadı. Açık havada ya da konum servisleri açıkken yeniden deneyin.'
        : 'Konumunuz bulunamadı. Cihazınızda konum servislerinin açık olduğundan emin olup yeniden deneyin.';
      show(`<h2>Konum alınamadı</h2><p>${why}</p><p class="muted">İsterseniz aşağıdaki listeden bölgeye göre seçebilirsiniz.</p>`);
    },
    { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
});
}
