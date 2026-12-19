const CACHE = 'terminator-ui-v0.12.0'; // doit suivre le fichier VERSION (vérifié par les tests)
const FILES = ['./', 'index.html', 'app.css', 'app.js', 'router.js', 'screens.js', 'config.js', 'api.js', 'manifest.webmanifest',
  'motion/index.js', 'motion/profile.js', 'motion/governor.js', 'motion/tokens.json', 'motion/motion.css',
  'data/contract.js', 'data/demo.js', 'data/source.js', 'viz/jepa.js', 'viz/agents.js',
  'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return; // jamais de cache pour l'API
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
