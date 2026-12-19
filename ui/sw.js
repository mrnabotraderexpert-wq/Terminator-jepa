const CACHE = 'terminator-ui-v0.16.0'; // doit suivre le fichier VERSION (vérifié par les tests)
const FILES = ['./', 'index.html', 'app.css', 'holo.css', 'app.js', 'router.js', 'screens.js', 'config.js', 'api.js', 'manifest.webmanifest',
  'motion/index.js', 'motion/profile.js', 'motion/governor.js', 'motion/tokens.json', 'motion/motion.css',
  'data/contract.js', 'data/demo.js', 'data/source.js', 'viz/jepa.js', 'viz/brain.js', 'queue.js', 'montage.js', 'viz/agents.js',
  'icons/chat.svg', 'icons/image.svg', 'icons/video.svg', 'icons/voix.svg', 'icons/musique.svg', 'icons/montage.svg', 'icons/agents.svg', 'icons/recherche.svg', 'icons/plus.svg', 'icons/home.svg', 'icons/history.svg', 'icons/files.svg', 'icons/settings.svg',
  'icons/icon-192.png', 'icons/icon-512.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return; // jamais de cache pour l'API
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
