const CACHE = 'qalami-v2';
const ASSETS = [
  './', './index.html', './style.css',
  './db.js', './ocr.js', './engine.js', './ui.js', './features.js',
  './jspdf.umd.min.js', './pdf.min.mjs', './pdf.worker.min.mjs',
  './cairo-ar.woff2', './cairo-lat.woff2', './ruqaa-ar.woff2',
  './ruqaa-ar-bold.woff2', './amiri-ar.woff2', './amiri-ar-bold.woff2',
  './icon.svg', './manifest.webmanifest',
  './vendor/tesseract.min.js', './vendor/worker.min.js',
  './vendor/tesseract-core-lstm.wasm.js', './vendor/tesseract-core-simd-lstm.wasm.js',
  './vendor/ara.traineddata'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // التطبيق كله أوفلاين، مفيش طلبات خارجية مطلوبة
  e.respondWith(
    caches.match(req).then(hit => hit || fetch(req).then(res => {
      const copy = res.clone();
      caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
      return res;
    }).catch(() => caches.match('./index.html')))
  );
});
