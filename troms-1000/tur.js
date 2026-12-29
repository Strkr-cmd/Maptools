/* Troms 1000+ – på tur: dagslys og mørke, vind på toppen, «hvor er jeg på ruta», kart uten dekning,
   og varsel om ny versjon. Lastes etter hovedskriptet og bruker funksjonene derfra. */
"use strict";

/* ---------- sol: solnedgang og borgerlig tussmørke (sola 6° under horisonten) ---------- */
// Soloppgangsligningen (NOAA-forenklet). Gir null når sola ikke krysser vinkelen den dagen.
function sunTimes(date, lat, lon) {
  const rad = Math.PI / 180, JD = Date.parse(date + "T12:00:00Z") / 864e5 + 2440587.5;
  const n = Math.round(JD - 2451545 + 0.0008), Js = n - lon / 360;
  const M = (357.5291 + 0.98560028 * Js) % 360, Cc = 1.9148 * Math.sin(M * rad) + 0.02 * Math.sin(2 * M * rad) + 0.0003 * Math.sin(3 * M * rad);
  const lam = (M + Cc + 180 + 102.9372) % 360, Jt = 2451545 + Js + 0.0053 * Math.sin(M * rad) - 0.0069 * Math.sin(2 * lam * rad);
  const dec = Math.asin(Math.sin(lam * rad) * Math.sin(23.4397 * rad));
  const at = h0 => { const c = (Math.sin(h0 * rad) - Math.sin(lat * rad) * Math.sin(dec)) / (Math.cos(lat * rad) * Math.cos(dec));
    if (c < -1) return { always: "over" }; if (c > 1) return { always: "under" };
    const w = Math.acos(c) / rad / 360, d = j => new Date((j - 2440587.5) * 864e5); return { up: d(Jt - w), down: d(Jt + w) }; };
  return { sun: at(-0.833), civ: at(-6), noon: new Date((Jt - 2440587.5) * 864e5) };
}
const hm2 = d => d.toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Oslo" });
// Linje for turkortet: sol ned / mørkt, og varsel hvis dere er nede etter mørket
function tripLight(t) {
  const p = t.top || t.start; if (!p || !t.date) return "";
  const s = sunTimes(t.date, p.lat, p.lon), start = new Date(`${t.date}T${t.time || "08:00"}`), end = new Date(start.getTime() + (t.durH || 4) * 36e5);
  let txt = "", warn = "";
  if (s.sun.always === "over") txt = "Midnattssol – lyst hele døgnet";
  else if (s.civ.always === "under") { txt = "Mørketid – mørkt hele dagen"; warn = "Det blir ikke lyst i dag. Ta med hodelykt og planlegg som en kveldstur."; }
  else {
    const dark = s.civ.always === "over" ? null : s.civ.down, light = s.civ.always === "over" ? null : s.civ.up;
    if (s.sun.always === "under") txt = `Mørketid – sola er ikke oppe${light ? `, lyst ca. ${hm2(light)}–${hm2(dark)}` : ""}`;
    else txt = `Sol opp ${hm2(s.sun.up)} · ned ${hm2(s.sun.down)}${dark ? ` · mørkt ${hm2(dark)}` : " · lyse netter"}`;
    if (dark && end > dark) warn = `Dere er nede ca. kl. ${hm2(end)}, men det er mørkt fra kl. ${hm2(dark)}. Start tidligere eller ta med hodelykt.`;
    else if (light && start < light) warn = `Det er mørkt til ca. kl. ${hm2(light)}. Ta med hodelykt.`;
    else if (s.sun.down && s.sun.always == null && end > s.sun.down) warn = `Sola går ned kl. ${hm2(s.sun.down)}, før dere er nede (ca. kl. ${hm2(end)}). Det er fortsatt lyst til kl. ${hm2(dark)}.`;
  }
  return `<div class="light${warn ? " warnBox" : ""}"><b>${txt}</b>${warn ? `<br>${warn}` : ""}</div>`;
}
// Vind på toppen: varsel fra 10 m/s (vanskelig) og 15 m/s (farlig), eller kast over 15/20
function windWarn(w, name) {
  if (!w) return ""; const g = w.gust ?? 0;
  if (w.wind >= 15 || g >= 20) return `<div class="warnBox bad"><b>Sterk vind på ${esc(name || "toppen")}: ${w.wind}${w.gust ? ` (kast ${w.gust})` : ""} m/s.</b><br>Det er vanskelig å stå oppreist og farlig på egger. Vurder et lavere mål.</div>`;
  if (w.wind >= 10 || g >= 15) return `<div class="warnBox"><b>Mye vind på ${esc(name || "toppen")}: ${w.wind}${w.gust ? ` (kast ${w.gust})` : ""} m/s.</b><br>Kald vind og dårlig balanse på utsatte partier. Ta med vindtett og varme klær.</div>`;
  return "";
}

