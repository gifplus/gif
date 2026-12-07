/* 白菜服务 · 离线与缓存层
   策略：导航网络优先（2.5s 超时回退缓存）；重资源缓存优先；卡密表网络优先（离线仍可校验）；
   目的：复访不再重复下载 9.4MB 抠图引擎，突发流量下 Pages 回源压力大幅下降。 */
const VER = 'v8';
const CORE = 'core-' + VER;

const STATIC = [
  './', './index.html', './brand-logo.png', './favicon.ico', './favicon-32.png',
  './apple-touch-icon.png', './icon-512.png', './og-share.png'
];

self.addEventListener('install', event => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CORE).then(c => c.addAll(STATIC).catch(() => {}))
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CORE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isHeavy(path) {
  return /vision_wasm_internal\.(wasm|js)|vision_bundle\.mjs|selfie_segmenter\.tflite|font-(regular|bold|black)\.woff2|brand-logo\.png|icon-512\.png|apple-touch-icon\.png|crown\.webp/.test(path);
}
function isCodes(path) { return /codes-[dwmy]\.json/.test(path); }

async function put(cacheName, req, resp) {
  if (!resp || resp.status !== 200 || resp.type === 'opaque') return;
  const c = await caches.open(cacheName);
  c.put(req, resp.clone()).catch(() => {});
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   /* 第三方 CDN 交给浏览器缓存 */

  /* 1) 页面导航：先拿新的，慢就用缓存顶上 */
  if (req.mode === 'navigate' || /\/index\.html$|\/$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CORE);
      const net = fetch(req).then(r => { put(CORE, './index.html', r); return r; }).catch(() => null);
      const timeout = new Promise(r => setTimeout(() => r(null), 2500));
      const r = await Promise.race([net, timeout]);
      if (r) return r;
      const hit = await cache.match('./index.html') || await cache.match('./');
      return hit || net || Response.error();
    })());
    return;
  }

  /* 2) 大资源：缓存优先，后台悄悄更新 */
  if (isHeavy(url.pathname)) {
    event.respondWith((async () => {
      const hit = await caches.match(req);
      const net = fetch(req).then(r => { put('heavy-' + VER, req, r); return r; }).catch(() => null);
      return hit || net || Response.error();
    })());
    return;
  }

  /* 3) 卡密表：网络优先，失败用缓存（离线也能开通） */
  if (isCodes(url.pathname)) {
    event.respondWith((async () => {
      try {
        const r = await fetch(req);
        put('data-' + VER, req, r);
        return r;
      } catch (e) {
        const hit = await caches.match(req);
        if (hit) return hit;
        throw e;
      }
    })());
    return;
  }

  /* 4) 其余静态：缓存优先 + 后台更新 */
  event.respondWith((async () => {
    const hit = await caches.match(req);
    const net = fetch(req).then(r => { put('misc-' + VER, req, r); return r; }).catch(() => null);
    return hit || net || Response.error();
  })());
});

/* 页面点“检查更新”时可直接唤新版本 */
self.addEventListener('message', e => { if (e.data === 'skip-waiting') self.skipWaiting(); });
