// engine/gallery.js
// Shared 3D gallery engine for all NXERA virtual exhibitions.
// Each exhibition folder has an index.html with its own settings and artworks,
// which calls startGallery({ GALLERY, STATEMENT, ARTISTS }).
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';

const SKELETON = `
<body>
<div id="loader">
  <img class="logo" id="lLogo" alt="">
  <div class="lsub gname" id="lGallery"></div>
  <div class="ls" id="lShow"></div>
  <div class="lsub" id="lDates"></div>
  <div id="bar"><i></i></div>
</div>

<div id="hud">
  <div class="btns left"><button id="tourBtn">Tour</button><button id="artistsBtn">Artists</button></div>
  <div class="brand"><img class="logo" id="logo" alt=""><div class="gname" id="galleryName"></div><h1 id="showName"></h1></div>
  <div class="btns right"><button id="fsBtn">Fullscreen</button></div>
</div>

<div id="hint"></div>
<div id="fade"></div>
<div id="toast"></div>

<div id="info">
  <div id="iBody"></div>
  <div class="row">
    <button id="prevBtn">← Prev</button><button id="closeBtn">Close</button><button id="nextBtn">Next →</button>
  </div>
</div>

<div id="list">
  <div class="wrap">
    <div class="head"><div>Artists</div><button id="listClose">Close</button></div>
    <ol id="listItems"></ol>
  </div>
</div>

<div id="lb">
  <img id="lbImg" alt="">
  <video id="lbVid" controls playsinline loop preload="none"></video>
  <div id="lbBar">
    <div id="lbCap"></div>
    <div class="btns"><button id="lbOut">−</button><button id="lbIn">+</button><button id="lbFit">Fit</button><button id="lbClose">Close</button></div>
  </div>
</div>
`;

export async function startGallery({ GALLERY, STATEMENT, ARTISTS }) {
document.body.insertAdjacentHTML('afterbegin', SKELETON);


const V3 = THREE.Vector3;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const isTouch = matchMedia('(pointer: coarse)').matches;
// GALLERY.roomScale (0.65 – 1.3): below 1 a smaller hall for shows with fewer or smaller works, above 1 a larger one.
const SC = Math.min(1.3, Math.max(0.65, GALLERY.roomScale || 1));
// GALLERY.ceiling: height of the hall in metres (default 5).
const RX = 24 * SC, RZ = 14 * SC, RH = clamp(GALLERY.ceiling || 5, 4.6, 8);   // half-width, half-depth, height of the hall (metres)
// The entrance wall shrinks a little in a smaller hall, and the partitions move out so the passages
// on either side of it stay wide. GALLERY.passage sets that width in metres (default 3.6 in a smaller hall).
const EW = Math.min(10, 9 * SC + 1), EK = EW / 10;
const PASSAGE = GALLERY.passage ?? (SC < 1 ? 3.6 : 2.9);
const PX = Math.max(8 * SC, EW / 2 + 0.1 + PASSAGE), PZ0 = -10 * SC, PZ1 = 7 * SC, EZ = RZ - 7.5 - (1 - SC) * 4; // partitions (x, from z0 to z1) and the entrance wall (z)
const PART_H = 3.8, EYE = 1.6, CENTER = 1.5, MARGIN = 0.6;
const FOV = 65, FOV_MIN = 20, FOV_MAX = 75;
const TEX_W = isTouch ? 600 : 1000;

/* ---------- names, logo, hint ---------- */
document.title = `${GALLERY.exhibition} · ${GALLERY.gallery}`;
$('galleryName').textContent = $('lGallery').textContent = GALLERY.gallery;
$('showName').textContent = $('lShow').textContent = GALLERY.exhibition;
$('lDates').textContent = GALLERY.dates;
$('logo').alt = $('lLogo').alt = GALLERY.gallery;
if (GALLERY.logo) {
  for (const [img, name] of [[$('logo'), $('galleryName')], [$('lLogo'), $('lGallery')]]) {
    img.onload = () => { img.classList.add('ok'); name.classList.add('off'); };
    img.src = GALLERY.logo;
  }
}
$('hint').textContent = isTouch
  ? 'Drag to look · Tap the floor to walk · Tap a work to view · Pinch to zoom'
  : 'Drag to look · Click the floor to walk · Click a work to view · Scroll to zoom · WASD / arrows to move';

const imgUrl = (src, w) => (!src || src.startsWith('data:') || !/squarespace-cdn/.test(src)) ? src : src.split('?')[0] + '?format=' + w + 'w';

// Longest side in metres from a size like '24 × 20 in', '61 × 51 cm', '30 cm diameter'.
function sizeLong(s) {
  if (!s || /pixel|\d\s*:\s*\d/i.test(s)) return null;
  const unit = /\bmm\b/i.test(s) ? 0.001 : /\bcm\b/i.test(s) ? 0.01 : /(\bin\b|inch|")/i.test(s) ? 0.0254 : 0.01;
  const m = s.match(/([\d.]+)\s*[x×]\s*([\d.]+)/);
  if (m) return Math.max(+m[1], +m[2]) * unit;
  const d = s.match(/([\d.]+)/);
  return d ? +d[1] * unit : null;
}

/* ---------- flat list of works ---------- */
const WORKS = [];
ARTISTS.forEach((a, ai) => a.works.forEach(w => WORKS.push({ ...w, ai, artist: a.name, i: WORKS.length })));
const STOPS = [{ kind: 'statement' }, ...WORKS.map(w => ({ kind: 'work', i: w.i }))];

/* ---------- renderer, scene, camera ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.prepend(renderer.domElement);
const maxAniso = renderer.capabilities.getMaxAnisotropy();

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xf4f3f0);
const camera = new THREE.PerspectiveCamera(FOV, innerWidth / innerHeight, 0.05, 400);
camera.rotation.order = 'YXZ';
let fovTarget = FOV;

scene.add(new THREE.HemisphereLight(0xffffff, 0xe2ddd3, 2.5));
const sun = new THREE.DirectionalLight(0xfff6ea, 0.6);
sun.position.set(-6, 10, 8);
scene.add(sun);

/* ---------- hall ---------- */
function canvasTex(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = maxAniso;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}
function oakTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  const rows = 12, ph = 1024 / rows, rnd = (a, b) => a + Math.random() * (b - a);
  for (let r = 0; r < rows; r++) {
    let x = -rnd(0, 700);
    while (x < 1024) {
      const len = rnd(500, 900), l = rnd(52, 62), hue = rnd(30, 36);
      g.fillStyle = `hsl(${hue}, ${rnd(30, 38)}%, ${l}%)`;
      g.fillRect(x, r * ph, len, ph);
      for (let k = 0; k < 14; k++) {                     // grain
        g.strokeStyle = `hsla(${hue - 4}, 35%, ${l - rnd(8, 16)}%, ${rnd(0.12, 0.3)})`;
        g.lineWidth = rnd(0.6, 1.6);
        const y0 = r * ph + rnd(3, ph - 3), amp = rnd(0.5, 3), fr = rnd(0.004, 0.02);
        g.beginPath();
        for (let xx = Math.max(0, x); xx < Math.min(1024, x + len); xx += 8) g.lineTo(xx, y0 + Math.sin(xx * fr) * amp);
        g.stroke();
      }
      g.fillStyle = 'rgba(40,25,10,0.35)'; g.fillRect(x, r * ph, 2, ph);   // end joint
      x += len;
    }
    g.fillStyle = 'rgba(40,25,10,0.4)'; g.fillRect(0, r * ph, 1024, 2);      // seam
  }
  return canvasTex(c, [RX / 2.2, RZ / 2.2]);
}
function concreteTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d'), rnd = (a, b) => a + Math.random() * (b - a);
  g.fillStyle = GALLERY.floorColor; g.fillRect(0, 0, 1024, 1024);
  for (let i = 0; i < 260; i++) {                       // soft cloudy patches
    const x = rnd(0, 1024), y = rnd(0, 1024), r = rnd(40, 180);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const dark = Math.random() < 0.5;
    gr.addColorStop(0, dark ? 'rgba(120,115,105,0.07)' : 'rgba(255,255,255,0.08)');
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const img = g.getImageData(0, 0, 1024, 1024), d = img.data;    // fine grain
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 9; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  g.fillStyle = 'rgba(90,85,78,0.22)';                    // saw-cut joints
  g.fillRect(0, 0, 1024, 2); g.fillRect(0, 0, 2, 1024);
  return canvasTex(c, [RX / 4, RZ / 4]);
}
function floorTexture() {
  if (GALLERY.floor === 'oak') return oakTexture();
  if (GALLERY.floor === 'concrete') return concreteTexture();
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = GALLERY.floorColor; g.fillRect(0, 0, 512, 512);
  const img = g.getImageData(0, 0, 512, 512), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (Math.random() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(0,0,0,0.08)'; g.lineWidth = 2; g.strokeRect(1, 1, 510, 510);
  return canvasTex(c, [RX, RZ]);
}
const floor = new THREE.Mesh(new THREE.PlaneGeometry(RX * 2, RZ * 2), new THREE.MeshStandardMaterial({ map: floorTexture(), roughness: GALLERY.floor === 'grey' ? 0.6 : 0.5 }));
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(RX * 2, RZ * 2), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
ceiling.rotation.x = Math.PI / 2;
ceiling.position.y = RH;
scene.add(ceiling);
const stripMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
for (let z = -RZ + 3; z < RZ; z += 4) {
  const strip = new THREE.Mesh(new THREE.PlaneGeometry(RX * 2 - 4, 0.18), stripMat);
  strip.rotation.x = Math.PI / 2;
  strip.position.set(0, RH - 0.01, z);
  scene.add(strip);
}

const wallMat = new THREE.MeshStandardMaterial({ color: GALLERY.wallColor, roughness: 0.95 });
const trimMat = new THREE.MeshStandardMaterial({ color: GALLERY.trimColor, roughness: 0.7 });
const corniceMat = new THREE.MeshStandardMaterial({ color: 0xf1ede6, roughness: 0.8 });
const skirtMat = new THREE.MeshStandardMaterial({ color: GALLERY.skirtColor ?? GALLERY.trimColor, roughness: 0.6 });
const DADO = Math.max(0, GALLERY.dadoHeight || 0), SKIRT = 0.16;
const wallMeshes = [];

// Vertical panel grooves for the lower wall (tinted by dadoColor).
function panelTexture() {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 8;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 128, 8);
  g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, 0, 3, 8);
  g.fillStyle = 'rgba(0,0,0,0.08)'; g.fillRect(3, 0, 3, 8);
  g.fillStyle = 'rgba(255,255,255,0.5)'; g.fillRect(6, 0, 2, 8);
  const t = canvasTex(c);
  t.wrapS = THREE.RepeatWrapping;
  return t;
}
const panelTex = DADO ? panelTexture() : null;

