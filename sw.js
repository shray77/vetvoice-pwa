/* VetVoice PWA — service worker: app shell + данные в кешах.
 * Стратегия:
 *  - precache: html/css/js/иконки (версия в имени кеша);
 *  - data/*.json — cache-first с фоновым обновлением (stale-while-revalidate):
 *    после выхода новой версии базы обновятся на второй запуск;
 *  - навигация — cache-first на index.html: офлайн-запуск с иконки. */
const VERSION = 'vv4';
const SHELL = `vv-shell-${VERSION}`;
const CORE = `vv-core-${VERSION}`;
const REF = `vv-ref-${VERSION}`;

const PRECACHE = [
  'index.html', 'css/styles.css', 'js/engine.js', 'js/voice.js', 'js/app.js',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'assets/icons/animals/animal_dog.svg', 'assets/icons/animals/animal_cat.svg',
  'assets/icons/animals/animal_cattle.svg', 'assets/icons/animals/animal_sheep.svg',
  'assets/icons/animals/animal_pig.svg', 'assets/icons/animals/animal_horse.svg',
  'assets/icons/animals/animal_poultry.svg', 'assets/icons/animals/animal_bee.svg',
  'assets/icons/animals/animal_fur.svg', 'assets/icons/animals/animal_rabbit.svg',
  'assets/icons/animals/animal_camel.svg', 'assets/icons/animals/animal_paw.svg',
];
const CORE_DATA = ['data/index.json', 'data/animals.json', 'data/drugs.json'];
const REF_DATA = [
  'data/mia_classes.json', 'data/mia_drugs.json', 'data/withdrawal.json',
  'data/interactions.json', 'data/side_effects.json', 'data/diseases.json',
  'data/emergency.json', 'data/antidotes.json', 'data/fluid.json',
  'data/protocols.json', 'data/dose_adjustments.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const shell = await caches.open(SHELL);
    await shell.addAll(PRECACHE);
    const core = await caches.open(CORE);
    await core.addAll(CORE_DATA);
    const ref = await caches.open(REF);
    await ref.addAll(REF_DATA);
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const key of await caches.keys())
      if (![SHELL, CORE, REF].includes(key)) await caches.delete(key);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  // JSON-данные: network-first с фолбэком на кеш. Cache-first оставлял
  // смешанное состояние «новый index.json + старый drugs.json» (id в индексе
  // вели к чужим препаратам). Онлайн всегда свежо, офлайн — из кеша.
  if (url.pathname.includes('/data/')) {
    e.respondWith((async () => {
      const cache = await caches.open(url.pathname.includes('drugs.json') || url.pathname.includes('index.json') || url.pathname.includes('animals.json') ? CORE : REF);
      try {
        const r = await fetch(e.request);
        if (r.ok) { cache.put(e.request, r.clone()); return r; }
      } catch {}
      return (await cache.match(e.request)) ||
        new Response('{"_offline":true}', { headers: { 'Content-Type': 'application/json' } });
    })());
    return;
  }
  // Остальное (shell): cache-first, обновление при неудаче сети.
  // Фолбэк «index.html» — только для навигации (e.request.mode === 'navigate'):
  // раньше любой непрекешенный ресурс (скрипт/картинка) получал HTML вместо
  // своего тела → SyntaxError в консоли. Для ресурсов — честный ответ сети.
  e.respondWith((async () => {
    const cache = await caches.open(SHELL);
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const fetchP = fetch(e.request).then((r) => { if (r.ok) cache.put(e.request, r.clone()); return r; }).catch(() => null);
    if (cached) return cached;
    const net = await fetchP;
    if (net) return net;
    if (e.request.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  })());
});
