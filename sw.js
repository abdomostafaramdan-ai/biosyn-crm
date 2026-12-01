// Service worker: يجعل التطبيق قابلاً للتثبيت ويفتح هيكل الصفحة حتى بدون إنترنت. لا تُخزَّن أي بيانات عملاء هنا
const CACHE = "biosyn-shell-v15";
const SHELL = ["./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icon-maskable-512.png", "./apple-touch-icon.png", "./mark.png", "./fin.js", "./fin.css"];
const LIBS = ["https://cdn.jsdelivr.net/", "https://cdnjs.cloudflare.com/", "https://fonts.googleapis.com/", "https://fonts.gstatic.com/"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => Promise.all(SHELL.map((u) => c.add(u).catch(() => {})))).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const r = e.request;
  if (r.method !== "GET") return;
  if (r.mode === "navigate") {
    const path = new URL(r.url).pathname;
    if (!/(\/|index\.html)$/.test(path)) return;   // other pages (unsub.html…) go straight to the network
    // speed: open the saved app shell at once, fetch the latest copy in the background (stale-while-revalidate).
    // If the new copy differs, tell the open page so it can offer a refresh; the next open uses it anyway.
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match("./index.html");
      const prevP = hit ? hit.clone().text() : Promise.resolve(null);   // read before the page consumes the body
      const net = fetch(r.url, { cache: "no-cache", credentials: "same-origin" }).then(async (res) => {
        if (res.ok && res.type === "basic") {
          const fresh = await res.clone().text();
          const prev = await prevP;
          await c.put("./index.html", res.clone());
          if (prev !== null && prev !== fresh) (await self.clients.matchAll({ type: "window" })).forEach((cl) => cl.postMessage({ t: "shell-updated" }));
        }
        return res;
      });
      if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
      return net.catch(() => caches.match("./index.html"));
    }));
    return;
  }
  const u = r.url;
  if (LIBS.some((p) => u.startsWith(p))) { e.respondWith(caches.match(r).then((hit) => hit || fetch(r).then((res) => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then((c) => c.put(r, cp)); } return res; }))); return; }
  if (new URL(u).origin === self.location.origin && /\.(png|webmanifest)$/.test(u)) { e.respondWith(caches.match(r).then((hit) => hit || fetch(r))); return; }
  // fin.js / fin.css?v=…: the version in the URL changes with every edit, so a saved copy of that exact URL is always right
  if (new URL(u).origin === self.location.origin && /\.(js|css)\?v=/.test(u) && !/\/sw\.js/.test(u)) {
    e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(r)) || fetch(r).then((res) => { if (res.ok) c.put(r, res.clone()); return res; })));
  }
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => { for (const c of cs) { if ("focus" in c) return c.focus(); } return self.clients.openWindow("./"); }));
});