// A straight bar (chair rail, skirting, cornice) along a wall face.
function bar(cx, cz, len, nx, nz, y, h, d, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(len, h, d), mat);
  m.position.set(cx + nx * d / 2, y, cz + nz * d / 2);
  m.lookAt(m.position.x + nx, y, m.position.z + nz);
  scene.add(m);
}
// Panelled lower wall + chair rail + skirting on one wall face (cx, cz = point on the face, n = facing direction).
function dress(cx, cz, len, nx, nz, cornice) {
  if (DADO) {
    const t = panelTex.clone(); t.needsUpdate = true; t.repeat.set(len / 0.42, 1);
    const p = new THREE.Mesh(new THREE.PlaneGeometry(len, DADO - SKIRT), new THREE.MeshStandardMaterial({ color: GALLERY.dadoColor, map: t, roughness: 0.85 }));
    p.position.set(cx + nx * 0.012, SKIRT + (DADO - SKIRT) / 2, cz + nz * 0.012);
    p.lookAt(p.position.x + nx, p.position.y, p.position.z + nz);
    scene.add(p);
    bar(cx, cz, len, nx, nz, DADO, 0.06, 0.04, trimMat);
    bar(cx, cz, len, nx, nz, DADO - 0.055, 0.02, 0.025, trimMat);
  }
  bar(cx, cz, len, nx, nz, SKIRT / 2, SKIRT, 0.025, skirtMat);
  if (cornice) bar(cx, cz, len, nx, nz, RH - 0.09, 0.18, 0.07, corniceMat);
}

/* ---------- a floor-to-ceiling window wall looking out over the city (GALLERY.windows: ['east']) ---------- */
function rng(seed) { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; }
// Dusk sky: a tall gradient behind the skyline.
function skyTexture() {
  const c = document.createElement('canvas'); c.width = 8; c.height = 512;
  const g = c.getContext('2d'), gr = g.createLinearGradient(0, 512, 0, 0);
  [[0, '#f3b37a'], [0.05, '#e08c63'], [0.14, '#a76a78'], [0.3, '#4f4f7e'], [0.55, '#283257'], [1, '#0c1226']].forEach(([o, col]) => gr.addColorStop(o, col));
  g.fillStyle = gr; g.fillRect(0, 0, 8, 512);
  return canvasTex(c);
}
// City blocks drawn on a transparent canvas: towers far away, low roofs with water towers up close.
function skylineTexture(near) {
  const W = 4096, H = near ? 480 : 1230, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), r = rng(near ? 7 : 3);
  const layers = near
    ? [{ col: '#16171d', min: 60, max: 260, wmin: 120, wmax: 340, lit: 0.18, tanks: true }]
    : [{ col: '#454866', min: 120, max: 620, wmin: 40, wmax: 120, lit: 0.10, tall: 0.05 },
       { col: '#30334b', min: 80, max: 430, wmin: 50, wmax: 150, lit: 0.16, tall: 0.03 },
       { col: '#20222f', min: 50, max: 230, wmin: 70, wmax: 190, lit: 0.22 }];
  for (const L of layers) {
    let x = -20;
    while (x < W) {
      const bw = L.wmin + r() * (L.wmax - L.wmin);
      let bh = L.min + r() * (L.max - L.min);
      if (L.tall && r() < L.tall) bh = H * (0.72 + r() * 0.18);
      const top = H - bh;
      g.fillStyle = L.col; g.fillRect(x, top, bw, bh);
      if (!near && bh > H * 0.55) g.fillRect(x + bw / 2 - 2, top - bh * 0.12, 4, bh * 0.12);       // spire
      if (!near && r() < 0.3) g.fillRect(x + bw * 0.15, top - 14, bw * 0.7, 14);                    // setback
      // lit windows
      const cw = near ? 14 : 7, chh = near ? 18 : 9;
      for (let wy = top + chh; wy < H - chh; wy += chh * 1.9)
        for (let wx = x + cw; wx < x + bw - cw; wx += cw * 1.8)
          if (r() < L.lit) { g.fillStyle = `rgba(255,${200 + r() * 40 | 0},${120 + r() * 60 | 0},${0.55 + r() * 0.4})`; g.fillRect(wx, wy, cw, chh); }
      if (L.tanks && r() < 0.55) {                                                                  // wooden water tower
        const tx = x + bw * (0.2 + r() * 0.5), tw = 34 + r() * 16, th = tw * 1.1, ty = top - 26 - th;
        g.fillStyle = '#0f1014';
        g.fillRect(tx + 4, top - 26, 3, 26); g.fillRect(tx + tw - 7, top - 26, 3, 26);              // legs
        g.fillRect(tx, ty, tw, th);
        g.beginPath(); g.moveTo(tx - 3, ty); g.lineTo(tx + tw / 2, ty - tw * 0.45); g.lineTo(tx + tw + 3, ty); g.fill();
      }
      x += bw + (near ? r() * 30 : -r() * 10);
    }
  }
  return canvasTex(c);
}
function buildWindowWall() {
  const SILL = 0.55, HEAD = 4.05, PIER = 1.2, z0 = -RZ + PIER, z1 = RZ - PIER;
  const solid = (y0, y1, za, zb) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(zb - za, y1 - y0), wallMat);
    m.position.set(RX, (y0 + y1) / 2, (za + zb) / 2); m.rotation.y = -Math.PI / 2;
    scene.add(m); wallMeshes.push(m);
  };
  solid(0, SILL, -RZ, RZ); solid(HEAD, RH, -RZ, RZ);
  solid(SILL, HEAD, -RZ, z0); solid(SILL, HEAD, z1, RZ);
  dress(RX, 0, RZ * 2, -1, 0, true);
  // black steel frame: sill, head and mullions about every 2.4 m
  const steel = new THREE.MeshStandardMaterial({ color: 0x17181b, roughness: 0.5, metalness: 0.4 });
  const box = (sx, sy, sz, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), steel); m.position.set(x, y, z); scene.add(m); };
  box(0.3, 0.06, z1 - z0 + 0.1, RX - 0.12, SILL, 0);
  box(0.16, 0.1, z1 - z0 + 0.1, RX - 0.06, HEAD, 0);
  const n = Math.round((z1 - z0) / 2.4);
  for (let i = 0; i <= n; i++) box(0.14, HEAD - SILL, 0.07, RX - 0.05, (SILL + HEAD) / 2, z0 + (z1 - z0) * i / n);
  box(0.1, 0.05, z1 - z0, RX - 0.04, SILL + (HEAD - SILL) * 0.78, 0);                    // transom
  // faint glass
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, HEAD - SILL), new THREE.MeshBasicMaterial({ color: 0xbcd0dc, transparent: true, opacity: 0.07, depthWrite: false }));
  glass.position.set(RX + 0.02, (SILL + HEAD) / 2, 0); glass.rotation.y = -Math.PI / 2; scene.add(glass);
  // outside: street, sky and the city
  const out = (w, h, x, y, mat) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, y, 0); m.rotation.y = -Math.PI / 2; scene.add(m); return m; };
  const filmView = /\.(mp4|webm)$/i.test(GALLERY.windowView || '');
  out(360, 260, RX + 85, 130, filmView ? new THREE.MeshBasicMaterial({ color: 0xdfe6ee }) : new THREE.MeshBasicMaterial({ map: skyTexture() }));
  if (filmView) {
    // a street-level film of the city, looping silently outside the window. The picture's
    // horizon sits at eye height so it reads as the street right outside.
    const v = document.createElement('video');
    v.muted = true; v.loop = true; v.playsInline = true; v.autoplay = true;
    v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
    v.src = GALLERY.windowView;
    const tex = new THREE.VideoTexture(v); tex.colorSpace = THREE.SRGBColorSpace;
    // The film wraps round a half-cylinder outside, so it still fills the view when looking out at an
    // angle; the film sits in the middle and mirrors outwards on both sides.
    const R = 18, REP = 1.5, arc = Math.PI * R / REP, VH = arc * 9 / 16, horizon = GALLERY.windowHorizon ?? 0.5;   // 0 = top of the film, 1 = bottom
    tex.wrapS = THREE.MirroredRepeatWrapping; tex.repeat.x = -REP; tex.offset.x = 0.5 + REP / 2;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(R, R, VH, 96, 1, true, 0, Math.PI), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide }));
    cyl.position.set(RX, EYE + (horizon - 0.5) * VH, 0);
    scene.add(cyl);
    const road = new THREE.Mesh(new THREE.CircleGeometry(R + 2, 48, 0, Math.PI), new THREE.MeshBasicMaterial({ color: 0x55575c }));
    road.rotation.x = -Math.PI / 2; road.rotation.z = -Math.PI / 2; road.position.set(RX, cyl.position.y - VH / 2 - 0.05, 0); scene.add(road);
    const start = () => v.play().catch(() => {});
    start();
    addEventListener('pointerdown', start, { once: true });   // browsers that wait for a first tap
  } else if (GALLERY.windowView) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 340), new THREE.MeshBasicMaterial({ color: 0x1c1d22 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(RX + 45, -0.02, 0); scene.add(ground);                                                             // your own photo of the view
    const m = out(200, 75, RX + 70, 37.5, new THREE.MeshBasicMaterial({ color: 0x333333 }));
    new THREE.TextureLoader().setCrossOrigin("anonymous").load(GALLERY.windowView, t => { t.colorSpace = THREE.SRGBColorSpace; m.material.map = t; m.material.color.set(0xffffff); m.material.needsUpdate = true; });
  } else {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 340), new THREE.MeshBasicMaterial({ color: 0x1c1d22 }));
    ground.rotation.x = -Math.PI / 2; ground.position.set(RX + 45, -0.02, 0); scene.add(ground);
    out(300, 90, RX + 70, 45, new THREE.MeshBasicMaterial({ map: skylineTexture(false), transparent: true, alphaTest: 0.5 }));
    out(130, 15.2, RX + 24, 7.6 - 1.5, new THREE.MeshBasicMaterial({ map: skylineTexture(true), transparent: true, alphaTest: 0.5 }));
  }
}
const WINDOW_EAST = (GALLERY.windows || []).includes('east');
for (const [cx, cz, len, nx, nz] of [[0, -RZ, RX * 2, 0, 1], [RX, 0, RZ * 2, -1, 0], [0, RZ, RX * 2, 0, -1], [-RX, 0, RZ * 2, 1, 0]]) {
  if (WINDOW_EAST && nx === -1) { buildWindowWall(); continue; }
  const m = new THREE.Mesh(new THREE.PlaneGeometry(len, RH), wallMat);
  m.position.set(cx, RH / 2, cz);
  m.lookAt(cx + nx, RH / 2, cz + nz);
  scene.add(m); wallMeshes.push(m);
  dress(cx, cz, len, nx, nz, true);
}