/* ---------- hvor er jeg på ruta ---------- */
const POS = { watch: null, last: null };
function posRoute() {
  const P = ELEV?.pts?.length > 1 ? ELEV.pts : fullPts(); if (!P || P.length < 2) return null;
  let d = 0; return P.map((p, i) => { if (i) d += C.distM(P[i - 1], p); return { lat: p.lat, lon: p.lon, ele: p.ele ?? null, d }; });
}
// Finner nærmeste punkt på ruta, og hva som gjenstår til høyeste punkt og til slutten
function posCalc(R, here, akt, now = new Date()) {
  let bi = 0, bd = 1e12;
  // Projiser på hvert segment for å få nærmeste punkt
  for (let i = 1; i < R.length; i++) {
    const a = R[i - 1], b = R[i], k = Math.cos(a.lat * Math.PI / 180), ax = a.lon * k, ay = a.lat, bx = b.lon * k, by = b.lat, px = here.lon * k, py = here.lat;
    const L2 = (bx - ax) ** 2 + (by - ay) ** 2, u = L2 ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / L2)) : 0;
    const q = { lat: ay + u * (by - ay), lon: (ax + u * (bx - ax)) / k }, dist = C.distM(here, q);
    if (dist < bd) { bd = dist; bi = u < .5 ? i - 1 : i; }
  }
  let hi = 0; R.forEach((p, i) => { if ((p.ele ?? -1e9) > (R[hi].ele ?? -1e9)) hi = i; });
  const seg = (i0, i1) => { let up = 0, dn = 0, last = R[i0].ele; for (let i = i0 + 1; i <= i1; i++) { const z = R[i].ele; if (z == null || last == null) { last = z ?? last; continue; } const dz = z - last; if (Math.abs(dz) >= 3) { dz > 0 ? up += dz : dn -= dz; last = z; } }
    const km = (R[i1].d - R[i0].d) / 1000, h = moveTime(km, up, dn, akt); return { km, up: Math.round(up), down: Math.round(dn), h, eta: new Date(now.getTime() + h * 36e5) }; };
  return { i: bi, off: Math.round(bd), done: R[bi].d / 1000, total: R[R.length - 1].d / 1000, ele: R[bi].ele, top: bi < hi ? { ...seg(bi, hi), ele: R[hi].ele } : null, end: seg(bi, R.length - 1) };
}
function posPanel() {
  let el = $("posPanel");
  if (!el) { el = document.createElement("div"); el.id = "posPanel"; el.className = "float posPanel"; el.setAttribute("role", "status"); $("tab-plan").appendChild(el); }
  return el;
}
function posStop() { if (POS.watch != null) navigator.geolocation.clearWatch(POS.watch); POS.watch = null; const el = $("posPanel"); if (el) el.remove(); }
function posShow(here) {
  const R = posRoute(), el = posPanel();
  if (!R) { el.innerHTML = `<div class="jRow"><b>Ingen rute åpen</b><button class="sec" id="posX">Stopp</button></div>`; $("posX").onclick = posStop; return; }
  const akt = DRAW.akt || aktOf({ season: $("drawSeason")?.value }), r = posCalc(R, here, akt), when = d => hm2(d);
  const mine = PACEMODE === "mine" && PACEM[akt]?.beta ? "ditt tempo" : "standardtempo";
  el.innerHTML = `<div class="jRow"><b>På ruta</b><button class="sec" id="posX" aria-label="Stopp posisjon">Stopp</button></div>
    ${r.off > 150 ? `<div class="warnBox">Du er ${fmtInt(r.off)} m fra ruta.</div>` : ""}
    <div class="posNums"><div><b>${fmtKm(r.done)}</b><span>av ${fmtKm(r.total)} km</span></div>
      ${r.top ? `<div><b>${fmtKm(r.top.km)} km · ↑ ${fmtInt(r.top.up)} m</b><span>til toppen, ca. kl. ${when(r.top.eta)}</span></div>` : `<div><b>Toppen er nådd</b><span>${r.top === null && r.ele != null ? `du er på ${fmtInt(r.ele)} moh` : ""}</span></div>`}
      <div><b>${fmtKm(r.end.km)} km</b><span>til mål, ca. kl. ${when(r.end.eta)}</span></div></div>
    <div class="mut" style="font-size:12px">Tid i bevegelse med ${mine} for ${AKT[akt].n.toLowerCase()}, uten pauser. Nøyaktighet ±${fmtInt(here.acc || 0)} m.</div>`;
  $("posX").onclick = posStop;
}
function posStart() {
  if (!navigator.geolocation) { alert("Nettleseren kan ikke vise posisjon."); return; }
  if (DRAW.pts.length < 2) { alert("Åpne eller tegn en rute først."); return; }
  posStop(); posPanel().innerHTML = `<b>Finner posisjonen …</b>`;
  POS.watch = navigator.geolocation.watchPosition(p => {
    const here = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }, ll = [here.lat, here.lon];
    if (typeof MAP !== "undefined" && MAP) { if (MEM) MEM.setLatLng(ll); else MEM = L.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#2F6FEB", fillOpacity: 1 }).addTo(MAP);
      if (!POS.last) MAP.setView(ll, Math.max(MAP.getZoom(), 14)); }
    POS.last = here; posShow(here);
  }, e => { posPanel().innerHTML = `<div class="jRow"><b>Fikk ikke posisjon</b><button class="sec" id="posX">Lukk</button></div><div class="mut">${esc(e.message)}</div>`; $("posX").onclick = posStop; }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
}

