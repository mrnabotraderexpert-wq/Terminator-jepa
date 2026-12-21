const CACHE = 'terminator-ui-v0.36.0';
const FILES = ['./', 'index.html', 'app.css', 'holo.css', 'brand.css', 'app.js', 'router.js', 'screens.js', 'config.js', 'api.js', 'gen.js', 'credits.js', 'admin.js', 'manifest.webmanifest',
  'motion/index.js', 'motion/profile.js', 'motion/governor.js', 'motion/tokens.json', 'motion/motion.css',
  'viz/brain.js', 'viz/robot.js', 'queue.js', 'voice.js', 'history.js', 'montage.js', 'library.js', 'avatar.js', 'bonus.js', 'viz/agents.js', 'automation.js',
  'icons/chat.svg', 'icons/image.svg', 'icons/video.svg', 'icons/voix.svg', 'icons/musique.svg', 'icons/montage.svg', 'icons/agents.svg', 'icons/recherche.svg', 'icons/plus.svg', 'icons/home.svg', 'icons/history.svg', 'icons/files.svg', 'icons/settings.svg', 'icons/user.svg',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