// Free-standing walls: two partitions and the entrance (title) wall. [centreX, centreZ, sizeX, sizeZ, height]
const SOLIDS = [[-PX, (PZ0 + PZ1) / 2, 0.2, PZ1 - PZ0, PART_H], [PX, (PZ0 + PZ1) / 2, 0.2, PZ1 - PZ0, PART_H], [0, EZ, EW, 0.3, Math.min(4.6, RH - 0.3)]];
const entranceMat = GALLERY.entranceColor != null ? new THREE.MeshStandardMaterial({ color: GALLERY.entranceColor, roughness: 0.95 }) : wallMat;
SOLIDS.forEach(([x, z, sx, sz, h], k) => {
  const front = k === SOLIDS.length - 1 ? [wallMat, wallMat, wallMat, wallMat, entranceMat, wallMat] : wallMat;
  const m = new THREE.Mesh(new THREE.BoxGeometry(sx, h, sz), front);
  m.position.set(x, h / 2, z);
  scene.add(m); wallMeshes.push(m);
  const entrance = k === SOLIDS.length - 1;
  if (sz > sx) {                                   // partition running north–south: dress both long sides
    dress(x - sx / 2, z, sz, -1, 0);
    dress(x + sx / 2, z, sz, 1, 0);
  } else if (entrance) {                           // entrance wall: front stays clear for the wall text, back is dressed
    dress(x, z - sz / 2, sx, 0, -1);
    bar(x, z + sz / 2, sx, 0, 1, SKIRT / 2, SKIRT, 0.025, skirtMat);
  }
  const cap = new THREE.Mesh(new THREE.BoxGeometry(sx + 0.04, 0.05, sz + 0.04), corniceMat);   // finished top edge
  cap.position.set(x, h + 0.025, z);
  scene.add(cap);
});
const RECTS = SOLIDS.map(([x, z, sx, sz]) => ({ x0: x - sx / 2, x1: x + sx / 2, z0: z - sz / 2, z1: z + sz / 2 }));

/* ---------- hanging route: wall faces in visiting order (left → right as you face them) ---------- */
function face(ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  const t = { x: dx / len, z: dz / len };
  return { ax, az, len, t, n: { x: -t.z, z: t.x } };
}
const FACES = [
  face(-RX, RZ, -RX, -RZ),          // west wall
  face(-RX, -RZ, -PX, -RZ),         // north wall, west part
  face(-PX - 0.1, PZ0, -PX - 0.1, PZ1), // left partition, west side
  face(-PX, RZ, -RX, RZ),           // south wall, west part
  face(-PX + 0.1, PZ1, -PX + 0.1, PZ0), // left partition, east side
  face(-PX, -RZ, PX, -RZ),          // north wall, middle
  face(PX - 0.1, PZ0, PX - 0.1, PZ1),   // right partition, west side
  face(EW / 2, EZ - 0.15, -EW / 2, EZ - 0.15),    // back of the entrance wall
  face(PX + 0.1, PZ1, PX + 0.1, PZ0),   // right partition, east side
  face(PX, -RZ, RX, -RZ),           // north wall, east part
  ...(WINDOW_EAST ? [] : [face(RX, -RZ, RX, RZ)]),   // east wall (unless it is a window)
  face(RX, RZ, PX, RZ),             // south wall, east part
  face(PX, RZ, -PX, RZ),            // south wall, middle (overflow)
];

/* ---------- materials, labels, signs ---------- */
const FRAMES = {
  black: new THREE.MeshStandardMaterial({ color: 0x1b1b1b, roughness: 0.6 }),
  white: new THREE.MeshStandardMaterial({ color: 0xf4f2ee, roughness: 0.7 }),
  wood:  new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 0.75 }),
};
const FRAME_W = 0.03, CANVAS_D = 0.035, LABEL_GAP = 0.08, LABEL_W = 0.24;

function poolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 110, 4, 128, 128, 128);
  gr.addColorStop(0, 'rgba(255,244,226,0.95)');
  gr.addColorStop(0.45, 'rgba(255,240,220,0.45)');
  gr.addColorStop(1, 'rgba(255,240,220,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  return canvasTex(c);
}
const poolMat = new THREE.MeshBasicMaterial({ map: poolTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: new THREE.Color(GALLERY.wallColor).getHSL({}).l < 0.6 ? 0.28 : 0.55 });

function makePlaque(w) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#111'; g.font = '500 36px Helvetica, Arial, sans-serif';
  g.fillText(w.title || 'Untitled', 26, 56, 460);
  g.font = '28px Helvetica, Arial, sans-serif';
  g.fillText(w.artist || '', 26, 100, 460);
  g.fillStyle = '#777'; g.font = '22px Helvetica, Arial, sans-serif';
  g.fillText([w.year, w.medium].filter(Boolean).join(', '), 26, 142, 460);
  g.fillText(w.size || '', 26, 176, 460);
  g.fillStyle = '#111'; g.font = '500 25px Helvetica, Arial, sans-serif';
  if (w.sold) {                                               // red dot = sold
    g.fillStyle = '#c8102e'; g.beginPath(); g.arc(36, 214, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#111'; g.fillText([w.price, 'Sold'].filter(Boolean).join(' · '), 56, 222, 430);
  } else g.fillText(w.price || '', 26, 222, 460);
  return new THREE.Mesh(new THREE.PlaneGeometry(LABEL_W, LABEL_W / 2), new THREE.MeshBasicMaterial({ map: canvasTex(c) }));
}

// Wall lettering: artist name, with a small "About the artist" line under it.
function makeSign(name) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  const big = '500 120px "Helvetica Neue", Helvetica, Arial, sans-serif', small = '44px "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.font = big;
  const wName = g.measureText(name).width;
  c.width = Math.ceil(Math.max(wName, 520) + 20); c.height = 230;
  g.font = big; g.fillStyle = GALLERY.lettering || '#111'; g.textBaseline = 'alphabetic';
  g.fillText(name, 4, 120);
  g.font = '500 ' + small; g.fillStyle = GALLERY.lettering || '#4a4a4a'; g.globalAlpha = 0.8;
  g.fillText('ABOUT THE ARTIST  ›', 6, 196);
  const k = 0.0008;                                    // metres per canvas pixel (size of the lettering)
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(c.width * k, c.height * k), new THREE.MeshBasicMaterial({ map: canvasTex(c), transparent: true }));
  mesh.renderOrder = 2;
  return { mesh, w: c.width * k, h: c.height * k };
}

// Average colour along the image's outer edge, for the sides of unframed canvases.
function edgeColor(img) {
  try {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0, 32, 32);
    const d = g.getImageData(0, 0, 32, 32).data;
    let r = 0, gr = 0, b = 0, n = 0;
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      if (x > 1 && x < 30 && y > 1 && y < 30) continue;
      const k = (y * 32 + x) * 4; r += d[k]; gr += d[k + 1]; b += d[k + 2]; n++;
    }
    return new THREE.Color(`rgb(${r / n | 0},${gr / n | 0},${b / n | 0})`).multiplyScalar(0.8);
  } catch (e) { return new THREE.Color(0x2a2a2a); }
}

/* ---------- entrance wall: title, statement, poster ---------- */
function wrapLines(g, text, maxW) {
  const out = [];
  for (const para of text.split('\n\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const test = line ? line + ' ' + word : word;
      if (g.measureText(test).width > maxW && line) { out.push(line); line = word; } else line = test;
    }
    out.push(line, '');
  }
  return out;
}
function spaced(g, text, x, y, sp) {
  for (const ch of text) { g.fillText(ch, x, y); x += g.measureText(ch).width + sp; }
}
const clickables = [];
function buildEntrance() {
  const W = 3200, H = 2100, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  // on a dark entrance wall the text is painted straight onto the wall in light ink
  const dark = GALLERY.entranceColor != null && new THREE.Color(GALLERY.entranceColor).getHSL({}).l < 0.4;
  const INK = dark ? '#f4ede0' : '#111', INK2 = dark ? '#dccbbb' : '#555', INK3 = dark ? '#bfa596' : '#888';
  if (!dark) { g.fillStyle = '#f7f4ef'; g.fillRect(0, 0, W, H); }
  g.translate(40, 30);
  g.fillStyle = INK;
  g.font = '500 260px "Helvetica Neue", Helvetica, Arial, sans-serif';
  spaced(g, GALLERY.exhibition.toUpperCase(), 40, 280, 40);
  g.font = '56px "Helvetica Neue", Helvetica, Arial, sans-serif';
  spaced(g, GALLERY.subtitle.toUpperCase(), 46, 400, 10);
  g.font = '500 64px "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText(GALLERY.dates, 46, 500);
  g.fillStyle = INK2; g.font = '40px "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText(GALLERY.reception, 46, 570);
  g.fillText(`${GALLERY.gallery} · ${GALLERY.venue}`, 46, 625);
  g.fillText(GALLERY.curator, 46, 680);
  g.fillStyle = INK; g.fillRect(46, 740, 220, 4);
  g.font = '500 34px "Helvetica Neue", Helvetica, Arial, sans-serif';
  spaced(g, STATEMENT.title.toUpperCase(), 46, 815, 6);
  g.font = '31px "Helvetica Neue", Helvetica, Arial, sans-serif';
  const colW = 1480, lines = wrapLines(g, STATEMENT.text, colW), lh = 46, top = 890;
  const perCol = Math.ceil(lines.length / 2);
  lines.forEach((l, i) => g.fillText(l, 46 + (i >= perCol ? colW + 100 : 0), top + (i % perCol) * lh));
  g.font = '500 32px "Helvetica Neue", Helvetica, Arial, sans-serif';
  STATEMENT.signature.split('\n').forEach((l, i) => g.fillText(l, 46 + colW + 100, top + perCol * lh + 20 + i * 44));
  g.fillStyle = INK3; g.font = '30px "Helvetica Neue", Helvetica, Arial, sans-serif';
  g.fillText(isTouch ? 'Tap to read the statement' : 'Click to read the statement', 46, H - 110);

  const wM = 6.4 * EK, hM = wM * H / W, z = EZ + 0.15 + 0.006;
  const board = new THREE.Mesh(new THREE.PlaneGeometry(wM, hM), new THREE.MeshBasicMaterial({ map: canvasTex(c), transparent: true }));
  board.position.set(-1.7 * EK, 0.35 + hM / 2, z);
  board.userData = { kind: 'statement' };
  scene.add(board); clickables.push(board);

  if (STATEMENT.poster) {
    const ph = 2.5 * EK, pw = ph * 0.75, py = 0.35 + 1.9 * EK;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(pw + 0.06, ph + 0.06, 0.04), FRAMES.black);
    frame.position.set(3.25 * EK, py, EZ + 0.15 + 0.02);
    scene.add(frame);
    const pm = new THREE.MeshBasicMaterial({ color: 0xdddddd });
    const poster = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), pm);
    poster.position.set(3.25 * EK, py, EZ + 0.15 + 0.043);
    poster.userData = { kind: 'poster' };
    scene.add(poster); clickables.push(poster);
    new THREE.TextureLoader().load(STATEMENT.poster, t => {
      t.colorSpace = THREE.SRGBColorSpace; pm.map = t; pm.color.set(0xffffff); pm.needsUpdate = true;
      const ar = t.image.width / t.image.height;                 // keep the poster's own shape (portrait or square)
      if (Math.abs(ar - 0.75) > 0.02) {
        const k = ar / 0.75; poster.scale.x = k; frame.scale.x = (pw * k + 0.06) / (pw + 0.06);
        const dx = (pw * k - pw) / 2; poster.position.x += dx; frame.position.x += dx;
      }
    });
  }
  return { pos: new V3(-0.2 * EK, 0.35 + 2 * EK, z), normal: new V3(0, 0, 1), w: 9.6 * EK, h: 4.3 * EK, right: 4.8 * EK };
}
const ENTRANCE = buildEntrance();