/* ---------- kart uten dekning: Kartverket-fliser langs ruta ---------- */
const OFF = { url: "https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", cache: "troms1000-tiles", meta: "troms1000-offline", zmin: 8, zmax: 16, buf: 1000 };
const offMeta = () => { try { return JSON.parse(localStorage.getItem(OFF.meta) || "[]"); } catch (e) { return []; } };
const offSaveMeta = m => { try { localStorage.setItem(OFF.meta, JSON.stringify(m)); } catch (e) { alert("Fikk ikke lagret lista over nedlastede kart."); } };
const tileUrl = k => { const [z, x, y] = k.split("/"); return OFF.url.replace("{z}", z).replace("{x}", x).replace("{y}", y); };
// Alle fliser innenfor buf meter fra ruta, fra zmin til zmax
function offTiles(pts, buf = OFF.buf, zmin = OFF.zmin, zmax = OFF.zmax) {
  const set = new Set();
  for (let z = zmin; z <= zmax; z++) {
    const n = 2 ** z, tx = lon => (lon + 180) / 360 * n, ty = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
    const tileM = 40075016 * Math.cos(pts[0].lat * Math.PI / 180) / n, b = buf / tileM, step = Math.max(.25, Math.min(1, b)) * tileM;
    const add = p => { const x = tx(p.lon), y = ty(p.lat); for (let i = Math.floor(x - b); i <= Math.floor(x + b); i++) for (let j = Math.floor(y - b); j <= Math.floor(y + b); j++) if (i >= 0 && j >= 0 && i < n && j < n) set.add(`${z}/${i}/${j}`); };
    for (let i = 0; i < pts.length; i++) { add(pts[i]); if (!i) continue; const a = pts[i - 1], c = pts[i], d = C.distM(a, c), k = Math.floor(d / step); for (let s = 1; s < k; s++) add({ lat: a.lat + (c.lat - a.lat) * s / k, lon: a.lon + (c.lon - a.lon) * s / k }); }
  }
  return [...set];
}
async function offDownload(name, pts, id, onProg = () => {}) {
  if (!("caches" in window)) throw new Error("Nettleseren støtter ikke lagring av kart.");
  const keys = offTiles(pts), cache = await caches.open(OFF.cache);
  let done = 0, bytes = 0, fail = 0, i = 0;
  const one = async () => { while (i < keys.length) { const k = keys[i++], u = tileUrl(k);
    try { if (!(await cache.match(u))) { let r; try { r = await fetch(u, { mode: "cors" }); } catch (e) { r = await fetch(u, { mode: "no-cors" }); }
        if (r.ok || r.type === "opaque") { const b = r.type === "opaque" ? 0 : (await r.clone().arrayBuffer()).byteLength; bytes += b; await cache.put(u, r); } else fail++; } }
    catch (e) { fail++; }
    done++; if (done % 10 === 0 || done === keys.length) onProg(done, keys.length, bytes); } };
  await Promise.all(Array.from({ length: 6 }, one));
  const m = offMeta().filter(x => x.id !== id); m.unshift({ id, name, at: new Date().toISOString(), n: keys.length, mb: +(bytes / 1048576).toFixed(1), fail, tiles: keys }); offSaveMeta(m);
  offRender();
  return { n: keys.length, mb: bytes / 1048576, fail };
}
async function offDelete(id) {
  const m = offMeta(), it = m.find(x => x.id === id); if (!it) return;
  const rest = m.filter(x => x.id !== id), keep = new Set(rest.flatMap(x => x.tiles || []));
  try { const cache = await caches.open(OFF.cache); for (const k of it.tiles || []) if (!keep.has(k)) await cache.delete(tileUrl(k)); } catch (e) {}
  offSaveMeta(rest); offRender();
}
function offRender() {
  const el = $("offBody"); if (!el) return; const m = offMeta();
  el.innerHTML = m.length ? m.map(x => `<div class="jRow offRow"><div><b>${esc(x.name)}</b><div class="mut" style="font-size:13px">${fmtInt(x.n)} kartfliser${x.mb ? ` · ${String(x.mb).replace(".", ",")} MB` : ""} · ${new Date(x.at).toLocaleDateString("nb-NO")}${x.fail ? ` · ${x.fail} feilet` : ""}</div></div><button class="sec" data-offdel="${esc(x.id)}">Slett</button></div>`).join("")
    : `<p class="mut" style="margin:0">Ingen kart lagret ennå. Åpne en rute i Planlegg, trykk «Flere valg» og «Kart uten dekning».</p>`;
  el.querySelectorAll("[data-offdel]").forEach(b => b.onclick = () => { if (confirm("Slette kartet for denne ruta fra enheten?")) offDelete(b.dataset.offdel); });
  if (navigator.storage?.estimate) navigator.storage.estimate().then(e => { const s = $("offUse"); if (s && e.usage != null) s.textContent = `Appen bruker ${String((e.usage / 1048576).toFixed(0))} MB av ca. ${String((e.quota / 1048576 / 1024).toFixed(1)).replace(".", ",")} GB på enheten.`; }).catch(() => {});
}
async function offStart() {
  const pts = fullPts(); if (pts.length < 2) { alert("Åpne eller tegn en rute først."); return; }
  const keys = offTiles(pts), est = Math.round(keys.length * 0.022), name = DRAW.name || $("drawName")?.value || "Rute";
  if (!confirm(`Laste ned kart for «${name}»?\n\n${fmtInt(keys.length)} kartfliser, ca. ${est} MB. 1 km på hver side av ruta, helt ned til detaljert turkart.\n\nKartet lagres i nettleseren og vises når du er uten dekning. Gjør det på wifi.`)) return;
  const b = $("offBtn"), old = b?.textContent;
  try {
    if (b) b.disabled = true;
    const r = await offDownload(name, pts, DRAW.id || DRAW.fid || "r" + Date.now(), (d, n) => { if (b) b.textContent = `Laster ned ${Math.round(100 * d / n)} % …`; });
    alert(`Kartet er lagret: ${fmtInt(r.n)} fliser${r.mb ? `, ${r.mb.toFixed(1).replace(".", ",")} MB` : ""}.${r.fail ? `\n${r.fail} fliser feilet – prøv igjen for å fylle hullene.` : ""}\n\nÅpne appen én gang med dekning før turen, så den også virker uten nett.`);
  } catch (e) { alert("Nedlastingen feilet: " + e.message); }
  if (b) { b.disabled = false; b.textContent = old; } offRender();
}

