// The whole app is kept on the phone and works without internet. A new deploy changes CACHE, and the next start takes the new files.
const CACHE = "igry-v1";
const F = "fonts/fira-sans-", SHELL = ["./", "index.html", "style.css", "config.js", "art.js", "wheel.js", "sudoku.js", "durak.js", "kozel.js", "bridge.js", "app.js", "manifest.webmanifest", "icon-180.png", "icon-192.png",
  ...["cyrillic", "latin"].flatMap((s) => [`${F}condensed-${s}-700-normal.woff2`, `${F}condensed-${s}-800-normal.woff2`, `${F}${s}-400-normal.woff2`, `${F}${s}-600-normal.woff2`])];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("igry-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request).catch(() => (e.request.mode === "navigate" ? caches.match("index.html") : Response.error()))));
});
