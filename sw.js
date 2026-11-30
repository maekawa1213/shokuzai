// オフラインでも起動できるようにするためのサービスワーカー
// アプリを更新したら、ここの番号と index.html の ?v= の番号を同じだけ上げてください（例: v11）
const CACHE = 'shokuzai-v10';
const LIB = 'https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js';
const ASSETS = [
  './', './index.html', './style.css?v=10', './app.js?v=10', './recipes.js?v=10', './manifest.webmanifest',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png', LIB,
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      // ブラウザの一時保存を使わず、必ずサーバーから最新を取る
      .then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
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

  // アプリ本体：毎回サーバーに最新か確認（古いファイルが混ざらないように）。
  // つながらないときだけキャッシュを使う
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then(res => {
          if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
          return res;
        })
        .catch(() => caches.match(req).then(hit =>
          hit || caches.match(req, { ignoreSearch: true }).then(h2 => h2 || caches.match('./index.html'))))
    );
  }
  // それ以外（商品名検索など）はそのまま通信
});