/* ---------- measure every image, then hang the show ---------- */
const loaderEl = $('loader'), barEl = $('bar').firstElementChild;
function probe(src) {
  return new Promise(res => {
    let done = false;
    const fin = v => { if (!done) { done = true; res(v); } };
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => fin(im.naturalWidth / im.naturalHeight || 0.8);
    im.onerror = () => fin(0.8);
    setTimeout(() => fin(0.8), 10000);
    im.src = imgUrl(src, 100);
  });
}
let probed = 0;
await Promise.all(WORKS.map(w => probe(w.src).then(aspect => {
  w.aspect = aspect;
  barEl.style.width = (++probed / WORKS.length * 50) + '%';
})));

// GALLERY.artScale hangs every work a little larger than life (1 = true size)
const ART_SCALE = clamp(GALLERY.artScale || 1, 0.5, 2);
// GALLERY.minSize (metres): small works are hung at least this big on their long side, so they still read on the wall
const MIN_LONG = GALLERY.minSize || 0;
const SCULPT_SCALE = Math.sqrt(ART_SCALE);                 // sculptures grow less than flat works
// where a wall-sculpture part starts: pieces on the floor grow upwards, pieces on
// the wall grow around their middle, so w.scale makes them bigger without lifting them
function partBottom(w, p) {
  const S0 = SCULPT_SCALE, S = S0 * (w.scale ?? 1);
  return p.bottom <= 0 ? p.bottom * S : (p.bottom + p.height / 2) * S0 - p.height * S / 2;
}
// Pedestal sets for sculptures: [width, depth, height, distance out from the wall] in metres.
const PED_SETS = {
  1: [[0.5, 0.5, 1.0, 0.7]],
  2: [[0.45, 0.45, 1.1, 0.62], [0.6, 0.6, 0.9, 0.8]],
  3: [[0.42, 0.42, 1.15, 0.6], [0.42, 0.42, 1.15, 0.82], [0.62, 0.62, 0.9, 0.7]],
};
for (const w of WORKS) {
  if (w.display === 'pedestal') {
    const set = PED_SETS[clamp(w.pedestals || (w.pieces && w.pieces.length > 6 ? 3 : 1), 1, 3)];
    w.ped = set; w.pedGap = 0.24;
    w.pedSpan = set.reduce((s, p) => s + p[0], 0) + w.pedGap * (set.length - 1);
    w.w = w.pedSpan; w.h = 0.7;
    if (w.video) {                                            // a screen on the wall behind the pedestal
      w.screenW = 1.1; w.screenH = w.screenW / (w.videoAspect || 16 / 9);
      w.screenY = Math.max(...set.map(p => p[2])) + (w.pieceHeight || 0.14) + 0.25 + w.screenH / 2;
      w.w = Math.max(w.pedSpan, w.screenW + 0.1);
      w.h = 2 * (w.screenY + w.screenH / 2 - CENTER);
    }
    continue;
  }
  if (w.display === 'wallsculpture') {
    const S = SCULPT_SCALE * (w.scale ?? 1), gap = (w.gap ?? 0.5) * S;      // scale: per-work size change
    w.w = w.parts.reduce((s, p) => s + p.width * S, 0) + gap * (w.parts.length - 1);
    w.sTop = Math.max(...w.parts.map(p => partBottom(w, p) + p.height * S));
    w.sBottom = Math.min(...w.parts.map(p => partBottom(w, p)));
    w.h = 2 * Math.max(0.35, w.sTop - CENTER);
    continue;
  }
  if (w.video && !w.videoInset) w.aspect = w.videoAspect || 16 / 9;           // screens take the video's shape
  const L = Math.max((w.hang || w.width || sizeLong(w.size) || 1.0) * ART_SCALE, MIN_LONG);
  let ww = w.aspect >= 1 ? L : L * w.aspect, hh = ww / w.aspect;
  const k = Math.min(1, Math.min(2.0 * ART_SCALE, 2.4) / hh, Math.min(2.6 * ART_SCALE, 3.4) / ww);
  w.w = ww * k; w.h = hh * k;
}

const GAP = 0.7, ARTIST_GAP = 1.7;
// Centre height of a work: eye level, but always clear of the chair rail.
const hangY = w => Math.max(CENTER, (DADO ? DADO + 0.2 : 0.3) + w.h / 2);
const artistInfo = ARTISTS.map(() => ({}));
// a hanging work takes only its lead-in (label, then the work) plus a little room after it
const slotW = w => w.display === 'hanging' ? w.lead + 0.4 + w.w / 2 : w.w + LABEL_GAP + LABEL_W + 0.06;

const SIGNS = ARTISTS.map(a => makeSign(a.name));
// a hanging work stands out from the wall, so hang it past the artist's name to keep the name in view
ARTISTS.forEach((a, ai) => WORKS.filter(w => w.ai === ai).forEach((w, j) => {
  // it turns, so leave half its width clear on each side of the hanging point
  if (w.display === 'hanging') w.lead = Math.max(LABEL_W + LABEL_GAP + 0.5, j === 0 ? SIGNS[ai].w + 0.4 : 0) + w.w / 2;
}));

// Plan where everything goes along the walls. m stretches the space between artists.
// strict: return null when the works no longer fit on the walls (otherwise the last wall overflows).
function plan(m, strict) {
  let fi = 0, cur = MARGIN;
  const roomFor = len => cur + len <= FACES[fi].len - MARGIN;
  const next = () => { if (fi >= FACES.length - 1) return false; fi++; cur = MARGIN; return true; };
  const units = [];                                   // one per artist per wall face: { ai, fi, items: [{ w | sign, s }] }
  for (let ai = 0; ai < ARTISTS.length; ai++) {
    const ws = WORKS.filter(w => w.ai === ai), sign = SIGNS[ai];
    const block = Math.max(ws.reduce((t, w) => t + slotW(w), 0) + GAP * (ws.length - 1), sign.w);
    if (cur > MARGIN) cur += ARTIST_GAP * m - GAP;
    if (!roomFor(block) && !next() && strict) return null;
    let unit = null, signDone = false;
    for (const w of ws) {
      if (!roomFor(slotW(w)) && !next() && strict) return null;
      if (!unit || unit.fi !== fi) { unit = { ai, fi, items: [], cont: signDone }; units.push(unit); }
      if (!signDone) { unit.items.push({ sign, s: cur }); signDone = true; }
      unit.items.push({ w, s: cur });
      cur += slotW(w) + GAP;
    }
  }
  return units;
}
let units = plan(1);
if (GALLERY.fillWalls && !plan(1, true)) console.warn('The works do not all fit on the walls: raise roomScale or lower artScale / minSize.');
if (GALLERY.fillWalls && plan(1, true)) {
  // stretch the gaps between artists as far as the walls allow, so no wall is left bare at the end
  let lo = 1, hi = 6;
  for (let k = 0; k < 18; k++) { const mid = (lo + hi) / 2; if (plan(mid, true)) lo = mid; else hi = mid; }
  units = plan(lo, true);
}
if (GALLERY.fillWalls) {
  // then share what is left on each wall evenly between the artists on it
  const byFace = {};
  units.forEach(u => (byFace[u.fi] = byFace[u.fi] || []).push(u));
  for (const [f, us] of Object.entries(byFace)) {
    const endOf = u => Math.max(...u.items.map(it => it.s + (it.w ? slotW(it.w) : it.sign.w)));
    const left = FACES[f].len - MARGIN - Math.max(...us.map(endOf));
    if (left <= 0) continue;
    us.forEach((u, j) => {
      const shift = u.cont ? 0 : left * (j + 1) / (us.length + 1);   // even spaces, ends included
      u.items.forEach(it => { it.s += shift; });
    });
  }
}
// place the names and works
for (const u of units) {
  const f = FACES[u.fi], ai = u.ai, ws = WORKS.filter(w => w.ai === ai);
  for (const it of u.items) {
    if (it.sign) {
      const sign = it.sign;
      const sy = Math.max(...ws.map(x => hangY(x) + x.h / 2)) + 0.12 + sign.h / 2;
      const sp = new V3(f.ax + f.t.x * (it.s + sign.w / 2), sy, f.az + f.t.z * (it.s + sign.w / 2));
      sign.mesh.position.set(sp.x + f.n.x * 0.006, sy, sp.z + f.n.z * 0.006);
      sign.mesh.lookAt(sign.mesh.position.x + f.n.x, sy, sign.mesh.position.z + f.n.z);
      sign.mesh.userData = { kind: 'artist', ai };
      scene.add(sign.mesh); clickables.push(sign.mesh);
      artistInfo[ai] = { sign, signPos: sp, face: f, fi: u.fi, first: ws[0].i, s0: it.s, s1: it.s + sign.w, top: sy + sign.h / 2 };
      continue;
    }
    const w = it.w, s = it.s + (w.display === 'hanging' ? w.lead : w.w / 2);
    w.pos = new V3(f.ax + f.t.x * s, hangY(w), f.az + f.t.z * s);
    w.normal = new V3(f.n.x, 0, f.n.z);
    const info = artistInfo[ai];
    if (info.fi === u.fi && it.s < info.s1 && it.s + slotW(w) > info.s0) w.signTop = info.top;   // the name is above this work
  }
}

const texLoader = new THREE.TextureLoader();
texLoader.setCrossOrigin('anonymous');

/* ---------- video screens: play silently on the wall when a visitor is near ---------- */
const screens = [];
function setupScreen(w, mat, mesh) {
  const v = document.createElement('video');
  v.muted = true; v.loop = true; v.playsInline = true;
  v.setAttribute('playsinline', ''); v.setAttribute('muted', '');
  v.preload = 'none';
  v.src = w.video;
  const tex = new THREE.VideoTexture(v);
  tex.colorSpace = THREE.SRGBColorSpace;
  if (mesh) {                                                 // fill the inset area, cropping the video
    const va = w.videoAspect || 16 / 9, ra = mesh.userData.aspect;
    if (va > ra) { tex.repeat.set(ra / va, 1); tex.offset.set((1 - ra / va) / 2, 0); }
    else { tex.repeat.set(1, va / ra); tex.offset.set(0, (1 - va / ra) / 2); }
  }
  screens.push({ w, v, tex, mat, mesh, on: false });
}
let screenClock = 0;
function updateScreens(dt) {
  if ((screenClock += dt) < 0.4) return;
  screenClock = 0;
  const viewing = lb.classList.contains('show') || listEl.classList.contains('show');
  for (const s of screens) {
    const near = !viewing && pos.distanceTo(s.w.pos) < 10;
    if (near && !s.on) {
      s.on = true;
      s.v.play().then(() => {
        s.mat.userData.playing = true;
        s.mat.map = s.tex; s.mat.color.set(0xffffff); s.mat.needsUpdate = true;
        if (s.mesh) s.mesh.visible = true;
      }).catch(() => { s.on = false; });
    } else if (!near && s.on) {
      s.on = false; s.v.pause();
    }
  }
}

