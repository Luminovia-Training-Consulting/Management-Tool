import { normalizeCommitHash } from '../../shared/utils/version'

function buildServiceWorkerSource(commitHash: string): string {
  return `const SW_VERSION = '${commitHash}';
const CACHE_NAME = 'luminovia-pwa-${commitHash}';
const STATIC_ASSETS = [
  '/manifest.webmanifest',
  '/favicon.svg',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/apple-touch-icon.png',
];

const OFFLINE_HTML = '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Luminovia CMS — Offline</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,sans-serif;background:#0b1222;color:#f8fafc;padding:24px;text-align:center}.card{max-width:440px;background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);border-radius:20px;padding:32px}h1{margin:0 0 10px;font-size:22px}p{margin:0 0 8px;color:#cbd5e1;line-height:1.5;font-size:14px}.en{color:#94a3b8;font-size:13px}button{margin-top:20px;background:#1d4ed8;color:#fff;border:0;border-radius:12px;padding:10px 18px;font-weight:600;cursor:pointer}</style></head><body><div class="card"><h1>Offline</h1><p>Keine Verbindung zu Luminovia CMS. Bitte Internetverbindung prüfen und erneut laden.</p><p class="en">No connection to Luminovia CMS. Please check your internet connection and reload.</p><button onclick="location.reload()">Neu laden / Reload</button></div></body></html>';

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith('luminovia-pwa-') && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim())
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((clients) => {
        for (const client of clients) {
          client.postMessage({ type: 'SW_ACTIVATED', version: SW_VERSION });
        }
      }),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js') return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req.url, { cache: 'no-store', credentials: 'same-origin', redirect: 'follow' })
        .catch(() => fetch(req))
        .catch(() =>
          new Response(OFFLINE_HTML, {
            status: 503,
            headers: { 'Content-Type': 'text/html; charset=utf-8' },
          }),
        ),
    );
    return;
  }

  if (url.pathname.startsWith('/_nuxt/')) {
    event.respondWith(
      caches
        .open(CACHE_NAME)
        .then(async (cache) => {
          const cached = await cache.match(req);
          if (cached) return cached;
          try {
            const res = await fetch(req);
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => undefined);
            }
            return res;
          } catch {
            return new Response('', { status: 504 });
          }
        })
        .catch(() => fetch(req).catch(() => new Response('', { status: 504 }))),
    );
    return;
  }

  const isBrandAsset = STATIC_ASSETS.includes(url.pathname);

  if (isBrandAsset) {
    event.respondWith(
      caches
        .open(CACHE_NAME)
        .then(async (cache) => {
          try {
            const res = await fetch(req);
            if (res && res.ok && res.type === 'basic') {
              cache.put(req, res.clone()).catch(() => undefined);
            }
            return res;
          } catch {
            const cached = await cache.match(req);
            if (cached) return cached;
            return new Response('', { status: 504 });
          }
        })
        .catch(() => fetch(req).catch(() => new Response('', { status: 504 }))),
    );
  }
});
`
}

export default defineEventHandler((event) => {
  const commitHash = normalizeCommitHash(useRuntimeConfig().public.commitHash)
  setResponseHeader(event, 'Content-Type', 'application/javascript; charset=utf-8')
  setResponseHeader(event, 'Service-Worker-Allowed', '/')
  setResponseHeader(event, 'Cache-Control', 'no-cache, no-store, must-revalidate')
  return buildServiceWorkerSource(commitHash)
})
