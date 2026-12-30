// يتيح فتح الموقع دون إنترنت. بيانات الرحلات نفسها يحفظها Firestore محليًا.
// النطاق agoulh.github.io مشترك مع مشاريع أخرى، فلا نمسّ إلا الكاش الذي يبدأ بـ PREFIX.
const PREFIX = 'trip-budget-';
const CACHE = PREFIX + 'v1';
const PAGE = new URL('index.html', self.registration.scope).href;
const LOCAL = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png'];
// ملفات بإصدارات ثابتة في روابطها، فلا تتغير ويمكن حفظها دائمًا
const STATIC_HOSTS = [
  'cdn.jsdelivr.net', 'cdnjs.cloudflare.com', 'www.gstatic.com',
  'fonts.googleapis.com', 'fonts.gstatic.com'
];
const NETWORK_WAIT_MS = 4000;

const isStatic = (url) => STATIC_HOSTS.includes(new URL(url).hostname);
const fetchCors = (url) => fetch(url, { mode: 'cors', credentials: 'omit' });

async function fetchAndStore(cache, url) {
  const res = await fetchCors(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  await cache.put(url, res.clone());
  return res;
}

// المكتبات تُستخرج من الصفحة نفسها، فلا توجد قائمة ثانية تحتاج تحديثًا عند ترقيتها
function pageAssets(html) {
  const found = html.matchAll(/(?:<script src|<link href|from)[= ]+"(https:[^"]+)"/g);
  return [...new Set([...found].map((m) => m[1].replace(/&amp;/g, '&')))].filter(isStatic);
}

async function precache() {
  const cache = await caches.open(CACHE);
  const page = await fetch(PAGE, { cache: 'no-cache' });
  if (!page.ok) throw new Error(`page ${page.status}`);
  await cache.put(PAGE, page.clone());
  await cache.addAll(LOCAL);
  await Promise.all(pageAssets(await page.text()).map(async (url) => {
    const res = await fetchAndStore(cache, url);
    if (new URL(url).hostname !== 'fonts.googleapis.com') return;
    const fonts = [...new Set([...(await res.text()).matchAll(/url\((https:[^)]+)\)/g)].map((m) => m[1]))];
    await Promise.all(fonts.map((font) => fetchAndStore(cache, font)));
  }));
}

self.addEventListener('install', (e) => {
  e.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// الصفحة: الأحدث من الشبكة أولًا، والنسخة المحفوظة عند الانقطاع أو البطء
async function servePage(event) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(PAGE);
  const network = fetch(event.request).then(async (res) => {
    if (res.ok) await cache.put(PAGE, res.clone());
    return res;
  });
  if (!cached) return network;
  event.waitUntil(network.catch(() => {}));
  const timeout = new Promise((resolve) => setTimeout(() => resolve(cached), NETWORK_WAIT_MS));
  return Promise.race([network.then((res) => (res.ok ? res : cached)).catch(() => cached), timeout]);
}

async function serveStatic(url) {
  const cache = await caches.open(CACHE);
  return (await cache.match(url)) || fetchAndStore(cache, url);
}

async function serveLocal(request) {
  const cache = await caches.open(CACHE);
  return fetch(request).catch(async () => (await cache.match(request)) || Response.error());
}

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') e.respondWith(servePage(e));
  else if (isStatic(request.url)) e.respondWith(serveStatic(request.url));
  else if (new URL(request.url).origin === self.location.origin) e.respondWith(serveLocal(request));
  // ما عدا ذلك (Firestore وأسعار الصرف) يمر للشبكة مباشرة
});