/* ---------- sculptures on pedestals ---------- */
function pedestalTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d'), rnd = (a, b) => a + Math.random() * (b - a);
  g.fillStyle = '#373d46'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 140; i++) {                       // soft, uneven hand-painted tone
    const x = rnd(0, 512), y = rnd(0, 512), r = rnd(30, 120);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${Math.random() < 0.5 ? '255,255,255' : '0,0,0'},${rnd(0.03, 0.07)})`);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let i = 0; i < 2500; i++) {                      // fine speckle
    g.fillStyle = `rgba(225,232,240,${rnd(0.04, 0.2)})`;
    g.fillRect(rnd(0, 512), rnd(0, 512), 1, 1);
  }
  return canvasTex(c);
}
const pedMat = new THREE.MeshStandardMaterial({ map: pedestalTexture(), roughness: 0.85 });
function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return canvasTex(c);
}
const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false });
const billboards = [];                                    // cut-outs that turn to face the visitor
const seeded = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

function buildPedestals(w, group) {
  const set = w.ped, pieces = w.pieces || [];
  group.updateMatrixWorld(true);
  const gy = group.position.y;
  let x = -w.pedSpan / 2;
  const tops = [];
  if (w.video) {
    const fr = new THREE.Mesh(new THREE.BoxGeometry(w.screenW + 0.06, w.screenH + 0.06, 0.04), FRAMES.black);
    fr.position.set(0, w.screenY - gy, 0.02);
    group.add(fr);
    const smat = new THREE.MeshBasicMaterial({ color: 0x111111 });
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(w.screenW, w.screenH), smat);
    scr.position.set(0, w.screenY - gy, 0.042);
    scr.userData = { kind: 'work', i: w.i };
    group.add(scr); clickables.push(scr);
    setupScreen(w, smat);
  }
  set.forEach(([pw, pd, ph, out]) => {
    const cx = x + pw / 2;
    const m = new THREE.Mesh(new THREE.BoxGeometry(pw, ph, pd), pedMat);
    m.position.set(cx, ph / 2 - gy, out);
    m.userData = { kind: 'work', i: w.i };
    group.add(m); clickables.push(m);
    // keep visitors from walking through the pedestal
    const a = group.localToWorld(new V3(cx - pw / 2, 0, out - pd / 2)), b = group.localToWorld(new V3(cx + pw / 2, 0, out + pd / 2));
    RECTS.push({ x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), z0: Math.min(a.z, b.z), z1: Math.max(a.z, b.z) });
    tops.push({ cx, out, pw, pd, ph });
    x += pw + w.pedGap;
  });

  // share the pieces between the pedestals by top area
  const area = tops.map(t => t.pw * t.pd), total = area.reduce((s, v) => s + v, 0);
  const counts = area.map(v => Math.max(1, Math.round(pieces.length * v / total)));
  while (counts.reduce((s, v) => s + v, 0) > pieces.length) counts[counts.indexOf(Math.max(...counts))]--;
  while (counts.reduce((s, v) => s + v, 0) < pieces.length) counts[counts.indexOf(Math.min(...counts))]++;

  Promise.all(pieces.map(src => texLoader.loadAsync(src).catch(() => null))).then(texs => {
    const maxPx = Math.max(1, ...texs.filter(Boolean).map(t => t.image.height));
    const scale = (w.pieceHeight || 0.14) / maxPx;
    let k = 0;
    tops.forEach((t, ti) => {
      const n = counts[ti], cols = Math.ceil(Math.sqrt(n * t.pw / t.pd)), rows = Math.ceil(n / cols);
      for (let j = 0; j < n; j++, k++) {
        const tex = texs[k];
        if (!tex) continue;
        tex.colorSpace = THREE.SRGBColorSpace;
        const pw = tex.image.width * scale, ph = tex.image.height * scale;
        const col = j % cols, row = Math.floor(j / cols);
        const lx = t.cx - t.pw / 2 + 0.07 + (t.pw - 0.14) * (cols === 1 ? 0.5 : col / (cols - 1)) + (seeded(k) - 0.5) * 0.05;
        const lz = t.out - t.pd / 2 + 0.07 + (t.pd - 0.14) * (rows === 1 ? 0.5 : row / (rows - 1)) + (seeded(k + 50) - 0.5) * 0.05;
        const base = group.localToWorld(new V3(lx, t.ph - gy, lz));
        const sh = new THREE.Mesh(new THREE.PlaneGeometry(pw * 1.15, pw * 0.7), shadowMat);
        sh.rotation.x = -Math.PI / 2;
        sh.position.set(base.x, base.y + 0.002, base.z);
        scene.add(sh);
        const piece = new THREE.Mesh(new THREE.PlaneGeometry(pw, ph), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.35 }));
        piece.position.set(base.x, base.y + ph / 2, base.z);
        piece.userData = { kind: 'work', i: w.i };
        scene.add(piece); clickables.push(piece); pickables.push(piece); billboards.push(piece);
      }
    });
  });

  const plaque = makePlaque(w);
  w.labelX = w.w / 2 + LABEL_GAP + LABEL_W / 2;
  plaque.position.set(w.labelX, 1.3 - gy, 0.003);
  group.add(plaque);
  if (++texDone >= Math.min(10, WORKS.length)) ready();
}
/* ---------- double-sided work hung from the ceiling, standing out from the wall ---------- */
const HANG_OUT = 0.45;                                    // gap between the wall and the near edge of the work
const wireMat = new THREE.MeshBasicMaterial({ color: 0x222222 });
const hangers = [];                                       // hanging works that turn slowly
function clothGeometry(w, back) {
  // a cotton sheet hanging in a soft S-curve, like cloth moving in the air
  const g = new THREE.PlaneGeometry(w.w, w.h, 32, 8), p = g.attributes.position, uv = g.attributes.uv;
  const amp = w.curve ?? Math.min(0.12, w.w * 0.09);
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) / w.w + 0.5, v = p.getY(i) / w.h + 0.5;
    p.setZ(i, amp * Math.sin(u * Math.PI * 2 - 0.6) * (0.75 + 0.25 * (1 - v)));   // more sway at the bottom
    if (back) uv.setX(i, 1 - uv.getX(i));                  // so the back image reads the right way round
  }
  g.computeVertexNormals();
  return g;
}
function buildHanging(w, group) {
  group.updateMatrixWorld(true);
  const gy = group.position.y, zc = HANG_OUT + w.w / 2;
  const pivot = new THREE.Group();                          // turns around the hanging point
  pivot.position.set(0, 0, zc);
  group.add(pivot);
  const face = new THREE.Group(); face.rotation.y = Math.PI / 2;   // front faces along the wall (+x) at rest
  pivot.add(face);
  const side = (src, back) => {
    const mat = new THREE.MeshBasicMaterial({ color: 0xd9d6d0, side: back ? THREE.BackSide : THREE.FrontSide });
    const m = new THREE.Mesh(clothGeometry(w, back), mat);
    m.userData = { kind: 'work', i: w.i, back };
    face.add(m); clickables.push(m);
    texLoader.load(imgUrl(src, TEX_W), tex => {
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso;
      mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true;
    }, undefined, () => console.warn('Could not load', src));
  };
  side(w.src, false);
  side(w.backSrc || w.src, true);
  // hanging rod and two wires to the ceiling (they turn with the work)
  const rod = new THREE.Mesh(new THREE.BoxGeometry(w.w + 0.06, 0.022, 0.022), wireMat);
  rod.position.set(0, w.h / 2 + 0.011, 0); face.add(rod);
  const wireLen = RH - (gy + w.h / 2);
  for (const dx of [-w.w / 2 + 0.03, w.w / 2 - 0.03]) {
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.0025, 0.0025, wireLen, 6), wireMat);
    wire.position.set(dx, w.h / 2 + wireLen / 2, 0); face.add(wire);
  }
  const sh = new THREE.Mesh(new THREE.CircleGeometry(w.w * 0.6, 32), shadowMat);
  sh.rotation.x = -Math.PI / 2; sh.position.set(0, -gy + 0.003, zc); group.add(sh);
  // keep visitors out of the circle it turns in
  const r = w.w / 2 + 0.08, c = group.localToWorld(new V3(0, 0, zc));
  RECTS.push({ x0: c.x - r, x1: c.x + r, z0: c.z - r, z1: c.z + r });
  w.clothPos = c;
  w.sideDir = new V3(1, 0, 0).transformDirection(group.matrixWorld).setY(0).normalize();
  hangers.push({ w, pivot, angle: seeded(w.i) * Math.PI * 2, speed: w.spin ?? 0.12 });   // radians per second
  const plaque = makePlaque(w);
  plaque.position.set(-w.lead + LABEL_W / 2, 1.3 - gy, 0.003);
  w.labelX = 0;
  group.add(plaque);
  if (++texDone >= Math.min(10, WORKS.length)) ready();
}

/* ---------- wall sculptures: pieces on the wall with heads that stand out from it ---------- */
const turners = [];                                       // heads that follow the visitor and show the nearest view
function buildWallSculpture(w, group) {
  group.updateMatrixWorld(true);
  const gy = group.position.y, S = SCULPT_SCALE * (w.scale ?? 1);
  const baseYaw = Math.atan2(w.normal.x, w.normal.z);
  let x = -w.w / 2;
  w.parts.forEach((p, pi) => {
    const dw = p.width * S, dh = p.height * S, bottom = partBottom(w, p);
    const cx = x + dw / 2;
    // the flat part on the wall (threads, wire, cord)
    texLoader.load(p.wall, tex => {
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = maxAniso;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(dw, dh), new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.02, depthWrite: false }));
      m.position.set(cx, bottom + dh / 2 - gy, 0.006);
      m.userData = { kind: 'work', i: w.i };
      group.add(m); clickables.push(m); pickables.push(m);
    }, undefined, () => console.warn('Could not load', p.wall));
    // the head, standing out from the wall
    if (p.head) {
      const h = p.head, hx = x + h.x * dw, topY = bottom + dh * (1 - h.top);
      const views = h.views.map(([src, yaw]) => ({ src, yaw, tex: null }));
      const front = views.reduce((a, v) => Math.abs(v.yaw) < Math.abs(a.yaw) ? v : a, views[0]);
      const mat = new THREE.MeshBasicMaterial({ transparent: true, alphaTest: 0.35, color: 0xffffff });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.visible = false;
      mesh.userData = { kind: 'work', i: w.i };
      scene.add(mesh); clickables.push(mesh);
      const t = { mesh, views, baseYaw, tangent: new V3(1, 0, 0).transformDirection(group.matrixWorld).setY(0).normalize(), cur: null, H: (h.height || 0) * S, width: (h.width || 0) * S };
      Promise.all(views.map(v => texLoader.loadAsync(v.src).then(tx => { tx.colorSpace = THREE.SRGBColorSpace; v.tex = tx; }).catch(() => {}))).then(() => {
        if (!front.tex) return;
        if (!t.H) t.H = t.width * front.tex.image.height / front.tex.image.width;  // head height: given, or from the front view's width
        const centre = group.localToWorld(new V3(hx, topY - t.H / 2 - gy, (h.out ?? 0.12) * S));
        mesh.position.copy(centre);
        // its shadow on the wall, cast by a light above and to the right
        const fw = t.H * front.tex.image.width / front.tex.image.height;
        if (h.shadow) texLoader.load(h.shadow, st => {
          st.colorSpace = THREE.SRGBColorSpace;
          const sh = new THREE.Mesh(new THREE.PlaneGeometry(fw * 1.24, t.H * 1.24), new THREE.MeshBasicMaterial({ map: st, transparent: true, depthWrite: false }));
          sh.position.set(hx - 0.07 * S, topY - t.H / 2 - 0.06 * S - gy, 0.01); group.add(sh);
        });
        else { const sh = new THREE.Mesh(new THREE.PlaneGeometry(fw * 1.5, t.H * 1.15), shadowMat); sh.position.set(hx + 0.03, topY - t.H * 0.58 - gy, 0.004); group.add(sh); }
        turners.push(t); mesh.visible = true;
      });
    }
    x += dw + (w.gap ?? 0.5) * S;
  });
  const plaque = makePlaque(w);
  w.labelX = w.w / 2 + LABEL_GAP + LABEL_W / 2;
  plaque.position.set(w.labelX, 1.3 - gy, 0.003);
  group.add(plaque);
  if (++texDone >= Math.min(10, WORKS.length)) ready();
}
function updateTurners() {
  for (const t of turners) {
    const d = pos.clone().sub(t.mesh.position); d.y = 0;
    const want = Math.atan2(d.x, d.z);
    let rel = want - t.baseYaw; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    t.mesh.rotation.y = t.baseYaw + clamp(rel, -0.55, 0.55);
    // pick the photo taken from the nearest side (yaw: + = visitor on the right)
    const v = t.views.filter(v => v.tex).reduce((a, v) => Math.abs(v.yaw - rel) < Math.abs(a.yaw - rel) ? v : a);
    if (v !== t.cur) {
      t.cur = v; t.mesh.material.map = v.tex; t.mesh.material.needsUpdate = true;
      t.mesh.scale.set(t.H * v.tex.image.width / v.tex.image.height, t.H, 1);
    }
  }
}
function updateHangers(dt) {
  const focus = mode === 'work' && STOPS[current] && STOPS[current].kind === 'work' ? STOPS[current].i : -1;
  for (const h of hangers) {
    if (focus === h.w.i) {                                  // being looked at: settle so the chosen face is square on
      const target = Math.round(h.angle / (Math.PI * 2)) * Math.PI * 2;
      h.angle += (target - h.angle) * Math.min(1, dt * 2.5);
    } else h.angle += h.speed * dt;
    h.pivot.rotation.y = h.angle;
  }
}
let texDone = 0;
const ready = () => loaderEl.classList.add('hidden');
setTimeout(ready, 7000);

for (const w of WORKS) {
  const group = new THREE.Group();
  group.position.copy(w.pos).addScaledVector(w.normal, 0.01);
  group.lookAt(group.position.clone().add(w.normal));
  scene.add(group);

  const pool = new THREE.Mesh(new THREE.PlaneGeometry(w.w + 1.6, w.h + 1.9), poolMat);
  pool.position.set(0, 0.25, 0.002);
  group.add(pool);
  if (w.display === 'pedestal') { buildPedestals(w, group); continue; }
  if (w.display === 'hanging') { buildHanging(w, group); continue; }
  if (w.display === 'wallsculpture') { buildWallSculpture(w, group); continue; }

  const style = String(w.frame || 'none').toLowerCase();
  let front, edge = 0, side = null;
  const round = w.shape === 'round';                         // a round canvas (tondo)
  if (round) {
    side = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(w.w / 2, w.w / 2, CANVAS_D, 72), side);
    body.rotation.x = Math.PI / 2; body.position.z = CANVAS_D / 2;
    group.add(body);
    front = CANVAS_D + 0.001;
  } else if (style === 'none') {
    side = new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.9 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(w.w, w.h, CANVAS_D), side);
    body.position.z = CANVAS_D / 2;
    group.add(body);
    front = CANVAS_D + 0.001;
  } else {
    const f = new THREE.Mesh(new THREE.BoxGeometry(w.w + FRAME_W * 2, w.h + FRAME_W * 2, 0.04), FRAMES[style] || FRAMES.black);
    f.position.z = 0.02;
    group.add(f);
    front = 0.042; edge = FRAME_W;
  }
  const mat = new THREE.MeshBasicMaterial({ color: 0xd9d6d0 });
  const pic = new THREE.Mesh(round ? new THREE.CircleGeometry(w.w / 2, 72) : new THREE.PlaneGeometry(w.w, w.h), mat);
  pic.position.z = front;
  pic.userData = { kind: 'work', i: w.i };
  group.add(pic); clickables.push(pic);
  if (w.video && w.videoInset) {
    // a screen set into the work itself: [left, top, right, bottom] as fractions of the image
    const [x0, y0, x1, y1] = w.videoInset, iw = (x1 - x0) * w.w, ih = (y1 - y0) * w.h;
    const vmat = new THREE.MeshBasicMaterial({ color: 0x000000 });
    const vmesh = new THREE.Mesh(new THREE.PlaneGeometry(iw, ih), vmat);
    vmesh.position.set((x0 + x1) / 2 * w.w - w.w / 2, w.h / 2 - (y0 + y1) / 2 * w.h, front + 0.002);
    vmesh.userData = { kind: 'work', i: w.i, aspect: iw / ih };
    vmesh.visible = false;
    group.add(vmesh); clickables.push(vmesh);
    setupScreen(w, vmat, vmesh);
  } else if (w.video) setupScreen(w, mat);

  const plaque = makePlaque(w);
  w.labelX = w.w / 2 + edge + LABEL_GAP + LABEL_W / 2;
  plaque.position.set(w.labelX, -w.h / 2 - edge + LABEL_W / 4, 0.003);
  group.add(plaque);

  texLoader.load(imgUrl(w.src, TEX_W), tex => {
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    if (w.video && !w.videoInset) {                            // crop the still to the screen shape
      const ia = tex.image.width / tex.image.height, sa = w.w / w.h;
      if (ia > sa) { tex.repeat.set(sa / ia, 1); tex.offset.set((1 - sa / ia) / 2, 0); }
      else { tex.repeat.set(1, ia / sa); tex.offset.set(0, (1 - ia / sa) / 2); }
    }
    if (!mat.userData.playing) { mat.map = tex; mat.color.set(0xffffff); mat.needsUpdate = true; }
    if (side) side.color.copy(edgeColor(tex.image));
    if (++texDone >= Math.min(10, WORKS.length)) ready();
  }, undefined, () => {
    console.warn('Could not load', w.src);
    if (++texDone >= Math.min(10, WORKS.length)) ready();
  });
}
barEl.style.width = '100%';
if (!WORKS.length) ready();

/* ---------- movement & collisions ---------- */
const pos = new V3(0, EYE, RZ - 0.8);
let yaw = 0, pitch = 0.07, anim = null;
// test hook: #view=x,z,yaw opens the gallery at that spot
{ const m = /view=(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)/.exec(location.hash); if (m) { pos.set(+m[1], EYE, +m[2]); yaw = +m[3]; } }
const fadeEl = $('fade');

function blocked(x, z, r = 0.35) {
  if (x < -RX + MARGIN || x > RX - MARGIN || z < -RZ + MARGIN || z > RZ - MARGIN) return true;
  return RECTS.some(q => x > q.x0 - r && x < q.x1 + r && z > q.z0 - r && z < q.z1 + r);
}
function clampPos(p) {
  p.x = clamp(p.x, -RX + MARGIN, RX - MARGIN);
  p.z = clamp(p.z, -RZ + MARGIN, RZ - MARGIN);
  return p;
}
// Does the straight line from a to b pass through a free-standing wall?
function crossesWall(a, b) {
  return RECTS.some(q => {
    let t0 = 0, t1 = 1;
    for (const [p, d, lo, hi] of [[a.x, b.x - a.x, q.x0 - 0.2, q.x1 + 0.2], [a.z, b.z - a.z, q.z0 - 0.2, q.z1 + 0.2]]) {
      if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) return false; continue; }
      let u = (lo - p) / d, v = (hi - p) / d;
      if (u > v) [u, v] = [v, u];
      t0 = Math.max(t0, u); t1 = Math.min(t1, v);
      if (t0 > t1) return false;
    }
    return true;
  });
}
const ease = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
let fading = false;
function animateTo(toPos, toYaw, toPitch, dur) {
  const dy = ((toYaw - yaw + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  if (crossesWall(pos, toPos) || pos.distanceTo(toPos) > 16) {
    // walking through a wall would look wrong: fade, move, fade back
    anim = null; fading = true;
    fadeEl.classList.add('on');
    setTimeout(() => {
      pos.copy(toPos); yaw += dy; pitch = toPitch;
      fadeEl.classList.remove('on'); fading = false;
    }, 300);
    return;
  }
  anim = { p0: pos.clone(), p1: toPos, y0: yaw, y1: yaw + dy, q0: pitch, q1: toPitch, t: 0, dur };
}

// The part of the screen not covered by the top bar or the info panel.
const view = { x: 0, y: 0, tx: 0, ty: 0 };
function freeArea() {
  const info = $('info'), wide = innerWidth >= 820;
  const top = $('hud').offsetHeight + 14;
  let right = innerWidth, bottom = innerHeight;
  if (info.classList.contains('show')) {
    if (wide) right = innerWidth - info.offsetWidth - 32;
    else bottom = innerHeight - info.offsetHeight;
  }
  return {
    fx: right / innerWidth,
    fy: Math.max(0.2, (bottom - top) / innerHeight),
    dx: innerWidth / 2 - right / 2,
    dy: innerHeight / 2 - (top + bottom) / 2,
  };
}
function updateLayout() { const f = freeArea(); view.tx = f.dx; view.ty = f.dy; return f; }

// Move the visitor so a target (work, sign or wall) fills the free part of the screen.
function goTo(t) {
  fovTarget = FOV;
  const f = updateLayout();
  const tv = Math.tan(THREE.MathUtils.degToRad(FOV) / 2), th = tv * camera.aspect;
  const spanW = innerWidth >= 820 ? 2 * Math.max(t.w / 2, t.right || 0) + 0.15 : t.w * 1.08;
  const dist = Math.max(0.8, t.minDist || 0, t.h * 1.18 / (2 * tv * f.fy), spanW * 1.0 / (2 * th * f.fx));
  const to = clampPos(t.pos.clone().addScaledVector(t.normal, dist).setY(EYE));
  const d = Math.hypot(to.x - t.pos.x, to.z - t.pos.z);
  animateTo(to, Math.atan2(t.normal.x, t.normal.z), Math.atan2(t.pos.y - EYE, d),
    clamp(pos.distanceTo(to) / 4, 0.8, 2.6));
}
function workTarget(w) {
  if (w.display === 'hanging') {
    // look at one face from the side; w.showBack turns to the other face
    return { pos: w.clothPos.clone(), normal: w.sideDir.clone().multiplyScalar(w.showBack ? -1 : 1), w: w.w + 0.2, h: w.h + 0.2 };
  }
  if (w.display === 'wallsculpture') {
    const top = w.sTop + 0.1, bottom = Math.max(0.15, w.sBottom);
    return { pos: w.pos.clone().setY((top + bottom) / 2), normal: w.normal, w: w.w + 0.2, h: top - bottom, right: w.labelX + LABEL_W / 2 + 0.05 };
  }
  if (w.display === 'pedestal') {
    // frame the tops of the pedestals and the pieces on them
    const ph = w.pieceHeight || 0.14, maxTop = Math.max(...w.ped.map(p => p[2])), minTop = Math.min(...w.ped.map(p => p[2]));
    const top = Math.max(maxTop + ph + 0.08, w.video ? w.screenY + w.screenH / 2 + 0.06 : 0), bottom = minTop - Math.max(0.25, ph * 1.2);
    const pos = w.pos.clone().addScaledVector(w.normal, w.video ? 0.45 : 0.7).setY((top + bottom) / 2);
    const width = Math.max(w.ped.length === 1 ? Math.max(0.7, ph * 2.5) : w.pedSpan + 0.15, w.video ? w.screenW + 0.2 : 0);
    return { pos, normal: w.normal, w: width, h: top - bottom };
  }
  const bottom = w.pos.y - w.h / 2 - 0.04, top = Math.max(w.pos.y + w.h / 2, w.signTop || 0) + 0.04;
  const pos = w.pos.clone().setY((top + bottom) / 2);
  return { pos, normal: w.normal, w: w.w, h: top - bottom, right: w.labelX + LABEL_W / 2 + 0.05 };
}
function artistTarget(ai) {
  const info = artistInfo[ai], w = WORKS[info.first];
  const top = info.signPos.y + info.sign.h / 2, bottom = w.pos.y - w.h / 2;
  const mid = (top + bottom) / 2;
  const sx = info.signPos.x - info.face.t.x * info.sign.w / 2, sz = info.signPos.z - info.face.t.z * info.sign.w / 2;
  const width = Math.max(info.sign.w, w.w + w.labelX);
  const c = new V3(sx + info.face.t.x * width / 2, mid, sz + info.face.t.z * width / 2);
  // stand back far enough to be clear of a work hanging out from the wall
  return { pos: c, normal: w.normal, w: width, h: top - bottom, minDist: w.display === 'hanging' ? HANG_OUT + w.w + 1.1 : 0 };
}

/* ---------- info panel ---------- */
const body = $('iBody');
let current = -1, mode = null;                 // current = index into STOPS
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
function button(label, fn, dark) { const b = el('button', dark ? 'dark' : '', label); b.onclick = () => { stopTour(); fn(); }; return b; }

function inquire(w, anchor) {
  const subject = `Inquiry: "${w.title}" by ${w.artist} — ${GALLERY.exhibition}`;
  if (!GALLERY.inquireEmail) {
    const a = document.createElement('a');
    a.href = GALLERY.inquirePage; a.target = '_blank'; a.rel = 'noopener';
    copyText(subject);
    toast(`Copied: ${subject} — paste it into the message on the contact page.`);
    document.body.appendChild(a); a.click(); a.remove();
    return;
  }
  // Not every visitor has an email app set up (many use Gmail or Outlook in the browser), and a mailto: link
  // can't open from inside the website's iframe. So offer the ways to write, as real links the visitor clicks.
  const old = body.querySelector('.inq');
  if (old) { old.remove(); return; }
  const to = GALLERY.inquireEmail;
  const text = `Hello,\n\nI am interested in "${w.title}" by ${w.artist}${w.price ? ` (${w.price})` : ''}, shown in ${GALLERY.exhibition} at ${GALLERY.gallery}.\n\nThank you,\n`;
  const q = s => encodeURIComponent(s);
  const box = el('div', 'inq');
  box.append(el('p', 'inq-t', 'Write to the gallery with'));
  const row = el('div', 'inq-row');
  const link = (label, href, top) => {
    const l = el('a', '', label); l.href = href;
    if (top) l.target = '_top'; else { l.target = '_blank'; l.rel = 'noopener'; }
    l.onclick = () => { stopTour(); copyText(subject); };
    row.append(l);
  };
  link('Email app', `mailto:${to}?subject=${q(subject)}&body=${q(text)}`, true);
  link('Gmail', `https://mail.google.com/mail/?view=cm&fs=1&to=${q(to)}&su=${q(subject)}&body=${q(text)}`);
  link('Outlook', `https://outlook.live.com/mail/0/deeplink/compose?to=${q(to)}&subject=${q(subject)}&body=${q(text)}`);
  box.append(row);
  const addr = el('p', 'inq-a');
  addr.append(document.createTextNode('Or write to '));
  const copy = el('button', 'inq-copy', to);
  copy.title = 'Copy the address and subject';
  copy.onclick = () => { copyText(`${to}\n${subject}`); toast(`Copied ${to} and the subject: ${subject}`); };
  addr.append(copy, document.createTextNode(` · subject: ${subject}`));
  box.append(addr);
  (anchor || body.querySelector('.actions')).after(box);
}
function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).catch(() => fallbackCopy(text)); return; } } catch (e) {}
  fallbackCopy(text);
}
function fallbackCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text; ta.style.cssText = 'position:fixed;opacity:0;left:-9999px';
  document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
}
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 6000);
}

