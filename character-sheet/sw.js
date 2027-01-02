/* Offline copy of the sheet. Every file is stored on the device when the page is first opened, so it
   starts with no signal. With a signal the newest version is fetched first (falling back to the stored
   one after a few seconds), so updates arrive without anyone clearing caches. Characters and the
   library are not here: they live in the browser's database (IndexedDB) and are never sent anywhere
   by this file. GitHub's API is never cached. */
const CACHE = 'elarun-sheet-v257';
const FILES = [
  './', 'index.html', 'app.css', 'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'app/main.js',
  'lib/actions.js', 'lib/modetext.js', 'lib/onuse.js', 'lib/audit.js',
  'lib/hold.js', 'lib/rulings.js', 'lib/bonuses.js', 'lib/reminders.js', 'lib/trackers.js', 'lib/sharedlib.js', 'lib/richtext.js', 'lib/build.js', 'lib/creationcheck.js', 'lib/sources.js', 'lib/character.js', 'lib/companions.js', 'lib/dice.js', 'lib/engine.js', 'lib/equipment.js',
  'lib/export.js', 'lib/formula.js', 'lib/inbox.js', 'lib/party.js', 'lib/inventory.js', 'lib/itemflags.js', 'lib/partystatus.js', 'lib/grants.js', 'lib/matching.js', 'lib/spirits.js', 'lib/layout.js', 'lib/icons.js', 'lib/dmgicons.js', 'lib/levelup.js', 'lib/library.js', 'lib/migrate-old.js', 'lib/ddb.js', 'lib/ddbtext.js', 'lib/importmatch.js', 'lib/picks.js', 'lib/defences.js', 'lib/ownfx.js', 'lib/play.js',
  'lib/rules-data.js', 'lib/search.js', 'lib/secret.js', 'lib/spells.js', 'lib/statblock.js', 'lib/store.js', 'lib/sync.js', 'lib/text.js', 'lib/uses.js',
];
const WAIT_MS = 4000;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('elarun-sheet-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'api.github.com') return;                         // sync always goes to GitHub itself
  const font = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !font) return;
  if (font) { e.respondWith(cacheFirst(req)); return; }
  e.respondWith(networkFirst(req));
});

async function networkFirst(req) {
  const cache = await caches.open(CACHE);
  const fresh = fetch(req, { cache: 'no-cache' }).then((res) => { if (res.ok) cache.put(stripQuery(req), res.clone()); return res; });
  const timeout = new Promise((resolve) => setTimeout(resolve, WAIT_MS, null));
  try {
    const res = await Promise.race([fresh, timeout]);
    if (res) return res;
  } catch { /* offline */ }
  const hit = await cache.match(stripQuery(req)) || (req.mode === 'navigate' ? await cache.match('./') : null);
  if (hit) return hit;
  return fresh.catch(() => new Response('Offline, and this file was never stored.', { status: 503, headers: { 'Content-Type': 'text/plain' } }));
}
async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  if (hit) return hit;
  try { const res = await fetch(req); if (res.ok || res.type === 'opaque') cache.put(req, res.clone()); return res; } catch { return new Response('', { status: 503 }); }
}
const stripQuery = (req) => { const u = new URL(req.url); u.search = ''; return u.href; };