/* ---------- ny versjon: version.json har et fingeravtrykk av appfilene, skrevet av GitHub Actions når testene er grønne ---------- */
const VER = { v: null, shown: false };
async function verGet() { try { const r = await fetch("version.json", { cache: "no-store" }); return r.ok ? (await r.json()).v || null : null; } catch (e) { return null; } }
async function verCheck() {
  if (VER.shown || !navigator.onLine) return;
  const v = await verGet(); if (!v) return;
  if (!VER.v) { VER.v = window.__appV || v; if (VER.v === v) return; }
  if (v !== VER.v) verShow();
}
function verShow() {
  if (VER.shown) return; VER.shown = true;
  const b = document.createElement("button"); b.id = "verBar"; b.className = "verBar"; b.textContent = "Ny versjon – trykk for å oppdatere";
  b.onclick = async () => { b.textContent = "Oppdaterer …"; try { const r = await navigator.serviceWorker?.getRegistration(); await r?.update(); } catch (e) {} location.reload(); };
  document.body.appendChild(b);
}

/* ---------- sveip: til neste/forrige fane, og ut av en tur i dagboka ---------- */
const TABS = ["plan", "list", "routes", "log", "more"];
function swipeOk(t) {
  // Ikke når fingeren starter på kart, profil, felt, glidere eller noe som ruller sidelengs, eller når et vindu er åpent
  if (document.querySelector("dialog[open]") || document.body.classList.contains("visOn")) return false;
  for (let el = t; el && el !== document.body; el = el.parentElement) {
    if (el.matches?.(".leaflet-container, canvas, input, textarea, select, [contenteditable], [data-noswipe], .profStrip, #posPanel")) return false;
    const cs = getComputedStyle(el); if (/(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 2) return false;
  }
  return true;
}
function swipeTab(dir) {
  const cur = document.querySelector("nav.tabs button.on")?.dataset.tab, i = TABS.indexOf(cur), n = TABS[i + dir];
  if (!n) return;
  showTab(n);
  const el = $("tab-" + n); if (el && !matchMedia("(prefers-reduced-motion: reduce)").matches) { el.classList.remove("swL", "swR"); void el.offsetWidth; el.classList.add(dir > 0 ? "swL" : "swR"); }
}
(function swipeInit() {
  let x0 = null, y0 = 0, t0 = 0, ok = false;
  document.addEventListener("touchstart", e => {
    if (e.touches.length !== 1) { x0 = null; return; }
    const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
    ok = x0 > 24 && x0 < innerWidth - 24 && swipeOk(e.target);     // kantene er nettleserens egne sveip
  }, { passive: true });
  document.addEventListener("touchend", e => {
    if (x0 == null || !ok) return; const t = e.changedTouches[0], dx = t.clientX - x0, dy = t.clientY - y0; x0 = null;
    if (Math.abs(dx) < 70 || Math.abs(dy) > Math.abs(dx) * 0.5 || Date.now() - t0 > 700) return;
    const cur = document.querySelector("nav.tabs button.on")?.dataset.tab;
    if (cur === "log" && JRN.open && $("jBack")) { if (dx > 0) $("jBack").click(); return; }   // inne på en tur: sveip mot høyre = tilbake
    swipeTab(dx < 0 ? 1 : -1);
  }, { passive: true });
})();

/* ---------- oppstart ---------- */
(function turBoot() {
  // Service worker: kartfliser uten dekning og appen uten nett. Bare på https (ikke ved testing lokalt).
  if ("serviceWorker" in navigator && (location.protocol === "https:" || window.__swTest)) navigator.serviceWorker.register("sw.js").catch(() => {});
  if (window.__swUpd) verShow();
  setTimeout(verCheck, 3000); setInterval(verCheck, 30 * 6e4);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") verCheck(); });
  const more = document.querySelector("#sheet .more .chips");
  if (more && !$("posBtn")) more.insertAdjacentHTML("beforeend", `<button class="sec" id="posBtn">📍 Hvor er jeg på ruta?</button><button class="sec" id="offBtn">⬇ Kart uten dekning</button>`);
  if ($("posBtn")) $("posBtn").onclick = posStart;
  if ($("offBtn")) $("offBtn").onclick = offStart;
  offRender();
})();

/* ---------- uten nett: liten melding øverst ---------- */
function netShow() {
  let b = document.getElementById("netBar");
  if (navigator.onLine) { b && b.remove(); return; }
  if (!b) { b = document.createElement("div"); b.id = "netBar"; b.className = "netBar"; b.setAttribute("role", "status"); document.body.appendChild(b); }
  b.textContent = "Uten nett – det du gjør lagres og sendes når du får dekning";
}
addEventListener("online", netShow); addEventListener("offline", netShow); netShow();

/* ---------- Firestore stoppet («client has already been terminated») ----------
   Kan skje på iPhone når appen har ligget i bakgrunnen og den lokale lagringen blir stengt.
   Da lastes appen på nytt (det som ikke er sendt ennå, ligger trygt i lagringen). Skjer det igjen innen 30 min,
   kjører appen uten lokal lagring i 7 dager. */
const fbDead = () => { try { return !!FB.m?.db?._terminated; } catch (e) { return false; } };
function fbRecover() {
  let ts = []; try { ts = JSON.parse(localStorage.getItem("troms1000-fbterm") || "[]").filter(t => t > Date.now() - 30 * 6e4); } catch (e) {}
  if (ts.some(t => t > Date.now() - 6e4)) return;   // har nettopp lastet på nytt
  ts.push(Date.now());
  try { localStorage.setItem("troms1000-fbterm", JSON.stringify(ts)); if (ts.length >= 2) localStorage.setItem("troms1000-nocache", String(Date.now() + 7 * 864e5)); } catch (e) {}
  let b = document.getElementById("netBar"); if (!b) { b = document.createElement("div"); b.id = "netBar"; b.className = "netBar"; b.setAttribute("role", "status"); document.body.appendChild(b); }
  b.textContent = "Mistet kontakten med lagringen – laster appen på nytt …";
  setTimeout(() => location.reload(), 1500);
}
addEventListener("unhandledrejection", e => { if (/already been terminated/i.test(String(e.reason?.message || e.reason || ""))) fbRecover(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && fbDead()) fbRecover(); });