function showPanel(build) {
  body.replaceChildren();
  build(body);
  body.scrollTop = 0;
  $('info').classList.add('show');
  hideHint();
}
function showWork(w) {
  mode = 'work';
  showPanel(b => {
    b.append(el('h2', '', w.title || 'Untitled'));
    const an = el('span', 'artist', w.artist);
    an.onclick = () => { stopTour(); focusArtist(w.ai); };
    b.append(an);
    b.append(el('div', 'meta', [w.year, w.medium, w.size].filter(Boolean).join(' · ')));
    if (w.price || w.sold) {
      const pr = el('div', 'price', w.price || '');
      if (w.sold) pr.append(el('span', 'sold', 'Sold'));
      b.append(pr);
    }
    const act = el('div', 'actions');
    act.append(button('Inquire', () => inquire(w, act), true), button('Zoom', () => openViewer(imgUrl(w.showBack && w.backSrc ? w.backSrc : w.src, 2500), [w.title, w.artist, w.price].filter(Boolean).join(' — '))));
    if (w.video) act.append(button('Watch video', () => openVideo(w.fullVideo || w.video, [w.title, w.artist].join(' — '))));
    if (w.display === 'hanging') act.append(button('Other side', () => { w.showBack = !w.showBack; goTo(workTarget(w)); }));
    b.append(act);
    if (w.description) b.append(el('div', 'text', w.description));
    const about = el('div', 'about');
    about.append(el('h3', '', 'About the artist'), el('div', 'text', ARTISTS[w.ai].about || ''));
    b.append(about);
  });
}
function showArtist(ai) {
  mode = 'artist';
  const a = ARTISTS[ai], n = a.works.length;
  showPanel(b => {
    b.append(el('div', 'kicker', 'Artist'), el('h2', '', a.name));
    b.append(el('div', 'meta', `${n} work${n === 1 ? '' : 's'} in ${GALLERY.exhibition}`));
    const act = el('div', 'actions');
    act.append(button('View the works →', () => go(STOPS.findIndex(s => s.kind === 'work' && s.i === artistInfo[ai].first)), true));
    b.append(act);
    b.append(el('div', 'text', a.about || ''));
  });
}
function showStatement() {
  mode = 'statement';
  showPanel(b => {
    b.append(el('div', 'kicker', `${GALLERY.gallery} · ${GALLERY.dates}`), el('h2', '', `${GALLERY.exhibition} — ${STATEMENT.title}`));
    b.append(el('div', 'text', STATEMENT.text), el('div', 'sign', STATEMENT.signature));
    const act = el('div', 'actions');
    act.append(button('Start the tour →', () => go(1), true));
    b.append(act);
  });
}
function hideInfo() { $('info').classList.remove('show'); mode = null; updateLayout(); }
function hideHint() { $('hint').classList.add('hidden'); }

