// Service worker : fonctionnement hors ligne + réception des fichiers partagés (Android).
// Changer VERSION à chaque mise en ligne d'une nouvelle version.
const VERSION = 'classeur-1.24.0';
const SHELL = [
  './', 'index.html', 'redirect.html', 'manifest.webmanifest', 'css/app.css',
  'src/main.js', 'src/config.js', 'src/util.js', 'src/store.js', 'src/meta.js', 'src/auth.js',
  'src/drive-graph.js', 'src/drive-demo.js', 'src/ui.js', 'src/attente.js', 'src/viewer.js', 'src/annotations.js', 'src/annotations-core.js', 'src/import.js', 'src/layout.js',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'src/offline.js', 'src/smart.js',
  // Visionneuse PDF : disponible hors ligne dès l'installation.
  'vendor/pdfjs/pdf.min.mjs',
  'vendor/pdfjs/pdf.worker.min.mjs',
  'vendor/pdfjs/wasm/jbig2.wasm',
  'vendor/pdfjs/wasm/openjpeg.wasm',
  'vendor/pdfjs/wasm/qcms_bg.wasm',
  'vendor/pdfjs/iccs/CGATS001Compat-v2-micro.icc',
  'vendor/pdfjs/standard_fonts/FoxitDingbats.pfb',
  'vendor/pdfjs/standard_fonts/FoxitFixed.pfb',
  'vendor/pdfjs/standard_fonts/FoxitFixedBold.pfb',
  'vendor/pdfjs/standard_fonts/FoxitFixedBoldItalic.pfb',
  'vendor/pdfjs/standard_fonts/FoxitFixedItalic.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSerif.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSerifBold.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSerifBoldItalic.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSerifItalic.pfb',
  'vendor/pdfjs/standard_fonts/FoxitSymbol.pfb',
  'vendor/pdfjs/standard_fonts/LiberationSans-Bold.ttf',
  'vendor/pdfjs/standard_fonts/LiberationSans-BoldItalic.ttf',
  'vendor/pdfjs/standard_fonts/LiberationSans-Italic.ttf',
  'vendor/pdfjs/standard_fonts/LiberationSans-Regular.ttf',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('classeur-') && k !== VERSION && k !== 'classeur-files') await caches.delete(k); // jamais les caches de Mizan (même adresse dans l'appli)
    await self.clients.claim();
  })());
});

self.addEventListener('message', (e) => { if (e.data === 'skip') self.skipWaiting(); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return; // OneDrive / Microsoft : jamais mis en cache

  if (e.request.method === 'POST' && url.pathname.endsWith('/share')) {
    e.respondWith(receiveShare(e.request));
    return;
  }
  if (e.request.method !== 'GET') return;

  // Application : réseau d'abord (toujours à jour), copie locale si hors ligne.
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    const nav = e.request.mode === 'navigate' && !url.pathname.endsWith('redirect.html');
    const key = nav ? new URL('./', self.registration.scope).href : e.request;
    try {
      const r = await fetch(e.request, { cache: 'no-cache' });
      if (r.ok && !r.redirected) cache.put(key, r.clone());
      return r;
    } catch {
      return (await cache.match(key, { ignoreSearch: true })) || new Response('Hors ligne', { status: 503 });
    }
  })());
});

async function receiveShare(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open('share-inbox');
    let i = 0;
    for (const f of form.getAll('files')) {
      if (!(f instanceof File)) continue;
      await cache.put(`share/${Date.now()}-${i++}`, new Response(f, {
        headers: { 'content-type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name) },
      }));
    }
  } catch (err) { /* rien à faire : l'app s'ouvrira sans fichier */ }
  return Response.redirect(new URL('./?share=1', self.registration.scope).href, 303);
}
