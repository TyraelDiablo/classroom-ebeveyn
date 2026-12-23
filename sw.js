// ClasssRoom ebeveyn – service worker: kabuk önbelleği + bildirim tıklaması
const CACHE = "cr-parent-v23";
const SHELL = ["./", "index.html", "app.css", "app.js", "icons.js", "config.js", "data.json", "manifest.webmanifest", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("cr-parent-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Kabuk: önce ağ, olmazsa önbellek (güncellemeler hemen gelsin). Supabase istekleri önbelleğe alınmaz.
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); } return r; })
      .catch(() => caches.match(e.request).then((r) => r || caches.match("index.html")))
  );
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || "./";
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((ws) => {
    if (ws[0]) { if (url !== "./") ws[0].postMessage({ open: url }); return ws[0].focus(); }
    return self.clients.openWindow(url);
  }));
});
// İleride sunucu taraflı Web Push için
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch (_) { d = { title: "ClasssRoom", body: e.data?.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || "ClasssRoom", { body: d.body || "", icon: "icon-192.png", tag: d.tag, data: { url: d.url || "./" } }));
});