function go(k) {
  current = (k + STOPS.length) % STOPS.length;
  const s = STOPS[current];
  if (s.kind === 'statement') { showStatement(); goTo(ENTRANCE); }
  else { const w = WORKS[s.i]; showWork(w); goTo(workTarget(w)); }
}
function focusArtist(ai) {
  current = STOPS.findIndex(s => s.kind === 'work' && s.i === artistInfo[ai].first);
  showArtist(ai);
  goTo(artistTarget(ai));
}
$('nextBtn').onclick = () => { stopTour(); mode === 'artist' ? go(current) : go(current + 1); };
$('prevBtn').onclick = () => { stopTour(); go(current - 1); };
$('closeBtn').onclick = () => { stopTour(); hideInfo(); };

let tourTimer = null;
function stopTour() {
  if (tourTimer) { clearInterval(tourTimer); tourTimer = null; $('tourBtn').textContent = 'Tour'; }
}
$('tourBtn').onclick = () => {
  if (tourTimer) return stopTour();
  go(current < 0 ? 0 : current + 1);
  tourTimer = setInterval(() => go(current + 1), 8000);
  $('tourBtn').textContent = 'Stop';
};

const fsBtn = $('fsBtn');
if (!document.documentElement.requestFullscreen) fsBtn.style.display = 'none';
fsBtn.onclick = () => document.fullscreenElement
  ? document.exitFullscreen()
  : document.documentElement.requestFullscreen().catch(() => {});

/* ---------- artist index ---------- */
const listEl = $('list'), items = $('listItems');
{
  const st = el('li', 'st', STATEMENT.title);
  st.onclick = () => { listEl.classList.remove('show'); go(0); };
  items.append(st);
  ARTISTS.forEach((a, ai) => {
    const li = el('li', '', a.name);
    li.append(el('span', '', String(a.works.length)));
    li.onclick = () => { listEl.classList.remove('show'); stopTour(); focusArtist(ai); };
    items.append(li);
  });
}
$('artistsBtn').onclick = () => { stopTour(); listEl.classList.add('show'); };
$('listClose').onclick = () => listEl.classList.remove('show');

