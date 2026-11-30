// オフラインでも起動できるようにするためのサービスワーカー
// アプリを更新したら CACHE の番号を上げてください（例: v2）
const CACHE = 'shokuzai-v4';
const LIB = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
const ASSETS = [
  './', './index.html', './style.css', './app.js', './recipes.js', './manifest.webmanifest',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', LIB,
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // スキャナーのライブラリ：キャッシュ優先
  if (req.url === LIB) {
    e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
    return;
  }

  // アプリ本体：ネットにつながれば最新版、だめならキャッシュ
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req)
        .then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then(hit => hit || caches.match('./index.html')))
    );
  }
  // それ以外（商品名検索など）はそのまま通信
});
