// 3D ski area viewer. Reads the resort config from <script id="cfg">, loads
// ../data/<slug>/data.js, and draws the terrain with pistes painted on it, lifts
// as cables with moving cabins and chairs, and skiers on the pistes. Zooming far
// out passes through clouds into a 3D map of Turkey with every resort. Panel
// HTML is rendered by the site builder; this script binds to its ids.
{
const $ = id => document.getElementById(id);
const cfg = JSON.parse($('cfg').textContent);
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const st = { time: 13, ex: 1.4, lab: true, snow: !reduce, spin: false };
const DIFF = {
  novice: { name: 'Yeşil', label: 'Acemi', c: '#2e9d4a' },
  easy: { name: 'Mavi', label: 'Kolay', c: '#1f6fe0' },
  intermediate: { name: 'Kırmızı', label: 'Orta', c: '#e0262d' },
  advanced: { name: 'Siyah', label: 'Zor', c: '#151a22' },
  expert: { name: 'Çift siyah', label: 'Uzman', c: '#151a22' },
  extreme: { name: 'Ekstrem', label: 'Ekstrem', c: '#151a22' },
  freeride: { name: 'Freeride', label: 'Freeride', c: '#f07c00' },
  unknown: { name: 'Gri', label: 'Belirtilmemiş', c: '#7d8796' },
};
const LIFT = { cable_car: 'Teleferik', gondola: 'Gondol', mixed_lift: 'Karma lift', chair_lift: 'Telesiyej', drag_lift: 'Teleski', 't-bar': 'Teleski (T-bar)', 'j-bar': 'Teleski (J-bar)', platter: 'Teleski', rope_tow: 'İp lift', magic_carpet: 'Yürüyen bant' };
const fmt = n => Math.round(n).toLocaleString('tr-TR');
const km = m => (m / 1000).toLocaleString('tr-TR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const esc = v => String(v).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const pisteName = n => /^\d+\s?[a-zç]?$/i.test(n) ? 'Pist ' + n : n;

// Data comes as <script> files (window.KH[slug], TR_DEM, TR_RES) rather than
// fetch(), so the site also works opened straight from disk (file://).
const loaded = {};
function loadScript(src) {
  return loaded[src] || (loaded[src] = new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = src; s.onload = ok; s.onerror = () => no(new Error(src + ' yüklenemedi'));
    document.head.appendChild(s);
  }));
}
// Yield to the browser between chunks of work. MessageChannel is not clamped
// like setTimeout is in background tabs.
const yieldTask = () => window.scheduler?.yield ? window.scheduler.yield()
  : new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
const pageUrl = slug => `../${slug}/${location.protocol === 'file:' ? 'index.html' : ''}`;

