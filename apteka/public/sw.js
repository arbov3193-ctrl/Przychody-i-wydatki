// The app shell is kept on the phone, so the list opens without internet (the last state is kept in the app too).
const CACHE = "apteka-v1";
const SHELL = ["/", "/index.html", "/app.js", "/style.css", "/manifest.webmanifest", "/icon-192.png", "/icon-180.png"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))); self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))); self.clients.claim(); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin || url.pathname.startsWith("/api/") || e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request).then((r) => r || caches.match("/index.html"))));
});

// «💊 Пора: …», «⏳ Скоро истекает срок» — tapping opens the medicine's card
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) {}
  e.waitUntil(self.registration.showNotification(d.title || "Аптечка", { body: d.body || "", tag: d.tag || "apteka", icon: "/icon-192.png", badge: "/icon-192.png", data: { med: d.med || "" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const med = (e.notification.data || {}).med || "";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if (med) c.postMessage({ med }); return c.focus(); }
    return self.clients.openWindow(med ? "/?med=" + med : "/");
  }));
});
