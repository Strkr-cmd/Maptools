// Service worker for Troms 1000+
// - Kartfliser som er lastet ned med «Kart uten dekning» vises fra lageret først.
// - Selve appen hentes fra nettet når det går, ellers fra lageret (så den åpner uten dekning).
// - Alt annet (vær, stedsnavn, Firebase osv.) går rett til nettet.
const APP = "troms1000-app-v1", TILES = "troms1000-tiles";
const SHELL = ["./", "index.html", "core.js", "firebase-config.js", "dagbok.js", "garmin.js", "tur.js", "topper.js", "folge.js", "promo.js", "merge.js", "app.css"];
const CDN = /^https:\/\/(cdnjs\.cloudflare\.com|www\.gstatic\.com\/firebasejs|fonts\.(googleapis|gstatic)\.com)\//;

self.addEventListener("install", e => { e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL).catch(() => {}))); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));

const timeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);
async function netFirst(req) {
  try {
    const r = await timeout(fetch(req), req.mode === "navigate" ? 6000 : 10000);
    if (r && (r.ok || r.type === "opaque") && req.method === "GET") { const c = await caches.open(APP); c.put(req, r.clone()).catch(() => {}); }
    return r;
  } catch (e) {
    const hit = await caches.match(req, { ignoreSearch: req.mode === "navigate" }) || (req.mode === "navigate" ? await caches.match("index.html") : null);
    if (hit) return hit;
    throw e;
  }
}
self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const u = req.url;
  if (u.startsWith("https://cache.kartverket.no/")) {
    e.respondWith(caches.open(TILES).then(c => c.match(u)).then(hit => hit || fetch(req)));
    return;
  }
  const same = u.startsWith(self.registration.scope);
  if (same || CDN.test(u)) e.respondWith(netFirst(req));
});
