// Service worker for Troms 1000+
// - Appen åpnes rett fra lageret (rask oppstart, også uten dekning). I bakgrunnen sjekkes version.json;
//   er det kommet en ny versjon, hentes alle appfilene på nytt og siden får beskjed («Ny versjon – trykk for å oppdatere»).
// - Biblioteker med versjonsnummer i adressen (Firebase, Leaflet) og skrifter: fra lageret, hentes bare én gang.
// - Datasett (data/): vises fra lageret med en gang og oppdateres i bakgrunnen.
// - Kartfliser lastet ned med «Kart uten dekning»: fra lageret først.
// - Alt annet (vær, stedsnavn, Firebase-databasen osv.) går rett til nettet.
const APP = "troms1000-app-v2", LIBS = "troms1000-libs-v1", DATA = "troms1000-data-v1", TILES = "troms1000-tiles";
const SHELL = ["./", "index.html", "core.js", "firebase-config.js", "dagbok.js", "garmin.js", "tur.js", "topper.js", "folge.js", "promo.js", "merge.js", "legs.js", "deling.js", "mal.js", "gjennomgang.js", "ekstra.js", "konto.js", "poll.js", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png", "app.css", "version.json"];
const LIB = /^https:\/\/(cdnjs\.cloudflare\.com\/ajax\/libs\/|www\.gstatic\.com\/firebasejs\/\d|fonts\.(googleapis|gstatic)\.com\/)/;

self.addEventListener("install", e => { e.waitUntil(caches.open(APP).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: "reload" })))).catch(() => {})); self.skipWaiting(); });
self.addEventListener("activate", e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith("troms1000-app-") && k !== APP) await caches.delete(k);
  await self.clients.claim();
})()));

const scope = () => self.registration.scope;
async function fromNet(req, cacheName) {
  const r = await fetch(req);
  if (r && (r.ok || r.type === "opaque")) { const c = await caches.open(cacheName); c.put(req, r.clone()).catch(() => {}); }
  return r;
}
// Hvilken versjon hver åpne side fikk fra lageret, så siden kan få beskjed om den er utdatert
const served = new Map();
const cachedV = async () => { try { const r = await (await caches.open(APP)).match("version.json"); return r ? (await r.json()).v : null; } catch (e) { return null; } };
self.addEventListener("message", e => {
  if (e.data?.type !== "hello" || !e.source) return;
  e.waitUntil(cachedV().then(cur => e.source.postMessage({ type: "hello", served: served.get(e.source.id) ?? null, cur })));
});
// Ny versjon? Sammenlign version.json på nettet med den i lageret, og hent alle appfilene på nytt hvis den er endret
let checking = null;
function refreshShell() {
  if (checking) return checking;
  checking = (async () => {
    try {
      const c = await caches.open(APP), old = await c.match("version.json"), oldV = old ? (await old.json()).v : null;
      const r = await fetch("version.json", { cache: "no-store" }); if (!r.ok) return;
      const v = (await r.clone().json()).v; if (!v || v === oldV) return;
      const fresh = await Promise.all(SHELL.filter(u => u !== "version.json").map(async u => [u, await fetch(u, { cache: "reload" })]));
      if (fresh.some(([, x]) => !x.ok)) return;            // en halv oppdatering er verre enn ingen
      for (const [u, x] of fresh) await c.put(u, x);
      await c.put("version.json", r);
      for (const cl of await self.clients.matchAll({ type: "window" })) if (served.get(cl.id) !== v) cl.postMessage({ type: "update", v });
    } catch (e) {} finally { checking = null; }
  })();
  return checking;
}

self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const u = req.url;
  if (u.startsWith("https://cache.kartverket.no/")) { e.respondWith(caches.open(TILES).then(c => c.match(u)).then(hit => hit || fetch(req))); return; }
  if (LIB.test(u)) { e.respondWith(caches.match(req, { cacheName: LIBS }).then(hit => hit || fromNet(req, LIBS))); return; }
  if (!u.startsWith(scope())) return;
  const path = u.slice(scope().length).split(/[?#]/)[0];
  if (path === "version.json") return;                       // alltid fra nettet (sjekken for ny versjon)
  if (req.mode === "navigate" || path === "" || SHELL.includes(path)) {
    e.respondWith((async () => {
      const key = req.mode === "navigate" || path === "" ? "index.html" : path;
      const hit = await caches.match(key, { cacheName: APP });
      if (hit) { if (req.mode === "navigate") served.set(e.resultingClientId, await cachedV()); e.waitUntil(refreshShell()); return hit; }
      return fromNet(req, APP).catch(async () => (await caches.match("index.html", { cacheName: APP })) || Response.error());
    })());
    return;
  }
  if (path.startsWith("data/")) {
    e.respondWith((async () => {
      const hit = await caches.match(req, { cacheName: DATA, ignoreSearch: true });
      const net = fromNet(req, DATA).catch(() => null);
      if (hit) { e.waitUntil(net); return hit; }
      return (await net) || Response.error();
    })());
    return;
  }
  e.respondWith(fromNet(req, APP).catch(async () => (await caches.match(req)) || Response.error()));
});
