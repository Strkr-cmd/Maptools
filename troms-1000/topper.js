let TMFULL = false;   // Topplista på kart i fullskjerm
/* Troms 1000+ – Topplista på kart, milepæler og årsrapport. Bruker dagboka (JRN) og Topplista (RESULT/DONE/BASETOPS). */
"use strict";
const MILES = [10, 25, 50, 75, 100, 150, 200, 300, 400, 500];

// Første besøk per topp (alle topper og bare 1000+), sortert etter dato
function topFirsts(list = JRN.list) {
  const m = new Map();
  for (const e of list) for (const t of e.tops || []) { const k = foldN(t.n.replace(/ \d+$/, "")), cur = m.get(k);
    if (!cur || e.date < cur.date) m.set(k, { n: t.n.replace(/ \d+$/, ""), e: Math.max(t.e || 0, cur?.e || 0) || t.e, lat: t.lat, lon: t.lon, date: e.date, id: e.id });
    else if ((t.e || 0) > (cur.e || 0)) cur.e = t.e; }
  const all = [...m.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { all, k1000: all.filter(t => (t.e || 0) >= 1000) };
}
function mileRow(lbl, arr) {
  const n = arr.length, next = MILES.find(x => x > n), prev = [...MILES].reverse().find(x => x <= n) || 0;
  const got = MILES.filter(x => x <= n);
  return `<div class="mlRow"><div class="jRow"><b>${lbl}</b><span class="mut">${n}${next ? ` · ${next - n} til ${next}` : ""}</span></div>
    <div class="upBar"><i style="width:${next ? Math.round(100 * (n - prev) / (next - prev)) : 100}%"></i></div>
    <div class="mlBadges">${MILES.filter(x => x <= Math.max(25, (next || n) )).map(x => { const t = x <= n ? arr[x - 1] : null;
      return `<span class="mlB${t ? " on" : ""}" title="${t ? `Nr. ${x}: ${esc(t.n)} ${fmtDate(t.date)} ${t.date.slice(0, 4)}` : `${x} topper`}"><b>${x}</b>${t ? `<small>${esc(t.n)}</small>` : ""}</span>`; }).join("")}</div></div>`;
}
// Varsel når en ny milepæl er nådd (første kjøring lagrer bare dagens stand)
function mileCheck() {
  if (!JRN.list.length) return;
  const f = topFirsts(), cur = { a: f.all.length, k: f.k1000.length };
  let old = null; try { old = JSON.parse(localStorage.getItem("troms1000-miles") || "null"); } catch (e) {}
  try { localStorage.setItem("troms1000-miles", JSON.stringify(cur)); } catch (e) {}
  if (!old) return;
  const hit = (a, b) => MILES.filter(x => x > a && x <= b).pop();
  const m1 = hit(old.k, cur.k), m2 = hit(old.a, cur.a);
  const txt = m1 ? `${m1} topper over 1000 m! Nr. ${m1} var ${f.k1000[m1 - 1].n}.` : m2 ? `${m2} topper i dagboka! Nr. ${m2} var ${f.all[m2 - 1].n}.` : "";
  if (!txt) return;
  const t = document.createElement("div"); t.className = "mlToast"; t.setAttribute("role", "status");
  t.innerHTML = `<b>Milepæl</b><span>${esc(txt)}</span>`; document.body.appendChild(t); setTimeout(() => t.remove(), 7000);
}

/* ---------- Topplista på kart ---------- */
function topListPoints() {
  if (RESULT.length) return RESULT.filter(r => r.lat != null && (r.navn || r.kilde === "api")).map(r => ({ lat: r.lat, lon: r.lon, n: r.navn || r.sNavn, e: r.estH ?? r.hoyde, done: DONE[rowKey(r)] || null }));
  const v = jrnTopVisits();
  return BASETOPS.filter(b => (b.estH || 0) >= 1000).map(b => { const hit = v.filter(x => x.lat != null && C.distM(b, x) < 150).sort((a, c) => a.date.localeCompare(c.date))[0];
    return { lat: b.lat, lon: b.lon, n: b.sNavn, e: b.estH, done: hit?.date || null }; });
}
async function topMap(el) {
  try {
    if (!RESULT.length && !BASETOPS.length) await loadBaseTops();
    const pts = topListPoints(); if (!pts.length) { el.innerHTML = `<p class="mut">Topplista er ikke lastet.</p>`; return; }
    await loadLeaflet();
    const m = L.map(el, { zoomControl: true, attributionControl: false, scrollWheelZoom: false, tap: false });
    el._map = m; m.on("click", () => m.scrollWheelZoom?.enable()); m.on("mouseout", () => m.scrollWheelZoom?.disable());
    L.tileLayer("https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png", { maxZoom: 17 }).addTo(m);
    const dark = document.documentElement.dataset.theme === "dark" || matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light";
    const grey = dark ? "#8A93A3" : "#7A8291", lay = [];
    for (const p of pts.sort((a, b) => !!a.done - !!b.done)) {
      const c = L.circleMarker([p.lat, p.lon], { radius: p.done ? 6 : 4.5, color: "#fff", weight: 1.5, fillColor: p.done ? "#2E9E5B" : grey, fillOpacity: p.done ? 1 : .75 }).addTo(m);
      c.bindPopup(`<b>${esc(p.n || "Topp")}</b>${p.e ? ` ${fmtInt(p.e)} m` : ""}<br>${p.done ? `Gått ${typeof p.done === "string" && p.done.length >= 10 ? fmtDate(p.done) + " " + p.done.slice(0, 4) : ""}` : "Ikke gått ennå"}`); lay.push(c);
    }
    m.fitBounds(L.featureGroup(lay).getBounds(), { padding: [10, 10] }); setTimeout(() => m.invalidateSize(), 60);
    const n = pts.filter(p => p.done).length, cap = el.closest(".card")?.querySelector(".tmCap");
    if (cap) cap.innerHTML = `<span class="tmDot on"></span> ${n} gått <span class="tmDot"></span> ${pts.length - n} igjen · ${Math.round(100 * n / pts.length)} %`;
  } catch (e) { el.innerHTML = `<p class="mut">Kartet kunne ikke lastes: ${esc(e.message)}</p>`; }
}

/* ---------- årsrapport ---------- */
function tracksSvg(entries, W = 320, H = 220) {
  const tr = entries.map(e => e.act?.p ? decPoly(e.act.p) : []).filter(p => p.length > 1).map(p => decim(p, 160));
  if (!tr.length) return "";
  const all = tr.flat(), la0 = Math.min(...all.map(p => p.lat)), la1 = Math.max(...all.map(p => p.lat)), lo0 = Math.min(...all.map(p => p.lon)), lo1 = Math.max(...all.map(p => p.lon));
  const k = Math.cos((la0 + la1) / 2 * Math.PI / 180), w = Math.max(1e-4, (lo1 - lo0) * k), h = Math.max(1e-4, la1 - la0), s = Math.min((W - 16) / w, (H - 16) / h);
  const ox = (W - w * s) / 2, oy = (H - h * s) / 2, X = p => (ox + (p.lon - lo0) * k * s).toFixed(1), Y = p => (oy + (la1 - p.lat) * s).toFixed(1);
  return `<svg viewBox="0 0 ${W} ${H}" class="yrTracks" role="img" aria-label="Alle sporene">${tr.map(p => `<polyline points="${p.map(q => X(q) + "," + Y(q)).join(" ")}" fill="none" stroke="var(--acc)" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" opacity=".75"/>`).join("")}</svg>`;
}
function yearReport(entries, y, allEntries = entries) {
  const list = entries.filter(e => e.date.startsWith(y)); if (!list.length) return `<p class="mut">Ingen turer i ${y}.</p>`;
  const km = list.reduce((a, e) => a + (e.act?.km || 0), 0), up = list.reduce((a, e) => a + (e.act?.up || 0), 0), mv = list.reduce((a, e) => a + (e.act?.moving || 0), 0);
  const f = topFirsts(allEntries), newT = f.all.filter(t => t.date.startsWith(y)), new1k = newT.filter(t => (t.e || 0) >= 1000);
  const seen = new Map(); list.forEach(e => (e.tops || []).forEach(t => { const k = foldN(t.n.replace(/ \d+$/, "")); if (!seen.has(k) || (t.e || 0) > (seen.get(k).e || 0)) seen.set(k, { n: t.n.replace(/ \d+$/, ""), e: t.e }); }));
  const hi = [...seen.values()].sort((a, b) => (b.e || 0) - (a.e || 0))[0];
  const by = g => list.filter(e => g(e) != null).sort((a, b) => g(b) - g(a))[0], lng = by(e => e.act?.km), hm = by(e => e.act?.up);
  const mon = Array(12).fill(0); list.forEach(e => mon[+e.date.slice(5, 7) - 1] += e.act?.up || 0); const mx = Math.max(1, ...mon), best = mon.indexOf(Math.max(...mon));
  const ak = {}; list.forEach(e => { for (const a of new Set((typeof entryLegs === "function" ? entryLegs(e) : [{ akt: aktE(e) }]).map(l => l.akt))) ak[a] = (ak[a] || 0) + 1; });
  const nf = x => String(x).replace(".", ",");
  return `<div class="yrRep">
    <div class="yrHead"><div class="mut">Årsrapport</div><h2>${y} på tur</h2></div>
    <div class="yrNums"><div><b>${list.length}</b><span>turer</span></div><div><b>${fmtInt(km)}</b><span>km</span></div><div><b>${up >= 10000 ? nf((up / 1000).toFixed(1)) + "k" : fmtInt(up)}</b><span>høydemeter</span></div>
      <div><b>${seen.size}</b><span>topper</span></div><div><b class="acc">+${newT.length}</b><span>nye topper</span></div><div><b>${new1k.length}</b><span>nye over 1000 m</span></div></div>
    ${tracksSvg(list)}
    <div class="yrFacts">
      ${hi ? `<div><span class="mut">Høyeste topp</span><b>${esc(hi.n)}${hi.e ? ` · ${fmtInt(hi.e)} m` : ""}</b></div>` : ""}
      ${lng ? `<div><span class="mut">Lengste tur</span><b>${esc(lng.name)} · ${fmtKm(lng.act.km)} km</b></div>` : ""}
      ${hm ? `<div><span class="mut">Mest stigning</span><b>${esc(hm.name)} · ${fmtInt(hm.act.up)} m</b></div>` : ""}
      ${mv ? `<div><span class="mut">I bevegelse</span><b>${fmtDur(mv)} timer</b></div>` : ""}
      <div><span class="mut">Høydemeter</span><b>${nf((up / 8849).toFixed(1))} × Mount Everest</b></div>
      <div><span class="mut">Aktiviteter</span><b>${Object.entries(ak).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${AKT[k]?.n || k} ${n}`).join(" · ")}</b></div>
    </div>
    <div class="yrMon" aria-label="Høydemeter per måned">${mon.map((v, i) => `<div><i style="height:${Math.max(v ? 4 : 1, 70 * v / mx)}px" class="${i === best && v ? "on" : ""}" title="${MONTHS[i]}: ${fmtInt(v)} hm"></i><span>${MONTHS[i].slice(0, 1)}</span></div>`).join("")}</div>
    ${newT.length ? `<div class="yrNew"><div class="mut">Nye topper i ${y}</div><div class="yrTags">${newT.slice(0, 30).map(t => `<span class="${(t.e || 0) >= 1000 ? "k" : ""}">${esc(t.n)}${t.e ? ` <small>${fmtInt(t.e)}</small>` : ""}</span>`).join("")}${newT.length > 30 ? `<span>+${newT.length - 30}</span>` : ""}</div></div>` : ""}
  </div>`;
}
function yearOpen(y) {
  let d = $("yrDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "yrDlg"; d.setAttribute("aria-label", "Årsrapport"); document.body.appendChild(d); }
  const list = JRN.list.filter(e => e.date.startsWith(y));
  d.innerHTML = `<div style="display:flex;justify-content:flex-end"><button class="sec" id="yrX" aria-label="Lukk" style="width:40px;padding:0"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    ${yearReport(JRN.list, y)}
    <div class="chips" style="margin-top:12px">${list.length ? `<button id="yrShare">🔗 Del årsrapporten</button>` : ""}<button class="sec" id="yrClose">Lukk</button></div>
    <p class="mut" style="font-size:12px">Lenken viser rapporten og turene i ${y} (maks 20 turer med bilder). Du velger hvor lenge den virker, og om start og slutt på sporene skal skjules.</p>`;
  d.showModal();
  $("yrX").onclick = $("yrClose").onclick = () => d.close();
  if ($("yrShare")) $("yrShare").onclick = () => { d.close(); jrnShare(list.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 20), `Årsrapport ${y}`); };
}

// Kalles fra jrnTopStats: milepæler, kartet og årsrapport-knappen
function topperExtras(wrap) {
  const f = topFirsts(), y = JRN.year === "alle" ? String(new Date().getFullYear()) : JRN.year;
  const grid = wrap.querySelector(".tsGrid"); if (!grid) return;
  grid.insertAdjacentHTML("afterend", `
    <section class="card yrCta"><div class="jRow"><div><h2 style="margin:0">Årsrapport ${y}</h2><div class="mut">Hele året på én side, klar til å dele</div></div><button id="yrOpen">Se rapporten</button></div></section>
    <section class="card"><h2>Milepæler</h2>${mileRow("Topper over 1000 m", f.k1000)}${mileRow("Alle topper", f.all)}</section>
    <section class="card"><div class="jRow"><h2 style="margin:0">Topplista på kart</h2><span class="mut tmCap" style="font-size:13px"></span></div><div class="tmWrap"><div class="tmMap" id="tmMap"></div><button class="tmFull" id="tmFull" aria-label="Vis kartet i fullskjerm"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button></div>
      <p class="mut" style="font-size:12px;margin:8px 0 0">Grønn = gått, grå = igjen. ${RESULT.length ? "Fra Topplista, med avkrysningene dine." : "Alle topper over 1000 m i Troms, krysset av fra dagboka."}</p></section>`);
  $("yrOpen").onclick = () => yearOpen(y);
  // Fullskjerm: kartet legges over hele skjermen, ✕ eller Esc lukker
  // (tilstanden huskes, så kartet blir i fullskjerm selv om statistikken tegnes på nytt)
  const tmSet = on => { const w = $("tmFull")?.parentElement; if (!w) return; TMFULL = on; w.classList.toggle("full", on); document.body.classList.toggle("tmOn", on);
    $("tmFull").setAttribute("aria-label", on ? "Lukk fullskjerm" : "Vis kartet i fullskjerm");
    $("tmFull").innerHTML = on ? `<svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>` : `<svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>`;
    const m = $("tmMap")?._map; if (m) setTimeout(() => { m.invalidateSize(); if (on) m.scrollWheelZoom?.enable(); }, 60); };
  $("tmFull").onclick = () => tmSet(!$("tmFull").parentElement.classList.contains("full"));
  if (TMFULL) tmSet(true);
  if (!window.__tmEsc) { window.__tmEsc = true; document.addEventListener("keydown", ev => { if (ev.key === "Escape" && document.querySelector(".tmWrap.full")) $("tmFull").click(); }); }
  topMap($("tmMap"));
}