/* ---------- zoom viewer ---------- */
const lb = $('lb'), lbImg = $('lbImg');
const VZ = { s: 1, base: 1, x: 0, y: 0, pts: new Map(), pinch: 0, moved: 0, lastTap: 0 };
const lbArea = () => [innerWidth, innerHeight - 56];
function vApply() { lbImg.style.transform = `translate(${VZ.x}px, ${VZ.y}px) scale(${VZ.s})`; }
function vFit() {
  const iw = lbImg.naturalWidth, ih = lbImg.naturalHeight;
  if (!iw) return;
  const [aw, ah] = lbArea();
  VZ.base = VZ.s = Math.min(aw * 0.94 / iw, ah * 0.94 / ih);
  VZ.x = (aw - iw * VZ.s) / 2; VZ.y = (ah - ih * VZ.s) / 2;
  vApply();
}
function vZoomAt(cx, cy, f) {
  const ns = clamp(VZ.s * f, VZ.base, VZ.base * 10);
  VZ.x = cx - (cx - VZ.x) * ns / VZ.s; VZ.y = cy - (cy - VZ.y) * ns / VZ.s; VZ.s = ns;
  vApply();
}
const vCenter = () => { const [aw, ah] = lbArea(); return [aw / 2, ah / 2]; };
const lbVid = $('lbVid');
function openVideo(src, caption) {
  $('lbCap').textContent = caption || '';
  lb.classList.add('show', 'video');
  keys.clear();
  lbVid.src = src;
  lbVid.muted = false;
  lbVid.play().catch(() => { lbVid.muted = true; lbVid.play().catch(() => {}); });
}
function openViewer(src, caption) {
  lb.classList.remove('video');
  $('lbCap').textContent = caption || '';
  lbImg.onload = vFit;
  lbImg.onerror = () => { $('lbCap').textContent = 'This image could not be loaded.'; };
  lbImg.src = src;
  lb.classList.add('show');
  keys.clear();
  if (lbImg.complete && lbImg.naturalWidth) vFit();
}
function closeViewer() { lb.classList.remove('show', 'video'); VZ.pts.clear(); lbVid.pause(); }
$('lbClose').onclick = closeViewer;
$('lbFit').onclick = vFit;
$('lbIn').onclick = () => vZoomAt(...vCenter(), 1.5);
$('lbOut').onclick = () => vZoomAt(...vCenter(), 1 / 1.5);
lb.addEventListener('wheel', e => { e.preventDefault(); vZoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.002)); }, { passive: false });
lb.addEventListener('pointerdown', e => {
  if (e.target.closest('#lbBar')) return;
  VZ.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  lb.setPointerCapture(e.pointerId);
  if (VZ.pts.size === 1) VZ.moved = 0;
  if (VZ.pts.size === 2) { const [p, q] = [...VZ.pts.values()]; VZ.pinch = Math.hypot(p.x - q.x, p.y - q.y); VZ.moved = 99; }
  lb.classList.add('dragging');
});
lb.addEventListener('pointermove', e => {
  const prev = VZ.pts.get(e.pointerId);
  if (!prev) return;
  const cur = { x: e.clientX, y: e.clientY };
  VZ.pts.set(e.pointerId, cur);
  if (VZ.pts.size === 2) {
    const [p, q] = [...VZ.pts.values()], dist = Math.hypot(p.x - q.x, p.y - q.y);
    if (VZ.pinch) vZoomAt((p.x + q.x) / 2, (p.y + q.y) / 2, dist / VZ.pinch);
    VZ.pinch = dist;
  } else {
    VZ.x += cur.x - prev.x; VZ.y += cur.y - prev.y;
    VZ.moved += Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    vApply();
  }
});
function vEnd(e) {
  if (!VZ.pts.has(e.pointerId)) return;
  VZ.pts.delete(e.pointerId);
  if (VZ.pts.size < 2) VZ.pinch = 0;
  if (!VZ.pts.size) {
    lb.classList.remove('dragging');
    if (e.type === 'pointerup' && VZ.moved < 6) {
      const now = performance.now();
      if (now - VZ.lastTap < 320) { VZ.s > VZ.base * 1.05 ? vFit() : vZoomAt(e.clientX, e.clientY, 3); VZ.lastTap = 0; }
      else VZ.lastTap = now;
    }
  }
}
lb.addEventListener('pointerup', vEnd);
lb.addEventListener('pointercancel', vEnd);

/* ---------- pointer input (3D) ---------- */
const cv = renderer.domElement;
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const ring = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.24, 40), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35 }));
ring.rotation.x = -Math.PI / 2; ring.visible = false;
scene.add(ring);
const pickables = [floor, ...wallMeshes, ...clickables];
function pick(e) {
  ndc.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
  return raycaster.intersectObjects(pickables, false)[0];
}
function hover(e) {
  const hit = pick(e);
  cv.classList.toggle('pointer', !!(hit && hit.object.userData.kind));
  ring.visible = !!hit && hit.object === floor;
  if (ring.visible) ring.position.set(hit.point.x, 0.01, hit.point.z);
}
function walkTo(point) {
  const to = clampPos(new V3(point.x, EYE, point.z));
  if (blocked(to.x, to.z, 0.3)) return;
  hideInfo(); current = -1;
  fovTarget = FOV;
  animateTo(to, yaw, pitch * 0.5, clamp(pos.distanceTo(to) / 3, 0.4, 2.5));
}
const zoomBy = f => { fovTarget = clamp(fovTarget * f, FOV_MIN, FOV_MAX); };

cv.addEventListener('wheel', e => { e.preventDefault(); zoomBy(Math.exp(e.deltaY * 0.001)); hideHint(); }, { passive: false });
const touches = new Map();
let drag = null, pinch = 0;
cv.addEventListener('pointerdown', e => {
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  cv.setPointerCapture(e.pointerId);
  stopTour(); hideHint();
  if (touches.size === 1) drag = { id: e.pointerId, lx: e.clientX, ly: e.clientY, moved: 0 };
  else if (touches.size === 2) {
    const [p, q] = [...touches.values()];
    pinch = Math.hypot(p.x - q.x, p.y - q.y);
    if (drag) drag.moved = 99;
  }
});
cv.addEventListener('pointermove', e => {
  if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size === 2 && pinch) {
    const [p, q] = [...touches.values()], dist = Math.hypot(p.x - q.x, p.y - q.y);
    if (dist > 0) zoomBy(pinch / dist);
    pinch = dist;
    return;
  }
  if (drag && e.pointerId === drag.id) {
    const dx = e.clientX - drag.lx, dy = e.clientY - drag.ly;
    drag.lx = e.clientX; drag.ly = e.clientY;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    if (drag.moved > 6) {
      anim = null; ring.visible = false;
      cv.classList.add('dragging');
      const k = 0.005 * camera.fov / FOV;
      yaw += dx * k;
      pitch = clamp(pitch + dy * k, -1.2, 1.2);
    }
  } else if (e.pointerType === 'mouse' && !drag) hover(e);
});
function endPointer(e) {
  touches.delete(e.pointerId);
  if (touches.size < 2) pinch = 0;
  if (!drag || e.pointerId !== drag.id) return;
  if (e.type === 'pointerup' && drag.moved <= 6 && !fading) {
    const hit = pick(e), u = hit && hit.object.userData;
    if (u && u.kind === 'work') {
      const k = STOPS.findIndex(s => s.kind === 'work' && s.i === u.i);
      if (WORKS[u.i].display === 'hanging' && !!u.back !== !!WORKS[u.i].showBack) {   // clicked the other face
        WORKS[u.i].showBack = !!u.back; if (k === current) { goTo(workTarget(WORKS[u.i])); return; }
      }
      if (k === current && mode === 'work' && !anim) {
        const w = WORKS[u.i];
        openViewer(imgUrl(w.showBack && w.backSrc ? w.backSrc : w.src, 2500), [w.title, w.artist, w.price].filter(Boolean).join(' — '));
      } else go(k);
    } else if (u && u.kind === 'artist') focusArtist(u.ai);
    else if (u && u.kind === 'statement') go(0);
    else if (u && u.kind === 'poster') openViewer(STATEMENT.poster, `${GALLERY.exhibition} — ${GALLERY.gallery}`);
    else if (hit && hit.object === floor) walkTo(hit.point);
  }
  drag = null;
  cv.classList.remove('dragging');
}
cv.addEventListener('pointerup', endPointer);
cv.addEventListener('pointercancel', endPointer);
cv.addEventListener('pointerleave', () => { ring.visible = false; });

/* ---------- keyboard ---------- */
const keys = new Set();
addEventListener('keydown', e => {
  if (e.code === 'Escape') {
    if (lb.classList.contains('show')) closeViewer();
    else if (listEl.classList.contains('show')) listEl.classList.remove('show');
    else hideInfo();
    return;
  }
  if (lb.classList.contains('show')) {
    if (e.key === '+' || e.key === '=') vZoomAt(...vCenter(), 1.5);
    if (e.key === '-') vZoomAt(...vCenter(), 1 / 1.5);
    return;
  }
  if (listEl.classList.contains('show')) return;
  if (e.key === '+' || e.key === '=') { zoomBy(0.85); return; }
  if (e.key === '-') { zoomBy(1 / 0.85); return; }
  if (e.code.startsWith('Arrow')) e.preventDefault();
  keys.add(e.code);
  stopTour(); hideHint();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

/* ---------- loop ---------- */
const clock = new THREE.Clock();
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);

  if (anim) {
    anim.t += dt / anim.dur;
    const k = ease(Math.min(anim.t, 1));
    pos.lerpVectors(anim.p0, anim.p1, k);
    yaw = anim.y0 + (anim.y1 - anim.y0) * k;
    pitch = anim.q0 + (anim.q1 - anim.q0) * k;
    if (anim.t >= 1) anim = null;
  }

  const f = (keys.has('KeyW') || keys.has('ArrowUp')) - (keys.has('KeyS') || keys.has('ArrowDown'));
  const s = keys.has('KeyD') - keys.has('KeyA');
  const turn = keys.has('ArrowLeft') - keys.has('ArrowRight');
  if (f || s || turn) {
    anim = null;
    yaw += turn * 1.8 * dt;
    const mx = (-Math.sin(yaw) * f + Math.cos(yaw) * s) * 3 * dt;
    const mz = (-Math.cos(yaw) * f - Math.sin(yaw) * s) * 3 * dt;
    if (!blocked(pos.x + mx, pos.z)) pos.x += mx;
    if (!blocked(pos.x, pos.z + mz)) pos.z += mz;
  }

  const kk = Math.min(1, dt * 6);
  if (Math.abs(view.x - view.tx) > 0.1 || Math.abs(view.y - view.ty) > 0.1) {
    view.x += (view.tx - view.x) * kk; view.y += (view.ty - view.y) * kk;
  }
  if (Math.abs(camera.fov - fovTarget) > 0.01) camera.fov += (fovTarget - camera.fov) * Math.min(1, dt * 10);
  camera.setViewOffset(innerWidth, innerHeight, view.x, view.y, innerWidth, innerHeight);

  camera.position.copy(pos);
  updateScreens(dt);
  for (const b of billboards) b.rotation.y = Math.atan2(pos.x - b.position.x, pos.z - b.position.z);
  updateTurners(); updateHangers(dt);
  camera.rotation.set(pitch, yaw, 0);
  if (!lb.classList.contains('show') && !listEl.classList.contains('show')) renderer.render(scene, camera);
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
  updateLayout();
  view.x = view.tx; view.y = view.ty;
  if (lb.classList.contains('show')) vFit();
});
}

/* ---------- keep panels on the part of the frame that is on screen ----------
   Embedded in a page, the frame can be taller than the phone screen (or partly
   scrolled away), so a panel pinned to its bottom would sit off screen. This
   measures the hidden strips and moves the artist list, info sheet and hint in. */
(function watchVisibleArea() {
  if (!('IntersectionObserver' in window) || window.top === window) return;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1';
  document.body.appendChild(probe);
  const root = document.documentElement;
  new IntersectionObserver(([e]) => {
    const b = e.boundingClientRect, r = e.intersectionRect, seen = e.isIntersecting && r.height > 80;
    const top = seen ? Math.max(0, Math.round(r.top - b.top)) : 0;
    const bottom = seen ? Math.max(0, Math.round(b.bottom - r.bottom)) : 0;
    root.style.setProperty('--hide-t', top + 'px');
    root.style.setProperty('--hide-b', bottom + 'px');
  }, { threshold: Array.from({ length: 51 }, (_, i) => i / 50) }).observe(probe);
})();