// Cloud layer the camera passes through between the resort and Turkey views.
const clouds = document.createElement('div');
clouds.id = 'clouds';
clouds.innerHTML = '<i></i><i></i><i></i><i></i>';
document.body.appendChild(clouds);
const arrival = location.hash.replace('#', '');
// ?og renders a clean 1200×630 share image (tools/build_og.sh): no panel or controls, a title card instead
const OG = new URLSearchParams(location.search).has('og');
if (OG) document.documentElement.classList.add('og');
if (arrival === 'ustten') { clouds.style.opacity = 1; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* file:// may refuse */ } }
function setClouds(o) {
  o = Math.max(0, Math.min(1, o));
  clouds.style.opacity = o.toFixed(3);
  clouds.style.transform = `scale(${(0.85 + o * 0.5).toFixed(3)})`;
}

function start(saved) {
  Object.assign(st, saved && typeof saved === 'object' ? saved : {});
  loadScript(`../data/${cfg.slug}/data.js`)
    .then(() => { const d = window.KH[cfg.slug]; return build(d.t, d.f, d.tr); })
    .catch(e => { $('loadmsg').textContent = 'Arazi yüklenemedi: ' + e.message; });
}

async function build(terrain, feats, treeGrid) {
  if (!window.THREE) { $('loadmsg').textContent = '3D kütüphanesi yüklenemedi.'; return; }
  const meta = terrain[0], G = terrain.slice(1);
  const W = meta.w, D = meta.d, C = meta.cols, R = meta.rows, SPAN = Math.max(W, D);
  const pistes = feats.filter(f => f.t === 'piste');
  const lifts = feats.filter(f => f.t === 'lift');
  const woods = feats.filter(f => f.t === 'wood').map(f => f.p);
  // tree cover from ESA WorldCover (10 m cells), when the resort has it; OSM woods otherwise
  let forest = null;
  if (treeGrid) {
    const bin = atob(treeGrid.b), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bit = i => (bytes[i >> 3] >> (7 - (i & 7))) & 1;
    forest = { ...treeGrid, bit, at(x, z) {
      const c = Math.floor((x + W / 2) / this.res), r = Math.floor((z + D / 2) / this.res);
      return c >= 0 && r >= 0 && c < this.cols && r < this.rows && bit(r * this.cols + c) === 1;
    } };
  }
  const seen = new Set();
  const points = feats.filter(f => f.t === 'point' && !(f.n && seen.has(f.n)) && (seen.add(f.n), true));
  let lo = Infinity, hi = -Infinity;
  for (const row of G) for (const v of row) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const BASE = lo - 40;

  // ---------- height sampling ----------
  const hg = (gx, gy) => {
    gx = Math.max(0, Math.min(C - 1.001, gx)); gy = Math.max(0, Math.min(R - 1.001, gy));
    const i = gy | 0, j = gx | 0, fy = gy - i, fx = gx - j;
    return G[i][j] * (1 - fx) * (1 - fy) + G[i][j + 1] * fx * (1 - fy) + G[i + 1][j] * (1 - fx) * fy + G[i + 1][j + 1] * fx * fy;
  };
  const hAt = (x, z) => hg((x + W / 2) / W * (C - 1), (z + D / 2) / D * (R - 1));
  const Y = h => (h - BASE) * st.ex;

  const len2 = p => p.reduce((s, q, i) => i ? s + Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0, 0);
  for (const f of [...pistes, ...lifts]) {
    f.len = len2(f.p);
    f.top = Math.max(...f.e); f.bot = Math.min(...f.e);
    f.len3 = Math.hypot(f.len, f.top - f.bot);
  }

  // ---------- renderer & scene ----------
  const host = $('scene');
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  host.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xcfe2f4, SPAN * 1.6, SPAN * 4.5);
  const camera = new THREE.PerspectiveCamera(42, 1, 10, SPAN * 12);
  const controls = new THREE.OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.minDistance = 200; controls.maxDistance = SPAN * 2.6;
  controls.autoRotateSpeed = 0.35;
  // Google Maps-style: drag pans, right-drag or Ctrl/Shift+drag rotates and tilts;
  // on touch one finger pans, two fingers pinch-zoom and turn/tilt
  const mapLike = c => {
    c.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    c.touches = { ONE: THREE.TOUCH.PAN, TWO: THREE.TOUCH.DOLLY_ROTATE };
    c.screenSpacePanning = false; c.panSpeed = 1; c.rotateSpeed = .6;
  };
  mapLike(controls);

  // ---------- terrain texture ----------
  const TEX = innerWidth < 720 ? 1280 : 1792;
  const TW = Math.round(TEX * W / SPAN), TH = Math.round(TEX * D / SPAN), sx = TW / W;
  const cv = document.createElement('canvas'); cv.width = TW; cv.height = TH;
  const cx = cv.getContext('2d');
  const img = cx.createImageData(TW, TH), px = img.data;
  const hash = (x, y) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };
  const vnoise = (x, y) => {
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    return (hash(i, j) * (1 - u) + hash(i + 1, j) * u) * (1 - v) + (hash(i, j + 1) * (1 - u) + hash(i + 1, j + 1) * u) * v;
  };
  const cw = W / (C - 1), ch = D / (R - 1);
  // Painted in slices that yield to the browser, so the page stays responsive while the texture builds.
  let slice = performance.now();
  for (let y = 0; y < TH; y++) {
    if (performance.now() - slice > 10) { await yieldTask(); slice = performance.now(); }
    const gy = y / (TH - 1) * (R - 1);
    for (let x = 0; x < TW; x++) {
      const gx = x / (TW - 1) * (C - 1);
      const h = hg(gx, gy);
      const dx = (hg(gx + .5, gy) - hg(gx - .5, gy)) / cw, dz = (hg(gx, gy + .5) - hg(gx, gy - .5)) / ch;
      const grad = Math.hypot(dx, dz), slope = Math.atan(grad) * 57.3;
      const n = vnoise(x / 9, y / 9) * .6 + vnoise(x / 3, y / 3) * .4;
      const t = Math.min(1, Math.max(0, (h - lo) / Math.max(400, hi - lo)));
      let r = 222 + 22 * t, g = 229 + 18 * t, b = 238 + 14 * t;
      const rock = Math.min(1, Math.max(0, (slope - 30 + (n - .5) * 16) / 7));
      r += (112 - r) * rock * .85; g += (103 - g) * rock * .85; b += (96 - b) * rock * .85;
      const grain = (hash(x, y) - .5) * 6;
      r += grain; g += grain; b += grain;
      const mpp = grad / sx + 1e-3;
      for (const [step, a] of [[250, .34], [50, .14]]) {
        const d = Math.abs(((h / step) % 1 + 1) % 1 - .5) * step;
        const dist = (step / 2 - d) / mpp;
        if (dist < .9) { const k = a * (1 - dist / .9); r += (60 - r) * k; g += (92 - g) * k; b += (138 - b) * k; break; }
      }
      const o = (y * TW + x) * 4;
      px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = 255;
    }
  }
  cx.putImageData(img, 0, 0);
  const T = p => [(p[0] + W / 2) * sx, (p[1] + D / 2) * sx];
  const path = pts => { cx.beginPath(); pts.forEach((p, i) => { const [a, b] = T(p); i ? cx.lineTo(a, b) : cx.moveTo(a, b); }); };
  if (forest) {
    // canopy tone from the grid, smoothed by scaling, then a dense stipple of crowns
    const mc = document.createElement('canvas'); mc.width = forest.cols; mc.height = forest.rows;
    const mx = mc.getContext('2d'), mi = mx.createImageData(forest.cols, forest.rows);
    for (let i = 0, n = forest.cols * forest.rows; i < n; i++) if (forest.bit(i)) mi.data.set([52, 78, 62, 255], i * 4);
    mx.putImageData(mi, 0, 0);
    cx.save(); cx.globalAlpha = .5; cx.imageSmoothingEnabled = true; cx.drawImage(mc, 0, 0, forest.cols * forest.res * sx, forest.rows * forest.res * sx); cx.restore();
    const step = Math.max(2, 5 * sx);
    for (let y = 0; y < TH; y += step) {
      if (performance.now() - slice > 10) { await yieldTask(); slice = performance.now(); }
      for (let x = 0; x < TW; x += step) {
        if (!forest.at(x / sx - W / 2, y / sx - D / 2) || hash(x, y) > .6) continue;
        const k = hash(y, x); cx.fillStyle = k < .5 ? '#2a4536' : k < .8 ? '#365742' : '#dfe8ec';
        cx.beginPath(); cx.arc(x + hash(y, x) * step, y + hash(x + 1, y) * step, (.35 + hash(y + 3, x) * .4) * step, 0, 7); cx.fill();
      }
    }
  }
  for (const w of forest ? [] : woods) {
    cx.save(); path(w); cx.closePath(); cx.clip();
    cx.fillStyle = 'rgba(70,96,80,.28)'; cx.fill();
    cx.fillStyle = '#2f4a3b';
    const xs = w.map(p => T(p)[0]), ys = w.map(p => T(p)[1]);
    const x0 = Math.max(0, Math.min(...xs)), x1 = Math.min(TW, Math.max(...xs)), y0 = Math.max(0, Math.min(...ys)), y1 = Math.min(TH, Math.max(...ys));
    const step = Math.max(2.2, 6 * sx);
    for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step)
      if (hash(x, y) < .45) { cx.beginPath(); cx.arc(x + hash(y, x) * step, y + hash(x + 1, y) * step, (.35 + hash(y + 3, x) * .4) * step, 0, 7); cx.fill(); }
    cx.restore();
  }
  cx.lineJoin = cx.lineCap = 'round';
  for (const p of pistes) if (p.area) { path(p.p); cx.closePath(); cx.fillStyle = '#fbfdff'; cx.fill(); cx.globalAlpha = .22; cx.fillStyle = DIFF[p.d].c; cx.fill(); cx.globalAlpha = 1; }
  for (const p of pistes) if (!p.area) { path(p.p); cx.strokeStyle = '#fbfdff'; cx.lineWidth = 42 * sx; cx.stroke(); }
  for (const p of pistes) { path(p.p); if (p.area) cx.closePath(); cx.strokeStyle = DIFF[p.d].c; cx.lineWidth = Math.max(2, (p.area ? 4 : 10) * sx); cx.stroke(); }
  const tex = new THREE.CanvasTexture(cv);
  tex.encoding = THREE.sRGBEncoding;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  // ---------- terrain mesh ----------
  const geo = new THREE.PlaneGeometry(W, D, C - 1, R - 1);
  geo.rotateX(-Math.PI / 2);
  const ground = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: .92, metalness: 0 }));
  ground.castShadow = ground.receiveShadow = true;
  scene.add(ground);
  const skirt = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({ color: 0x6e645a, roughness: 1, side: THREE.DoubleSide }));
  scene.add(skirt);
  const FLOOR = -SPAN * .04;

  function shapeTerrain() {
    const pos = geo.attributes.position;
    for (let r = 0, k = 0; r < R; r++) for (let c = 0; c < C; c++, k++) pos.setY(k, Y(G[r][c]));
    pos.needsUpdate = true; geo.computeVertexNormals(); geo.computeBoundingSphere();
    const v = [], edge = pts => {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1];
        v.push(a[0], a[1], a[2], b[0], b[1], b[2], a[0], FLOOR, a[2], b[0], b[1], b[2], b[0], FLOOR, b[2], a[0], FLOOR, a[2]);
      }
    };
    const xs = c => -W / 2 + c * cw, zs = r => -D / 2 + r * ch;
    edge(Array.from({ length: C }, (_, c) => [xs(c), Y(G[0][c]), zs(0)]));
    edge(Array.from({ length: C }, (_, c) => [xs(c), Y(G[R - 1][c]), zs(R - 1)]));
    edge(Array.from({ length: R }, (_, r) => [xs(0), Y(G[r][0]), zs(r)]));
    edge(Array.from({ length: R }, (_, r) => [xs(C - 1), Y(G[r][C - 1]), zs(r)]));
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); sg.computeVertexNormals();
    skirt.geometry.dispose(); skirt.geometry = sg;
  }

  // ---------- lifts ----------
  const liftGroup = new THREE.Group(); scene.add(liftGroup);
  const cableMat = { open: new THREE.LineBasicMaterial({ color: 0x1b2230 }), disused: new THREE.LineDashedMaterial({ color: 0x5b6474, dashSize: 30, gapSize: 25 }) };
  const pylonMat = new THREE.MeshStandardMaterial({ color: 0x3a4250, roughness: .6, metalness: .4 });
  const stationMat = new THREE.MeshStandardMaterial({ color: 0xc23b2e, roughness: .7 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x2b313b, roughness: .8 });
  const cableH = l => (l.k === 'gondola' || l.k === 'cable_car' ? 22 : l.k === 'chair_lift' || l.k === 'mixed_lift' ? 12 : 4);
  const cablePts = l => l.p.map((q, i) => new THREE.Vector3(q[0], Y(hAt(q[0], q[1])) + cableH(l) * Math.max(1, st.ex * .8) * (i === 0 || i === l.p.length - 1 ? .7 : 1), q[1]));
  function buildLifts() {
    liftGroup.clear();
    for (const l of lifts) {
      const pts = cablePts(l);
      const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), cableMat[l.s]);
      if (l.s !== 'open') line.computeLineDistances();
      liftGroup.add(line);
      if (l.s !== 'open' || l.k === 'magic_carpet') continue;
      for (let i = 1; i < pts.length - 1; i++) {
        const gy = Y(hAt(pts[i].x, pts[i].z)), hgt = pts[i].y - gy;
        if (hgt < 2) continue;
        const m = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 2.4, hgt, 6), pylonMat);
        m.position.set(pts[i].x, gy + hgt / 2, pts[i].z); m.castShadow = true; liftGroup.add(m);
      }
      for (const i of [0, pts.length - 1]) {
        const j = i ? i - 1 : 1, ang = Math.atan2(pts[j].x - pts[i].x, pts[j].z - pts[i].z);
        const big = l.k === 'gondola' || l.k === 'cable_car' ? 1.6 : l.k === 'chair_lift' ? 1 : .6;
        const s = new THREE.Group();
        const box = new THREE.Mesh(new THREE.BoxGeometry(18 * big, 10 * big, 30 * big), stationMat);
        box.position.y = 5 * big;
        const roof = new THREE.Mesh(new THREE.BoxGeometry(22 * big, 2.5, 34 * big), roofMat); roof.position.y = 11 * big;
        s.add(box, roof); box.castShadow = roof.castShadow = true;
        s.position.set(pts[i].x, Y(hAt(pts[i].x, pts[i].z)), pts[i].z); s.rotation.y = ang;
        liftGroup.add(s);
      }
    }
    buildMovers();
  }

  // ---------- moving cabins, chairs and skiers ----------
  // Polyline walked by arc length: at(s) writes the point and returns the heading.
  function walker(pts) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
    const L = cum[cum.length - 1];
    return {
      L, at(s, out) {
        s = Math.max(0, Math.min(L, s));
        let i = 1; while (i < cum.length - 1 && cum[i] < s) i++;
        const a = pts[i - 1], b = pts[i], k = (s - cum[i - 1]) / ((cum[i] - cum[i - 1]) || 1);
        out.lerpVectors(a, b, k);
        return Math.atan2(b.x - a.x, b.z - a.z);
      },
    };
  }
  const sideShift = (pts, o) => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
    return new THREE.Vector3(p.x + dz / l * o, p.y, p.z - dx / l * o);
  });
  const box = (w, h, d, y) => new THREE.BoxGeometry(w, h, d).translate(0, y, 0);
  const metal = new THREE.MeshStandardMaterial({ color: 0x2b313b, roughness: .5, metalness: .6 });
  const cabinMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .45, metalness: .2 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x1d2633, roughness: .7 });
  // kind -> gap between carriers (m), speed (m/s), side offset of the two cable runs, parts
  const CARRIER = {
    cab: { gap: 72, v: 5, off: 5, parts: [[box(.5, 6, .5, -3), metal], [box(5.5, 6.5, 6.5, -9), cabinMat, true]] },
    tram: { v: 7, off: 7, parts: [[box(.8, 7, .8, -3.5), metal], [box(9, 8, 14, -11), cabinMat, true]] },
    chair: { gap: 34, v: 2.4, off: 4, parts: [[box(.4, 6, .4, -3), metal], [box(7, .8, 2.6, -6.2), seatMat], [box(7, 2.6, .5, -5, ), seatMat]] },
    bar: { gap: 28, v: 2.8, off: 2, parts: [[box(.3, 4.5, .3, -2.2), metal], [box(2.6, .35, .35, -4.4), metal]] },
  };
  const KIND = { gondola: 'cab', mixed_lift: 'cab', cable_car: 'tram', chair_lift: 'chair', drag_lift: 'bar', 't-bar': 'bar', 'j-bar': 'bar', platter: 'bar' };
  const CAB_COLORS = [0xd6246e, 0xe8b31c, 0x1f6fe0, 0xe0262d, 0x2e9d4a, 0xf3f5f8];
  const moverGroup = new THREE.Group(); scene.add(moverGroup);
  let runs = [], skiers = null, skierMesh = null;
  function buildMovers() {
    if (skierMesh) { skierMesh.geometry.dispose(); skierMesh = null; }
    moverGroup.children.forEach(m => m.dispose?.());
    moverGroup.clear(); runs = [];
    const byKind = {};
    lifts.filter(l => l.s === 'open' && KIND[l.k]).forEach((l, li) => {
      const kind = KIND[l.k], C = CARRIER[kind];
      let pts = cablePts(l);
      if (l.e[0] > l.e[l.e.length - 1]) pts = pts.reverse();
      const up = walker(sideShift(pts, C.off)), down = walker(sideShift(pts, -C.off).reverse());
      const n = kind === 'tram' ? 2 : Math.max(2, Math.round(2 * up.L / C.gap));
      const run = { kind, up, down, n, v: C.v, color: CAB_COLORS[li % CAB_COLORS.length], first: 0 };
      run.first = (byKind[kind] = byKind[kind] || []).reduce((s, r) => s + r.n, 0);
      byKind[kind].push(run); runs.push(run);
    });
    for (const kind in byKind) {
      const total = byKind[kind].reduce((s, r) => s + r.n, 0), meshes = [];
      for (const [g, mat, tint] of CARRIER[kind].parts) {
        const m = new THREE.InstancedMesh(g, mat, total);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false;
        if (tint) byKind[kind].forEach(r => { const c = new THREE.Color(r.color); for (let i = 0; i < r.n; i++) m.setColorAt(r.first + i, c); });
        moverGroup.add(m); meshes.push(m);
      }
      byKind[kind].forEach(r => { r.meshes = meshes; });
    }
    // skiers: a few per piste line, top to bottom, swinging side to side
    const lines = pistes.filter(p => !p.area && p.len > 150);
    skiers = [];
    for (const p of lines) {
      let q = p.p; if (p.e[0] < p.e[p.e.length - 1]) q = [...q].reverse();
      const w = walker(q.map(v => new THREE.Vector3(v[0], 0, v[1])));
      const n = Math.min(6, Math.max(1, Math.round(w.L / 260)));
      for (let i = 0; i < n; i++) skiers.push({ w, s: Math.random() * w.L, v: 6 + Math.random() * 7, sw: 5 + Math.random() * 9, ph: Math.random() * 6 });
    }
    if (skiers.length) {
      skierMesh = new THREE.InstancedMesh(new THREE.CapsuleGeometry(1.4, 2.6, 2, 6).translate(0, 2.8, 0), new THREE.MeshStandardMaterial({ roughness: .6 }), skiers.length);
      skierMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); skierMesh.frustumCulled = false;
      const jackets = [0xd6246e, 0xe8b31c, 0x1f6fe0, 0xe0262d, 0x111827, 0x17a589, 0xf07c00];
      skiers.forEach((k, i) => skierMesh.setColorAt(i, new THREE.Color(jackets[i % jackets.length])));
      moverGroup.add(skierMesh);
    }
    moveMovers(0);
  }
  const mm = new THREE.Matrix4(), mq = new THREE.Quaternion(), mp = new THREE.Vector3(), ms = new THREE.Vector3(1, 1, 1), up_ = new THREE.Vector3(0, 1, 0);
  let clock = 0;
  function moveMovers(dt) {
    clock += dt;
    for (const r of runs) {
      const L = r.up.L, loop = 2 * L;
      for (let i = 0; i < r.n; i++) {
        let head;
        if (r.kind === 'tram') {
          // two cabins shuttling: one goes up while the other comes down, with a pause at the stations
          const T = L / r.v + 40, ph = (clock % (2 * T)) / T, k = Math.min(1, Math.max(0, (ph % 1) * T / (T - 40)));
          const e = .5 - .5 * Math.cos(Math.PI * k), goingUp = (ph < 1) === (i === 0);
          head = goingUp ? r.up.at(e * L, mp) : r.down.at(e * L, mp);
        } else {
          const s = (clock * r.v + i * loop / r.n) % loop;
          head = s < L ? r.up.at(s, mp) : r.down.at(s - L, mp);
        }
        mq.setFromAxisAngle(up_, head); mm.compose(mp, mq, ms);
        for (const m of r.meshes) m.setMatrixAt(r.first + i, mm);
      }
    }
    for (const m of moverGroup.children) if (m.isInstancedMesh) m.instanceMatrix.needsUpdate = true;
    if (!skierMesh) return;
    skiers.forEach((k, i) => {
      k.s += k.v * dt;
      if (k.s > k.w.L) k.s -= k.w.L;
      const head = k.w.at(k.s, mp), sway = Math.sin(k.s / 22 + k.ph);
      mp.x += Math.cos(head) * sway * k.sw; mp.z -= Math.sin(head) * sway * k.sw;
      mp.y = Y(hAt(mp.x, mp.z));
      mq.setFromAxisAngle(up_, head + Math.cos(k.s / 22 + k.ph) * .6); mm.compose(mp, mq, ms);
      skierMesh.setMatrixAt(i, mm);
    });
    skierMesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- highlight ----------
  let hls = [];
  const hlMat = new THREE.LineBasicMaterial({ color: 0xd6246e, depthTest: false, transparent: true });
  function drape(f) {
    if (f.t === 'lift') return cablePts(f);
    const p = f.p, out = [];
    for (let i = 0; i < p.length - 1; i++) {
      const n = Math.max(1, Math.ceil(Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) / 8));
      for (let k = 0; k < n; k++) {
        const x = p[i][0] + (p[i + 1][0] - p[i][0]) * k / n, z = p[i][1] + (p[i + 1][1] - p[i][1]) * k / n;
        out.push(new THREE.Vector3(x, Y(hAt(x, z)) + 4, z));
      }
    }
    const q = p[p.length - 1]; out.push(new THREE.Vector3(q[0], Y(hAt(q[0], q[1])) + 4, q[1]));
    return out;
  }
  function highlight(list) {
    for (const h of hls) { scene.remove(h); h.geometry.dispose(); }
    hls = (list || []).map(f => {
      const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(drape(f)), hlMat);
      l.renderOrder = 10; scene.add(l); return l;
    });
  }

  // ---------- light & sky ----------
  const hemi = new THREE.HemisphereLight(0xdfeaff, 0x8a7f74, .55); scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const E = SPAN * .72;
  Object.assign(sun.shadow.camera, { left: -E, right: E, top: E, bottom: -E, near: 100, far: SPAN * 5 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 3;
  scene.add(sun, sun.target);
  const now = new Date();
  const doy = Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(now.getFullYear(), 0, 0)) / 864e5);
  const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * Math.PI / 180;
  const LAT = cfg.lat * Math.PI / 180;
  const mix = (a, b, t) => a.clone().lerp(b, Math.min(1, Math.max(0, t)));
  const col = h => new THREE.Color(h);
  function setSun() {
    const H = (st.time + (cfg.lon - 45) / 15 - 12) * 15 * Math.PI / 180;
    const el = Math.asin(Math.sin(LAT) * Math.sin(decl) + Math.cos(LAT) * Math.cos(decl) * Math.cos(H));
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(LAT) - Math.tan(decl) * Math.cos(LAT));
    const d = new THREE.Vector3(-Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    sun.position.copy(d.multiplyScalar(SPAN * 2)); sun.target.position.set(0, 0, 0);
    const e = el * 57.3, dusk = Math.max(0, 1 - Math.abs(e - 2) / 10);
    sun.intensity = 2.3 * Math.min(1, Math.max(0, (e + 1) / 10));
    sun.color.copy(mix(col(0xffb27a), col(0xfff6ea), e / 25));
    hemi.intensity = .14 + .44 * Math.min(1, Math.max(0, (e + 8) / 20));
    hemi.color.copy(mix(col(0x5a6aa0), col(0xdfeaff), (e + 6) / 16));
    const top = mix(col(0x0a1430), col(0x2f6fd0), (e + 6) / 14);
    let hz = mix(col(0x22304f), col(0xcfe2f4), (e + 6) / 14);
    hz = mix(hz, col(0xf3bf96), dusk * .8);
    document.documentElement.style.setProperty('--top', '#' + top.getHexString());
    document.documentElement.style.setProperty('--hz', '#' + hz.getHexString());
    scene.fog.color.copy(hz);
    const hh = Math.floor(st.time), mm = Math.round((st.time - hh) * 60);
    $('timeo').textContent = `${hh}:${String(mm).padStart(2, '0')}`;
    $('sunlbl').textContent = `Güneş, ${now.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })}`;
  }

  // ---------- labels ----------
  const labels = [];
  const addLabel = (text, x, z, cls, lift = 0) => {
    const el = document.createElement('div'); el.textContent = text; if (cls) el.className = cls;
    $('labels').appendChild(el); labels.push({ el, x, z, lift });
  };
  const longestBy = list => {
    const m = new Map();
    for (const f of list) if (f.n && (!m.has(f.n) || m.get(f.n).len < f.len)) m.set(f.n, f);
    return [...m.values()];
  };
  const mid = f => f.p[Math.floor(f.p.length / 2)];
  for (const p of points) if (p.k === 'peak' && (p.n || p.ele)) addLabel([p.n, p.ele && fmt(+p.ele) + ' m'].filter(Boolean).join(' '), p.p[0], p.p[1], 'pk');
  for (const l of longestBy(lifts)) { const m = mid(l); addLabel(l.n, m[0], m[1], 'lf', 25); }
  for (const p of longestBy(pistes)) { const m = mid(p); addLabel(pisteName(p.n), m[0], m[1], 'ps ' + p.d, 8); }
  for (const p of points) if (p.k !== 'peak' && p.n && /hotel|chalet|guest_house|alpine_hut/.test(p.k)) addLabel(p.n, p.p[0], p.p[1], '', 30);
  const v3 = new THREE.Vector3();
  function placeLabels() {
    const w = host.clientWidth, h = host.clientHeight, taken = [];
    for (const L of labels) {
      v3.set(L.x, Y(hAt(L.x, L.z)) + 20 + L.lift, L.z).project(camera);
      const vis = st.lab && v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1;
      L.el.style.display = vis ? '' : 'none';
      if (!vis) continue;
      const x = (v3.x + 1) / 2 * w, y = (1 - v3.y) / 2 * h, lw = L.w || (L.w = L.el.offsetWidth || 90);
      if (taken.some(r => Math.abs(r[0] - x) < (r[2] + lw) / 2 + 4 && Math.abs(r[1] - y) < 22)) { L.el.style.display = 'none'; continue; }
      taken.push([x, y, lw]);
      L.el.style.left = x + 'px'; L.el.style.top = y + 'px';
    }
  }

  // ---------- snowfall ----------
  const SN = 3000, sp = new Float32Array(SN * 3), SB = 700;
  for (let i = 0; i < SN * 3; i++) sp[i] = (Math.random() - .5) * SB * 2;
  const sGeo = new THREE.BufferGeometry(); sGeo.setAttribute('position', new THREE.BufferAttribute(sp, 3));
  const snow = new THREE.Points(sGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, transparent: true, opacity: .8, depthWrite: false }));
  scene.add(snow);

  // ---------- picking ----------
  const segDist = (x, z, p) => {
    let best = Infinity;
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1], vx = bx - ax, vz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / (vx * vx + vz * vz || 1)));
      best = Math.min(best, Math.hypot(x - ax - vx * t, z - az - vz * t));
    }
    return best;
  };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObject(ground)[0];
    if (!hit) return null;
    let best = null, bd = Math.max(25, hit.distance * .012);
    for (const f of [...lifts, ...pistes]) {
      const d = segDist(hit.point.x, hit.point.z, f.p) * (f.t === 'lift' ? .8 : 1);
      if (d < bd) { bd = d; best = f; }
    }
    return best;
  }
  const kindOf = f => `${LIFT[f.k] || 'Lift'}${f.s === 'open' ? '' : ' (kullanım dışı)'}`;
  const title = f => f.t === 'lift' ? (f.n || kindOf(f)) : (f.n ? pisteName(f.n) : `${DIFF[f.d].name} pist`);
  const brief = f => f.t === 'lift'
    ? `${title(f)} · ${fmt(f.bot)} → ${fmt(f.top)} m · ${km(f.len3)} km`
    : `${title(f)} · ${km(f.len3)} km · ${fmt(f.top - f.bot)} m düşüş`;

  // ---------- info card ----------
  let selected = null;
  function select(f, fly, group) {
    selected = f;
    const list = group || (f ? [f] : []);
    highlight(list);
    document.querySelectorAll('[data-id],[data-name]').forEach(b => b.classList.toggle('on', !!f && (b.dataset.id === f.id || (!!group && b.dataset.name === f.n))));
    if (!f) { $('info').style.display = 'none'; return; }
    const sum = (k) => list.reduce((s, g) => s + g[k], 0);
    const top = Math.max(...list.map(g => g.top)), bot = Math.min(...list.map(g => g.bot)), len3 = sum('len3'), len = sum('len');
    $('infot').innerHTML = `<i style="background:${f.t === 'lift' ? '#55657f' : DIFF[f.d].c}"></i>`;
    $('infot').append(title(f));
    const o = f.o || {};
    const rows = f.t === 'lift'
      ? [['Tip', o.kind || kindOf(f)], ['Alt istasyon', fmt(f.bot) + ' m'], ['Üst istasyon', fmt(f.top) + ' m'], ['Dikey', fmt(f.top - f.bot) + ' m'], ['Haritadaki uzunluk', fmt(f.len3) + ' m'], ['Resmî uzunluk', o.len], ['Yapım yılı', o.yr], ['Kapasite', (o.cap || f.cap) && fmt(o.cap || f.cap) + ' kişi/saat'], ['Kişi / taşıyıcı', f.occ], ['Durum', f.s === 'open' ? 'Çalışıyor (OSM)' : 'Kullanım dışı (OSM)']]
      : [['Zorluk', DIFF[f.d].label], ['Üst', fmt(top) + ' m'], ['Alt', fmt(bot) + ' m'], ['Dikey düşüş', fmt(top - bot) + ' m'], ['Uzunluk', fmt(len3) + ' m' + (list.length > 1 ? ` (${list.length} parça)` : '')], ['Resmî uzunluk', o.len], ['Not', o.note], ['Gece kayağı', f.night ? 'Var' : ''], ['Ortalama eğim', Math.atan((top - bot) / (len || 1)) * 57.3 > 0 ? (Math.atan((top - bot) / (len || 1)) * 57.3).toFixed(0) + '°' : '']];
    $('infod').innerHTML = rows.filter(r => r[1]).map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('')
      + (f.c === 'est' ? `<dd class="note">İsim, harita çizgisiyle uzunluk, yükseklik ve bölgeye göre eşleştirildi: en iyi tahmin.</dd>` : '');
    $('info').style.display = 'block';
    if (fly) flyToFeatures(list);
  }
  $('infox').addEventListener('click', () => select(null));
  document.addEventListener('click', e => {
    const b = e.target.closest('button[data-id],button[data-name]');
    if (!b) return;
    if (b.dataset.id) { const f = lifts.find(l => l.id === b.dataset.id); if (f) select(f, true); }
    else { const g = pistes.filter(p => p.n === b.dataset.name); if (g.length) select(g.reduce((a, c) => a.len > c.len ? a : c), true, g); }
    if (innerWidth < 720) $('scene').scrollIntoView?.();
  });

  // ---------- camera ----------
  let tween = null, ride = null;
  const target0 = (() => {
    const all = [...lifts, ...pistes];
    if (!all.length) return { c: [0, 0], dir: [0, -1] };
    let xs = 0, zs = 0, n = 0, topP = null, botP = null, tE = -1e9, bE = 1e9;
    for (const f of all) f.p.forEach((q, i) => { xs += q[0]; zs += q[1]; n++; if (f.e[i] > tE) { tE = f.e[i]; topP = q; } if (f.e[i] < bE) { bE = f.e[i]; botP = q; } });
    const dx = botP[0] - topP[0], dz = botP[1] - topP[1], l = Math.hypot(dx, dz) || 1;
    // how far the ski area itself reaches, so a big map frame (Sarıkamış's forest) doesn't push the default view out
    // (open lifts and pistes only, ignoring the farthest tenth: old lifts and stray ways)
    const ds = [...lifts.filter(l => l.s === 'open'), ...pistes].flatMap(f => f.p.map(q => Math.hypot(q[0] - xs / n, q[1] - zs / n))).sort((a, b) => a - b);
    const ext = ds[Math.floor(ds.length * .9)] || SPAN / 2;
    return { c: [xs / n, zs / n], dir: [dx / l, dz / l], span: Math.min(SPAN, Math.max(SPAN * .45, ext * 2.4)) };
  })();
  function flyTo(pos, target, ms = 1400) {
    if (reduce) ms = 0;
    tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, s: performance.now(), ms };
  }
  function flyToFeatures(list) {
    const xs = list.flatMap(f => f.p.map(q => q[0])), zs = list.flatMap(f => f.p.map(q => q[1]));
    const cx_ = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const ext = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs), 300);
    const tgt = new THREE.Vector3(cx_, Y(hAt(cx_, cz)), cz);
    const dir = camera.position.clone().sub(controls.target).setY(0).normalize();
    if (!dir.lengthSq()) dir.set(0, 0, -1);
    const dist = ext * 1.7 + 400;
    flyTo(tgt.clone().add(dir.multiplyScalar(dist)).setY(tgt.y + dist * .55), tgt);
  }
  const view = (sign, dist, h) => {
    const [cx_, cz] = target0.c, [dx, dz] = target0.dir, S = target0.span || SPAN;
    const tgt = new THREE.Vector3(cx_, Y(hAt(cx_, cz)), cz);
    return [new THREE.Vector3(cx_ + dx * sign * S * dist - dz * S * .25, tgt.y + S * h, cz + dz * sign * S * dist + dx * S * .25), tgt];
  };
  const views = {
    below: () => flyTo(...view(1, 1.05, .5)),
    summit: () => flyTo(...view(-1, .75, .38)),
    map: () => { const [, t] = view(1, 0, 0); flyTo(new THREE.Vector3(t.x, t.y + SPAN * 1.45, t.z + 1), t); },
  };
  for (const k in views) $('v-' + k).addEventListener('click', () => { stopRide(); views[k](); });

  const rideLift = (() => {
    const open = lifts.filter(l => l.s === 'open');
    const pickL = ks => open.filter(l => ks.includes(l.k)).sort((a, b) => b.len3 - a.len3)[0];
    return pickL(['gondola', 'cable_car']) || pickL(['chair_lift', 'mixed_lift']);
  })();
  if (!rideLift) $('v-ride').remove();
  else $('v-ride').textContent = `${rideLift.n || LIFT[rideLift.k]} ile yukarı çık`;
  function startRide() {
    select(rideLift, false);
    let p = drape(rideLift);
    if (rideLift.e[0] > rideLift.e[rideLift.e.length - 1]) p = p.reverse();
    ride = { curve: new THREE.CatmullRomCurve3(p), s: performance.now(), ms: reduce ? 1 : Math.max(20000, rideLift.len3 * 14) };
    controls.enabled = false; tween = null;
    $('ride').style.display = 'block'; $('v-ride').classList.add('on');
  }
  function stopRide() {
    if (!ride) return;
    ride = null; controls.enabled = true;
    const dir = new THREE.Vector3(); camera.getWorldDirection(dir);
    controls.target.copy(camera.position).add(dir.multiplyScalar(600));
    $('ride').style.display = 'none'; $('v-ride')?.classList.remove('on');
  }
  $('v-ride')?.addEventListener('click', () => ride ? stopRide() : startRide());
  $('ride').addEventListener('click', stopRide);

  // ---------- inputs ----------
  const save = () => window.claude?.hot?.snapshot?.(() => ({ ...st }));
  $('time').value = st.time; $('ex').value = st.ex; $('lab').checked = st.lab; $('snow').checked = st.snow; $('spin').checked = st.spin;
  $('exo').textContent = st.ex.toFixed(1);
  $('time').addEventListener('input', e => { st.time = +e.target.value; setSun(); save(); });
  $('ex').addEventListener('input', e => {
    const old = st.ex; st.ex = +e.target.value; $('exo').textContent = st.ex.toFixed(1);
    const k = st.ex / old; controls.target.y *= k; camera.position.y *= k;
    shapeTerrain(); placeTrees(); buildLifts(); if (selected) highlight(hls.length > 1 ? pistes.filter(p => p.n === selected.n) : [selected]); save();
  });
  $('lab').addEventListener('change', e => { st.lab = e.target.checked; save(); });
  $('snow').addEventListener('change', e => { st.snow = e.target.checked; save(); });
  $('spin').addEventListener('change', e => { st.spin = e.target.checked; save(); });

  const tip = $('tip');
  let hoverEv = null, down = null;
  renderer.domElement.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') hoverEv = e; });
  renderer.domElement.addEventListener('pointerleave', () => { hoverEv = null; tip.style.display = 'none'; });
  renderer.domElement.addEventListener('pointerdown', e => { down = [e.clientX, e.clientY]; tip.style.display = 'none'; hoverEv = null; });
  renderer.domElement.addEventListener('pointerup', e => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6) return;
    if (TR.mode === 'tr') { trPick(e); return; }
    const f = pick(e);
    if (f && f.t === 'piste' && f.n) select(f, false, pistes.filter(p => p.n === f.n));
    else if (f || !ride) select(f, false);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape') { stopRide(); select(null); } });

  // ---------- zoomed-out Turkey view ----------
  // Pulling the camera back past FAR fades through clouds into a relief map of
  // Turkey (1 unit = 1 km) with every resort as a pin. Diving into a pin comes
  // back down into this resort, or opens that resort's page.
  const FADE0 = SPAN * 2.2, FAR = SPAN * 3.2, EXT = 8, SLAB = 22;
  controls.maxDistance = FAR;
  const TR = { mode: 'resort', shadow: null, scene: null, cam: null, ctl: null, tw: null, pins: [], marks: [], ring: null, busy: false };
  const trLabels = document.createElement('div'); trLabels.id = 'trlabels'; trLabels.style.display = 'none'; document.body.appendChild(trLabels);
  const hud = document.createElement('div'); hud.id = 'trhud'; hud.hidden = true;
  hud.innerHTML = `<p><b>Türkiye'deki kayak merkezleri</b><span>Bir merkeze tıklayın · rakam son MGM kar ölçümü</span></p><a href="${location.protocol === 'file:' ? '../index.html' : '../'}">Ana sayfa</a><button type="button">${esc(cfg.name || 'Merkez')} haritasına dön</button>`;
  document.body.appendChild(hud);
  const sph = new THREE.Spherical();
  let DEM = null;
  const trXZ = (lat, lon) => [(lon - (DEM.lon0 + DEM.lon1) / 2) * DEM.kx, ((DEM.lat0 + DEM.lat1) / 2 - lat) * DEM.ky];
  const demAt = (gx, gy) => {
    gx = Math.max(0, Math.min(DEM.cols - 1.001, gx)); gy = Math.max(0, Math.min(DEM.rows - 1.001, gy));
    const i = gy | 0, j = gx | 0, fx = gx - j, fy = gy - i, g = DEM.g, C_ = DEM.cols;
    return (g[i * C_ + j] * (1 - fx) * (1 - fy) + g[i * C_ + j + 1] * fx * (1 - fy) + g[(i + 1) * C_ + j] * (1 - fx) * fy + g[(i + 1) * C_ + j + 1] * fx * fy) * DEM.step;
  };
  const trH = (lat, lon) => demAt((lon - DEM.lon0) / (DEM.lon1 - DEM.lon0) * (DEM.cols - 1), (DEM.lat1 - lat) / (DEM.lat1 - DEM.lat0) * (DEM.rows - 1));
  const CITIES = [['İstanbul', 41.01, 28.98], ['Ankara', 39.93, 32.86], ['İzmir', 38.42, 27.14], ['Antalya', 36.89, 30.71], ['Konya', 37.87, 32.48],
    ['Trabzon', 41.0, 39.72], ['Samsun', 41.29, 36.33], ['Diyarbakır', 37.91, 40.24], ['Van', 38.5, 43.38], ['Adana', 37.0, 35.32], ['Sivas', 39.75, 37.02]];

  const isDark = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  function themeTurkey() {
    if (!TR.scene) return;
    // Turkey hangs in the same sky as the resort (the page's sky gradient shows through)
    TR.shadow.material.opacity = isDark() ? .75 : .42;
  }
  addEventListener('temachange', themeTurkey);

  function buildTurkey() {
    DEM = window.TR_DEM;
    const bin = atob(DEM.h), raw = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) raw[i] = bin.charCodeAt(i);
    const Cc = DEM.cols, Rr = DEM.rows, Wk = (DEM.lon1 - DEM.lon0) * DEM.kx, Dk = (DEM.lat1 - DEM.lat0) * DEM.ky;
    // soften the 1 km grid so ridges read as relief rather than spikes; sea stays sea
    DEM.g = new Uint8Array(raw.length);
    for (let y = 0; y < Rr; y++) for (let x = 0; x < Cc; x++) {
      const i = y * Cc + x; if (!raw[i]) continue;
      let sum = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const yy = y + dy, xx = x + dx; if (yy < 0 || xx < 0 || yy >= Rr || xx >= Cc) continue;
        const w = dx || dy ? 1 : 2; sum += raw[yy * Cc + xx] * w; n += w;
      }
      DEM.g[i] = Math.max(1, Math.round(sum / n));
    }
    const s3 = new THREE.Scene();
    s3.fog = new THREE.Fog(0xe6edf4, 2600, 6200);
    const cam = new THREE.PerspectiveCamera(42, camera.aspect, 1, 12000);
    const ctl = new THREE.OrbitControls(cam, renderer.domElement);
    Object.assign(ctl, { enabled: false, enableDamping: true, maxPolarAngle: Math.PI * .44, minDistance: 4, maxDistance: 2800 });
    mapLike(ctl);

    // Turkey's outline in texture pixels and in scene units
    const TWt = Cc * 3, THt = Rr * 3;
    const tpx = (lo, la) => [(lo - DEM.lon0) / (DEM.lon1 - DEM.lon0) * TWt, (DEM.lat1 - la) / (DEM.lat1 - DEM.lat0) * THt];
    const outline = (ctx, f) => { ctx.beginPath(); for (const r of DEM.rings) r.forEach(([lo, la], i) => { const [X, Yy] = f(lo, la); i ? ctx.lineTo(X, Yy) : ctx.moveTo(X, Yy); }); ctx.closePath(); };
    const mk = (w = TWt, h = THt) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

    // relief colours: sage lowlands, wheat plateau, warm stone, snow on the high ground
    const cv = mk(), a = cv.getContext('2d'), iv = a.createImageData(TWt, THt);
    const STOPS = [[0, [151, 178, 128]], [450, [184, 196, 146]], [1000, [214, 204, 160]], [1600, [196, 174, 140]], [2300, [170, 154, 140]]];
    for (let y = 0; y < THt; y++) for (let x = 0; x < TWt; x++) {
      const h = demAt(x / (TWt - 1) * (Cc - 1), y / (THt - 1) * (Rr - 1)), o = (y * TWt + x) * 4;
      let c;
      {
        let i = 1; while (i < STOPS.length - 1 && STOPS[i][0] < h) i++;
        const [h0, c0] = STOPS[i - 1], [h1, c1] = STOPS[i], k = Math.max(0, Math.min(1, (h - h0) / (h1 - h0)));
        c = c0.map((v, j) => v + (c1[j] - v) * k);
        const sn = Math.max(0, Math.min(1, (h - 1550) / 750)) * .92;   // winter: snow on the high plateau and mountains
        c = c.map(v => v + (250 - v) * sn);
      }
      iv.data.set([c[0], c[1], c[2], 255], o);
    }
    a.putImageData(iv, 0, 0);
    // keep only Turkey: everything outside the outline becomes transparent and is cut away
    a.globalCompositeOperation = 'destination-in'; a.fillStyle = '#000'; outline(a, tpx); a.fill();
    a.globalCompositeOperation = 'source-over';
    a.strokeStyle = 'rgba(255,255,255,.55)'; a.lineWidth = 2; a.lineJoin = 'round'; outline(a, tpx); a.stroke();
    const tx = new THREE.CanvasTexture(cv); tx.encoding = THREE.sRGBEncoding; tx.anisotropy = renderer.capabilities.getMaxAnisotropy();

    const geo = new THREE.PlaneGeometry(Wk, Dk, Cc - 1, Rr - 1); geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let k = 0; k < Cc * Rr; k++) pos.setY(k, .6 + DEM.g[k] * DEM.step / 1000 * EXT);
    geo.computeVertexNormals();
    s3.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tx, roughness: .95, alphaTest: .5 })));

    // the land as a cut slab: Turkey's outline extruded downwards, like a museum relief model
    const shapes = DEM.rings.map(r => new THREE.Shape(r.map(([lo, la]) => new THREE.Vector2(...trXZ(la, lo)))));
    const slab = new THREE.ExtrudeGeometry(shapes, { depth: SLAB, bevelEnabled: false, curveSegments: 1 });
    slab.rotateX(Math.PI / 2);                                // shape (x, z) at y = 0, extruded down to -SLAB
    const side = new THREE.MeshStandardMaterial({ color: new THREE.Color(0xc9b79c).convertSRGBToLinear(), roughness: 1 });
    s3.add(new THREE.Mesh(slab, side));
    // soft shadow under the slab
    const SW = 512, SH = Math.round(SW * Dk / Wk), sc = mk(SW, SH), sx = sc.getContext('2d'), pad = 1.12;
    sx.filter = 'blur(10px)'; sx.fillStyle = '#000';
    outline(sx, (lo, la) => { const [X, Z] = trXZ(la, lo); return [SW / 2 + X / (Wk * pad) * SW, SH / 2 + Z / (Dk * pad) * SH]; }); sx.fill();
    const stx = new THREE.CanvasTexture(sc);
    TR.shadow = new THREE.Mesh(new THREE.PlaneGeometry(Wk * pad, Dk * pad).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: stx, transparent: true, depthWrite: false, opacity: .42, color: 0x0a1424 }));
    TR.shadow.position.set(18, -SLAB - 70, 30); s3.add(TR.shadow);

    s3.add(new THREE.HemisphereLight(0xeef3ff, 0x7a7266, .8));
    const sunT = new THREE.DirectionalLight(0xfff2e2, 1.7); sunT.position.set(-900, 520, -650); s3.add(sunT);
    const fill = new THREE.DirectionalLight(0xbcd0ff, .35); fill.position.set(800, 300, 700); s3.add(fill);

    // resort pins
    const cBlue0 = new THREE.Color(0xa9d6ff), cBlue1 = new THREE.Color(0x1c47c4);
    for (const r of window.TR_RES || []) {
      const [x, z] = trXZ(r.lat, r.lon), y = trH(r.lat, r.lon) / 1000 * EXT, me = r.s === cfg.slug;
      const col = me ? new THREE.Color(0xd6246e) : r.cm == null ? new THREE.Color(0x8a96a8) : cBlue0.clone().lerp(cBlue1, Math.min(1, r.cm / 150));
      const hgt = 14 + Math.sqrt(r.km) * 3.5, rad = 4 + Math.sqrt(r.km) * .55;
      const mat = new THREE.MeshStandardMaterial({ color: col, roughness: .35, emissive: col, emissiveIntensity: .25 });
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(.8, .8, hgt, 6), mat); stick.position.set(x, y + hgt / 2, z);
      const head = new THREE.Mesh(new THREE.SphereGeometry(rad, 18, 12), mat); head.position.set(x, y + hgt + rad * .7, z);
      s3.add(stick, head);
      const el = document.createElement('button'); el.type = 'button'; el.className = 'trl' + (me ? ' me' : '');
      el.innerHTML = `<b>${esc(r.n)}</b>` + (r.cm != null ? `<span>${r.cm} cm</span>` : '');
      trLabels.appendChild(el);
      const pin = { r, x, y, z, top: y + hgt + rad * 1.8, head, stick, el, me };
      head.userData.pin = pin; el.addEventListener('click', () => dive(pin));
      TR.pins.push(pin);
      if (me) {
        TR.ring = new THREE.Mesh(new THREE.RingGeometry(7, 9.5, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xd6246e, transparent: true, depthWrite: false }));
        TR.ring.position.set(x, y + 1.5, z); s3.add(TR.ring);
      }
    }
    TR.pins.sort((p, q) => (q.me - p.me) || (q.r.km - p.r.km));
    for (const [n, la, lo] of CITIES) {
      const el = document.createElement('div'); el.className = 'trc'; el.textContent = n; trLabels.appendChild(el);
      const [x, z] = trXZ(la, lo); TR.marks.push({ el, x, z, top: trH(la, lo) / 1000 * EXT + 2 });
    }
    // everything but the lights goes in one group whose height scale follows the camera (see trSY)
    const world = new THREE.Group();
    for (const o of [...s3.children]) if (!o.isLight) world.add(o);
    s3.add(world);
    Object.assign(TR, { scene: s3, cam, ctl, world });
    themeTurkey();
    resize();
  }

  function orbitTween(t1, r1, ph1, th1, ms, done, fade) {
    sph.setFromVector3(TR.cam.position.clone().sub(TR.ctl.target));
    let d = th1 == null ? 0 : th1 - sph.theta; d = Math.atan2(Math.sin(d), Math.cos(d));
    return { t0: TR.ctl.target.clone(), t1, r0: sph.radius, r1, ph0: sph.phi, ph1: ph1 == null ? sph.phi : ph1, th0: sph.theta, th1: sph.theta + d, s: performance.now(), ms: reduce ? 1 : ms, done, fade };
  }
  function stepTween(now_) {
    const w = TR.tw, k = Math.min(1, (now_ - w.s) / w.ms), e = ease(k);
    // the target moves in step with the radius: barely while close to the ground, mostly while high up
    const r = w.r0 * Math.pow(w.r1 / w.r0, e), kt = Math.abs(w.r1 - w.r0) > 1 ? (r - w.r0) / (w.r1 - w.r0) : e;
    TR.ctl.target.lerpVectors(w.t0, w.t1, w.fade === 'in' ? Math.min(1, kt * 1.2) : kt);
    // big zooms arc through a near top-down view half-way, as Google Earth does
    sph.set(r, Math.max(.12, w.ph0 + (w.ph1 - w.ph0) * e - (w.arc ? Math.sin(Math.PI * e) * .45 : 0)), w.th0 + (w.th1 - w.th0) * e);
    TR.cam.position.setFromSpherical(sph).add(TR.ctl.target); TR.cam.lookAt(TR.ctl.target);
    if (w.fade === 'out') setClouds(1 - k * 2.4); else if (w.fade === 'in') setClouds((k - .55) / .4);
    if (k >= 1) { TR.tw = null; TR.ctl.update(); w.done?.(); }
  }
  const overview = () => {
    const narrow = camera.aspect < 1;
    // the info panel is hidden in this view, so Turkey sits in the middle of the screen;
    // far enough back that its whole width (~1,700 km) fits, looking more steeply down on phones
    const half = Math.atan(Math.tan(21 * Math.PI / 180) * camera.aspect), r = Math.max(1250, (narrow ? 660 : 900) / Math.tan(half));
    TR.ctl.maxDistance = Math.max(2800, r * 1.15); TR.scene.fog.near = r + 1200; TR.scene.fog.far = r + 4500;
    return [new THREE.Vector3(60, 0, narrow ? 30 : 60), r, narrow ? .6 : .78, 0];
  };
  // The resort map itself, shrunk 1:1000, sits at its real place on the Turkey relief, so pulling
  // back is one continuous zoom: same camera angle, same sky, and the country appears around it.
  let trData = null, cloudIn = arrival === 'ustten';
  const loadTurkey = () => trData || (trData = Promise.all([loadScript('../data/turkiye.js'), loadScript(`../data/merkezler.js?h=${Math.floor(Date.now() / 36e5)}`)])
    .catch(e => { trData = null; throw e; }));
  const tile = { group: null, o: new THREE.Vector3() };
  function makeTile() {
    if (tile.group) TR.world.remove(tile.group);
    const g = new THREE.Group();
    g.add(new THREE.Mesh(ground.geometry, ground.material), new THREE.Mesh(skirt.geometry, skirt.material), liftGroup.clone());
    if (trees) {
      const tm = new THREE.InstancedMesh(trees.mesh.geometry, trees.mesh.material, trees.mesh.count);
      tm.instanceMatrix = trees.mesh.instanceMatrix; tm.instanceColor = trees.mesh.instanceColor; tm.frustumCulled = false; g.add(tm);
    }
    g.scale.setScalar(1 / 1000);
    // rest the tile's base on the highest ground under its footprint
    const [ox, oz] = trXZ(meta.lat, meta.lon);
    let top = 0;
    for (const fx of [-.5, 0, .5]) for (const fz of [-.5, 0, .5]) {
      const la = meta.lat - fz * D / 111132, lo = meta.lon + fx * W / (111320 * Math.cos(meta.lat * Math.PI / 180));
      top = Math.max(top, trH(la, lo) / 1000 * EXT);
    }
    tile.o.set(ox, top + SPAN * .04 / 1000 + .15, oz);
    g.position.copy(tile.o);
    TR.world.add(g); tile.group = g;
    const meP = TR.pins.find(q => q.me);
    if (meP) {
      meP.head.visible = meP.stick.visible = false;          // the tile marks this resort
      Object.assign(meP, { x: ox, z: oz, y: tile.o.y, top: tile.o.y + (Y(hAt(0, 0)) / 1000) + 2 });
      TR.ring.position.set(ox, tile.o.y - SPAN * .04 / 1000, oz);
    }
  }
  // Height exaggeration of the Turkey relief by camera distance (km): the resort's own up close,
  // where the tile takes over seamlessly, rising to EXT for the whole-country view
  const syOf = r => { const k = Math.max(0, Math.min(1, Math.log(r / 30) / Math.log(900 / 30))), e = st.ex + (EXT - st.ex) * k * k * (3 - 2 * k); return e / EXT; };
  function trSY(sy) {
    TR.world.scale.y = sy;
    if (tile.group) tile.group.scale.set(1 / 1000, 1 / 1000 / sy, 1 / 1000);   // the tile stays true to the resort view
  }
  const toTR = (v, sy) => new THREE.Vector3(tile.o.x + v.x / 1000, tile.o.y * sy + v.y / 1000, tile.o.z + v.z / 1000);
  async function enterTurkey(fromAbove) {
    if (TR.mode !== 'resort' || TR.busy) return;
    TR.busy = true; stopRide(); select(null); tween = null;
    try { await loadTurkey(); }
    catch (e) { TR.busy = false; views.below(); toast('Türkiye haritası yüklenemedi. Bağlantınızı kontrol edip yeniden deneyin.'); return; }
    if (!TR.scene) buildTurkey();
    makeTile();
    // hand the camera over exactly where it is, scaled 1:1000
    const sy0 = syOf(camera.position.distanceTo(controls.target) / 1000); trSY(sy0);
    TR.ctl.target.copy(toTR(controls.target, sy0));
    TR.cam.position.copy(toTR(camera.position, sy0));
    TR.cam.lookAt(TR.ctl.target);
    TR.scene.fog.color.copy(scene.fog.color);
    setClouds(0);
    TR.mode = 'tr'; controls.enabled = false; TR.ctl.enabled = true; document.body.classList.add('trmode');
    $('labels').style.display = 'none'; trLabels.style.display = ''; hud.hidden = false; $('v-tr').classList.add('on');
    snow.visible = false; tip.style.display = 'none';
    const [t1, r1, ph1, th1] = overview();
    TR.tw = orbitTween(t1, r1, ph1, th1, fromAbove ? 2600 : 3400, null); TR.tw.arc = true;
    TR.busy = false;
  }
  function dive(pin) {
    if (TR.tw?.dive) return;
    if (pin.me) {
      // fly to where the resort view will pick up: the default view's target, from far above
      const [, t1] = view(1, innerWidth < 720 ? 1.35 : 1.05, innerWidth < 720 ? .62 : .5);
      TR.tw = orbitTween(toTR(t1, syOf(FAR * .95 / 1000)), FAR * .95 / 1000, .9, null, 2600, exitTurkey); TR.tw.arc = true;
    } else {
      pin.head.visible = pin.stick.visible = false;  // don't fly through the marker
      setTimeout(() => { pin.head.visible = pin.stick.visible = true; }, 4000);
      TR.tw = orbitTween(new THREE.Vector3(pin.x, pin.y * syOf(26), pin.z), 26, .95, null, 2200, () => (location.href = pageUrl(pin.r.s) + '#ustten'), 'in');
    }
    TR.tw.dive = true;
  }
  function exitTurkey() {
    sph.setFromVector3(TR.cam.position.clone().sub(TR.ctl.target));
    TR.mode = 'resort'; TR.ctl.enabled = false; controls.enabled = true; document.body.classList.remove('trmode');
    hud.hidden = true; trLabels.style.display = 'none'; $('labels').style.display = ''; $('v-tr').classList.remove('on');
    descend(sph.theta);
  }
  // Start high above the resort, inside the clouds, and come down to the default view.
  function descend(th) {
    const [p1, t1] = view(1, innerWidth < 720 ? 1.35 : 1.05, innerWidth < 720 ? .62 : .5);
    const s1 = new THREE.Spherical().setFromVector3(p1.clone().sub(t1));
    if (th == null) th = s1.theta;
    camera.position.copy(t1).add(new THREE.Vector3().setFromSphericalCoords(FAR * .95, .9, th));
    controls.target.copy(t1); controls.update();
    flyTo(t1.clone().add(new THREE.Vector3().setFromSphericalCoords(s1.radius, s1.phi, th)), t1, 2800);
  }
  function toast(msg) {
    const t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'alert'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(() => t.remove(), 6000);
  }
  // mobile: the info sheet can shrink to give the map more room
  const sheet = $('sheet');
  sheet?.addEventListener('click', () => {
    const min = $('panel').classList.toggle('min');
    sheet.textContent = min ? 'Bilgileri göster' : 'Haritayı büyüt';
    sheet.setAttribute('aria-expanded', String(!min));
  });
  hud.querySelector('button').addEventListener('click', () => { const p = TR.pins.find(q => q.me); if (p) dive(p); });
  $('v-tr').addEventListener('click', () => {
    if (TR.mode === 'tr') { const p = TR.pins.find(q => q.me); if (p) dive(p); return; }
    stopRide();
    const dir = camera.position.clone().sub(controls.target).normalize();
    flyTo(controls.target.clone().add(dir.multiplyScalar(FAR)), controls.target.clone(), 1600);
    tween.out = true;
  });
  function trPick(ev) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set((ev.clientX - r.left) / r.width * 2 - 1, -(ev.clientY - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, TR.cam);
    const hit = ray.intersectObjects(TR.pins.map(p => p.head))[0];
    if (hit) dive(hit.object.userData.pin);
  }
  function placeTrLabels() {
    const w = host.clientWidth, h = host.clientHeight, taken = [];
    for (const L of [...TR.pins, ...TR.marks]) {
      v3.set(L.x, L.top * TR.world.scale.y, L.z).project(TR.cam);
      const vis = v3.z < 1 && Math.abs(v3.x) < 1.05 && Math.abs(v3.y) < 1.05;
      if (!vis) { L.el.style.display = 'none'; continue; }
      L.el.style.display = '';
      const x = (v3.x + 1) / 2 * w, y = (1 - v3.y) / 2 * h, lw = L.w || (L.w = L.el.offsetWidth || 80);
      if (taken.some(q => Math.abs(q[0] - x) < (q[2] + lw) / 2 + 3 && Math.abs(q[1] - y) < 24)) { L.el.style.display = 'none'; continue; }
      taken.push([x, y, lw]);
      L.el.style.left = x + 'px'; L.el.style.top = y + 'px';
    }
  }
  function turkeyFrame(now_) {
    if (TR.tw) stepTween(now_);
    else {
      TR.ctl.update(); keepOnMap();
      // zooming all the way in near a pin dives into it
      const dd = TR.cam.position.distanceTo(TR.ctl.target);
      if (tile.group && dd < FAR * .9 / 1000 && Math.hypot(TR.ctl.target.x - tile.o.x, TR.ctl.target.z - tile.o.z) < SPAN / 1000) dive(TR.pins.find(q => q.me));
      else if (dd < 34) {
        const t = TR.ctl.target, near = TR.pins.filter(p => !p.me).reduce((b, p) => Math.hypot(p.x - t.x, p.z - t.z) < Math.hypot(b.x - t.x, b.z - t.z) ? p : b, TR.pins[0]);
        if (near && Math.hypot(near.x - t.x, near.z - t.z) < 60) dive(near);
      }
    }
    const dist = TR.cam.position.distanceTo(TR.ctl.target);
    // pins are for the country view; close in they would tower over the tile
    for (const p of TR.pins) if (!p.me) p.head.visible = p.stick.visible = dist > 260;
    if (TR.ring) { const k = (now_ / 1600) % 1, b = Math.min(1, Math.max(SPAN / 1000 / 16, dist / 900)); TR.ring.scale.setScalar(b * (1 + k * 2.2)); TR.ring.material.opacity = .9 * (1 - k); }
    const az = Math.atan2(TR.cam.position.x - TR.ctl.target.x, TR.cam.position.z - TR.ctl.target.z);
    $('needle').style.transform = `rotate(${az}rad)`;
    trSY(syOf(TR.cam.position.distanceTo(TR.ctl.target)));
    placeTrLabels();
    renderer.render(TR.scene, TR.cam);
  }

  // ---------- forest ----------
  // Individual 3D pines where the satellite land cover says there are trees, kept out
  // of the pistes and lift lines. Sarıkamış's Scots pines (sarıçam) are the model:
  // a straight orange-brown trunk, a narrow dark crown and snow on the top.
  // built after the map is on screen, in slices, so it never holds up the first paint
  let trees = null, treeGen = 0;
  async function makeTrees() {
    if (!forest) return;
    let t0 = performance.now();
    const pause = async () => { if (performance.now() - t0 > 10) { await yieldTask(); t0 = performance.now(); } };
    const parts = [
      [new THREE.CylinderGeometry(.35, .55, 7, 5).translate(0, 3.5, 0), 0xb8683c],
      [new THREE.ConeGeometry(3.6, 13, 7).translate(0, 11, 0), 0x2b4836],
      [new THREE.ConeGeometry(2.9, 7, 7).translate(0, 13.5, 0), 0x3a5c45],
      [new THREE.ConeGeometry(1.9, 5.5, 7).translate(0, 18.2, 0), 0xe6edf1],
    ];
    const pos = [], nor = [], col = [], c = new THREE.Color();
    for (const [g0, hex] of parts) {
      const g = g0.toNonIndexed(); c.setHex(hex).convertSRGBToLinear();
      pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array);
      for (let i = 0; i < g.attributes.position.count; i++) col.push(c.r, c.g, c.b);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.scale(1.5, 1.5, 1.5);                                // a touch larger than life so they read from afar

    // clearings: pistes and lift lines, drawn at the grid's resolution
    const bc = document.createElement('canvas'); bc.width = forest.cols; bc.height = forest.rows;
    const bx = bc.getContext('2d'), toG = q => [(q[0] + W / 2) / forest.res, (q[1] + D / 2) / forest.res];
    bx.lineCap = bx.lineJoin = 'round'; bx.strokeStyle = bx.fillStyle = '#000';
    const line = (pts, w) => { bx.beginPath(); pts.forEach((q, i) => { const [a, b] = toG(q); i ? bx.lineTo(a, b) : bx.moveTo(a, b); }); bx.lineWidth = w / forest.res; bx.stroke(); };
    for (const p of pistes) { line(p.p, p.area ? 12 : 40); if (p.area) { bx.closePath(); bx.fill(); } }
    for (const l of lifts) line(l.p, 18);
    const block = bx.getImageData(0, 0, forest.cols, forest.rows).data;
    const clear = (x, z) => { const cc = Math.floor((x + W / 2) / forest.res), rr = Math.floor((z + D / 2) / forest.res); return block[(rr * forest.cols + cc) * 4 + 3] > 0; };

    let cells = 0; for (let i = 0, n = forest.cols * forest.rows; i < n; i++) cells += forest.bit(i);
    const cap = innerWidth < 720 ? 16000 : 45000, area = cells * forest.res * forest.res;
    const gap = Math.max(12, Math.sqrt(area / cap));
    const spots = [];
    for (let z = -D / 2 + gap / 2; z < D / 2; z += gap) for (let x = -W / 2 + gap / 2, first = true; x < W / 2; x += gap) {
      if (first) { first = false; await pause(); }
      const px_ = x + (hash(x, z) - .5) * gap * .9, pz = z + (hash(z, x) - .5) * gap * .9;
      if (Math.abs(px_) > W / 2 - 4 || Math.abs(pz) > D / 2 - 4 || !forest.at(px_, pz) || clear(px_, pz)) continue;
      spots.push([px_, pz, .7 + hash(px_ + 7, pz) * .6, hash(pz + 3, px_) * 6.3, .88 + hash(px_, pz + 9) * .24]);
    }
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), spots.length);
    spots.forEach((t, i) => mesh.setColorAt(i, c.setScalar(t[4])));
    mesh.frustumCulled = false;
    trees = { mesh, spots };
    await placeTrees();
    scene.add(mesh);
  }
  async function placeTrees() {
    if (!trees) return;
    const gen = ++treeGen, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
    let t0 = performance.now();
    for (let i = 0; i < trees.spots.length; i++) {
      if (performance.now() - t0 > 10) { await yieldTask(); t0 = performance.now(); if (gen !== treeGen) return; }
      const [x, z, k, a] = trees.spots[i];
      v.set(x, Y(hAt(x, z)) - 1, z); q.setFromAxisAngle(up, a); sc.setScalar(k);
      trees.mesh.setMatrixAt(i, m4.compose(v, q, sc));
    }
    trees.mesh.instanceMatrix.needsUpdate = true;
  }

  // ---------- map navigation ----------
  // Zooming goes towards the point under the cursor (wheel, double-click), the +/− buttons
  // zoom on the middle of the view, and the compass turns the map back to north.
  const navNow = () => TR.mode === 'tr' ? { cam: TR.cam, ctl: TR.ctl } : { cam: camera, ctl: controls };
  const flat = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  function groundAt(cx_, cy) {
    const r = renderer.domElement.getBoundingClientRect(), { cam } = navNow();
    ndc.set((cx_ - r.left) / r.width * 2 - 1, -(cy - r.top) / r.height * 2 + 1);
    ray.setFromCamera(ndc, cam);
    if (TR.mode === 'tr') return ray.ray.intersectPlane(flat, new THREE.Vector3());
    return ray.intersectObject(ground)[0]?.point || null;
  }
  function zoomAt(f, P, ms = 0) {
    const { cam, ctl } = navNow();
    if (TR.mode !== 'tr' && (ride || !controls.enabled)) return;
    const d = cam.position.distanceTo(ctl.target), d1 = Math.max(ctl.minDistance, Math.min(ctl.maxDistance, d * f));
    f = d1 / d; P = P || ctl.target.clone();
    const pos = P.clone().add(cam.position.clone().sub(P).multiplyScalar(f));
    const tgt = P.clone().add(ctl.target.clone().sub(P).multiplyScalar(f));
    if (TR.mode !== 'tr') { const dy = Y(hAt(tgt.x, tgt.z)) - tgt.y; tgt.y += dy; pos.y += dy; }   // keep the pivot on the ground
    if (ms && TR.mode !== 'tr') { flyTo(pos, tgt, ms); return; }
    if (TR.mode === 'tr') TR.tw = null; else tween = null;
    cam.position.copy(pos); ctl.target.copy(tgt); ctl.update();
  }
  renderer.domElement.addEventListener('wheel', e => {
    e.preventDefault(); e.stopImmediatePropagation();      // replaces OrbitControls' zoom-to-centre
    if (TR.tw?.dive) return;
    const dy = e.deltaY * (e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1);
    zoomAt(Math.exp(Math.max(-300, Math.min(300, dy)) * .0018), groundAt(e.clientX, e.clientY));
  }, { capture: true, passive: false });
  renderer.domElement.addEventListener('dblclick', e => { const P = groundAt(e.clientX, e.clientY); if (P) zoomAt(e.shiftKey ? 2 : .45, P, 450); });
  $('zin').addEventListener('click', () => zoomAt(.55, null, 350));
  $('zout').addEventListener('click', () => zoomAt(1.8, null, 350));
  $('compass').addEventListener('click', () => {
    const { cam, ctl } = navNow(), sp = new THREE.Spherical().setFromVector3(cam.position.clone().sub(ctl.target));
    if (TR.mode === 'tr') { TR.tw = orbitTween(ctl.target.clone(), sp.radius, sp.phi, 0, 700); return; }
    stopRide(); sp.theta = 0; flyTo(ctl.target.clone().add(new THREE.Vector3().setFromSpherical(sp)), ctl.target.clone(), 700);
  });
  addEventListener('keydown', e => {
    if (e.target.closest?.('input,select,textarea') || e.metaKey || e.ctrlKey) return;
    if (e.key === '+' || e.key === '=') zoomAt(.6, null, 250);
    else if (e.key === '-' || e.key === '_') zoomAt(1.65, null, 250);
  });
  controls.listenToKeyEvents?.(window);                    // arrow keys pan
  // keep the view over the map, so it can't be dragged off into empty sky
  function keepOnMap() {
    const { cam, ctl } = navNow(), t = ctl.target;
    const [hx, hz] = TR.mode === 'tr' ? [900, 420] : [W / 2, D / 2];
    const nx = Math.max(-hx, Math.min(hx, t.x)), nz = Math.max(-hz, Math.min(hz, t.z));
    if (nx !== t.x || nz !== t.z) { cam.position.x += nx - t.x; cam.position.z += nz - t.z; t.x = nx; t.z = nz; }
  }

  // ---------- my location ----------
  // Live position from the device, shown as a blue dot with the nearest lift and
  // piste. It is used only in this page and never sent anywhere.
  const MY_ = 111132, MX_ = 111320 * Math.cos(meta.lat * Math.PI / 180);
  const meGroup = new THREE.Group(); meGroup.visible = false; scene.add(meGroup);
  const onTop = (geo, color, order, extra = {}) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, ...extra })); m.renderOrder = order; return m; };
  const meHalo = onTop(new THREE.SphereGeometry(13, 20, 14), 0xffffff, 20);
  const meDot = onTop(new THREE.SphereGeometry(9, 20, 14), 0x1a73e8, 21);
  const mePulse = onTop(new THREE.RingGeometry(.8, 1, 48).rotateX(-Math.PI / 2), 0x1a73e8, 19, { side: THREE.DoubleSide });
  const meBeam = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 140, 8).translate(0, 70, 0), new THREE.MeshBasicMaterial({ color: 0x1a73e8, transparent: true, opacity: .5 }));
  meGroup.add(meBeam, meHalo, meDot, mePulse);
  const mehud = document.createElement('div'); mehud.id = 'mehud'; mehud.hidden = true; mehud.setAttribute('role', 'status');
  $('panel').after(mehud);
  let watch = null, me = null, firstFix = true;
  const meters = d => d < 1000 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : `${km(d)} km`;
  function nearestTo(x, z) {
    let lift = null, ld = Infinity, end = '', pis = null, pd = Infinity;
    for (const l of lifts) {
      if (l.s !== 'open') continue;
      const lowFirst = l.e[0] <= l.e[l.e.length - 1];
      for (const [q, bottom] of [[l.p[0], lowFirst], [l.p[l.p.length - 1], !lowFirst]]) {
        const d = Math.hypot(q[0] - x, q[1] - z);
        if (d < ld) { ld = d; lift = l; end = bottom ? 'alt istasyonu' : 'üst istasyonu'; }
      }
    }
    for (const p of pistes) { const d = segDist(x, z, p.p); if (d < pd) { pd = d; pis = p; } }
    return { lift, ld, end, pis, pd };
  }
  function onPos(p) {
    const { latitude: la, longitude: lo, accuracy: acc } = p.coords;
    const x = (lo - meta.lon) * MX_, z = (meta.lat - la) * MY_;
    if (Math.max(Math.abs(x) - W / 2, Math.abs(z) - D / 2) > 300) {
      stopLocate();
      toast(`Bu haritanın dışındasınız: ${cfg.name || 'merkez'} kuş uçuşu ${fmt(Math.hypot(x, z) / 1000)} km uzakta. Size yakın merkezler için ana sayfadaki “Konumuma göre öner”i kullanın.`);
      return;
    }
    me = { x: Math.max(-W / 2, Math.min(W / 2, x)), z: Math.max(-D / 2, Math.min(D / 2, z)), acc };
    meGroup.visible = true;
    const n = nearestTo(me.x, me.z);
    mehud.innerHTML = `<button type="button" aria-label="Konumu kapat">×</button><b>Buradasınız</b> · ${fmt(hAt(me.x, me.z))} m yükseklik · ±${meters(acc)} doğruluk`
      + (n.lift ? `<br>En yakın lift: ${esc(n.lift.n || LIFT[n.lift.k])} ${n.end}, ${meters(n.ld)}` : '')
      + (n.pis && n.pd < 400 ? `<br>${n.pd < 40 ? 'Pist' : 'En yakın pist'}: ${esc(title(n.pis))} (${DIFF[n.pis.d].name.toLowerCase()})${n.pd < 40 ? '' : ', ' + meters(n.pd)}` : '');
    mehud.querySelector('button').onclick = stopLocate;
    mehud.hidden = false;
    if (firstFix) { firstFix = false; stopRide(); flyToFeatures([{ p: [[me.x - 300, me.z - 300], [me.x + 300, me.z + 300]] }]); }
  }
  function startLocate() {
    if (!navigator.geolocation) { toast('Tarayıcınız konum paylaşmayı desteklemiyor.'); return; }
    firstFix = true; $('v-me').classList.add('on'); $('v-me').textContent = 'Konumu kapat';
    mehud.innerHTML = '<b>Konum alınıyor…</b> Konumunuz yalnızca bu sayfada kullanılır, hiçbir yere gönderilmez.'; mehud.hidden = false;
    watch = navigator.geolocation.watchPosition(onPos, e => {
      stopLocate();
      toast(e.code === 1 ? 'Konum izni verilmedi. Tarayıcının adres çubuğundaki konum simgesinden izin verip yeniden deneyin.'
        : 'Konumunuz alınamadı. Konum servislerinin açık olduğundan emin olup yeniden deneyin.');
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  }
  function stopLocate() {
    if (watch != null) navigator.geolocation.clearWatch(watch);
    watch = null; me = null; meGroup.visible = false; mehud.hidden = true;
    $('v-me').classList.remove('on'); $('v-me').textContent = 'Konumum';
  }
  $('v-me').addEventListener('click', () => (watch != null ? stopLocate() : startLocate()));
  function placeMe(now_) {
    const k = (now_ / 1800) % 1, s = Math.max(.6, camera.position.distanceTo(meGroup.position) / 700);
    meGroup.position.set(me.x, Y(hAt(me.x, me.z)), me.z);
    meDot.position.y = meHalo.position.y = 140 * s;
    meDot.scale.setScalar(s); meHalo.scale.setScalar(s); meBeam.scale.set(s, s, s);
    mePulse.position.y = 2; mePulse.scale.setScalar(Math.max(25, me.acc) * (.35 + .65 * k)); mePulse.material.opacity = .8 * (1 - k);
  }

  // ---------- loop ----------
  function resize() {
    const w = host.clientWidth, h = host.clientHeight;
    renderer.setSize(w, h); camera.aspect = w / h;
    camera.fov = w < 720 ? 55 : 42; camera.updateProjectionMatrix();
    if (TR.cam) { TR.cam.aspect = w / h; TR.cam.fov = camera.fov; TR.cam.updateProjectionMatrix(); }
  }
  const ro = new ResizeObserver(resize); ro.observe(host);
  shapeTerrain(); buildLifts(); setSun(); resize();
  const [p0, t0] = view(1, innerWidth < 720 ? 1.35 : 1.05, innerWidth < 720 ? .62 : .5);
  camera.position.copy(p0); controls.target.copy(t0); controls.update();

  const ease = t => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
  let last = performance.now();
  function frame(now_) {
    const dt = Math.min(.05, (now_ - last) / 1000); last = now_;
    if (TR.mode === 'tr') { turkeyFrame(now_); requestAnimationFrame(frame); return; }
    if (tween) {
      const k = Math.min(1, tween.ms ? (now_ - tween.s) / tween.ms : 1), e = ease(k);
      camera.position.lerpVectors(tween.p0, tween.p1, e); controls.target.lerpVectors(tween.t0, tween.t1, e);
      if (k >= 1) { const out = tween.out; tween = null; if (out) enterTurkey(); }
    }
    if (ride) {
      const k = Math.min(1, (now_ - ride.s) / ride.ms);
      const p = ride.curve.getPointAt(k), a = ride.curve.getPointAt(Math.min(1, k + .03));
      camera.position.set(p.x, p.y - 4, p.z);
      if (k < .999) camera.lookAt(a.x, a.y - 30 - 60 * (1 - k), a.z);
      if (k >= 1) stopRide();
    } else {
      controls.autoRotate = st.spin && !tween;
      controls.update(); if (!tween) keepOnMap();
      // pulling back: clouds thicken, then the Turkey view takes over
      if (!TR.busy) {
        const d = camera.position.distanceTo(controls.target);
        // arriving from the Turkey view (#ustten) we come down through clouds
        if (cloudIn) { setClouds(((d - FADE0) / (FAR - FADE0)) ** 1.4); if (d < FADE0) cloudIn = false; }
        if (d > FADE0) loadTurkey().catch(() => {});
        if (d >= FAR * .985 && !tween) enterTurkey();
      }
    }
    moveMovers(reduce ? 0 : dt);
    if (me) placeMe(reduce ? 0 : now_);
    snow.visible = st.snow;
    if (st.snow) {
      snow.position.copy(camera.position);
      for (let i = 0; i < SN; i++) {
        let y = sp[i * 3 + 1] - 40 * dt * (0.7 + (i % 7) / 10);
        sp[i * 3] += Math.sin(now_ / 1500 + i) * 6 * dt;
        if (y < -SB) y += SB * 2;
        sp[i * 3 + 1] = y;
      }
      sGeo.attributes.position.needsUpdate = true;
    }
    if (hoverEv && !ride) {
      const f = pick(hoverEv);
      tip.style.display = f ? 'block' : 'none';
      if (f) { tip.textContent = brief(f); tip.style.left = hoverEv.clientX + 14 + 'px'; tip.style.top = hoverEv.clientY + 14 + 'px'; }
      renderer.domElement.style.cursor = f ? 'pointer' : '';
      hoverEv = null;
    }
    const az = Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
    $('needle').style.transform = `rotate(${az}rad)`;
    placeLabels();
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  $('load').style.display = 'none';
  if (OG) {
    const card = document.createElement('div'); card.id = 'ogcard';
    const cm = document.querySelector('.snow .cm b')?.textContent.replace(/[^0-9]/g, '');
    card.innerHTML = arrival === 'turkiye'
      ? `<b>Türkiye'nin kayak merkezleri</b><span>${(window.TR_RES || []).length || 24} merkez · 3D pist haritaları · güncel kar</span>`
      : `<b>${esc(cfg.name)}</b><span>3D pist haritası${cm ? ` · ${esc(cm)} cm kar` : ''}</span>`;
    document.body.appendChild(card);
  }
  if (arrival === 'ustten') descend();
  else if (arrival === 'turkiye') enterTurkey(true);
  else if (arrival === 'konum') startLocate();
  requestAnimationFrame(frame);
  yieldTask().then(makeTrees);
}

const boot = () => (window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {}));
// the panel paints first; the 3D work starts on the next task (not tied to frames, which stop in background tabs)
setTimeout(boot);
}
