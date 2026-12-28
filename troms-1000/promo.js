/* Troms 1000+ – presentasjon av appen med dine egne tall, kart og turer.
   Lages under Mer og deles som en vanlig 24-timerslenke (shares/{tok} med kind "promo"). Den som får lenken
   ser en appside i App Store-stil, uten å logge inn. */
"use strict";
const PROMO_MAX = 5;

// Tall og kart fra dagboka og Topplista, regnet ut når lenken lages
function promoData() {
  const list = JRN.list, f = topFirsts(list), pts = topListPoints();
  const km = list.reduce((a, e) => a + (e.act?.km || 0), 0), up = list.reduce((a, e) => a + (e.act?.up || 0), 0);
  const years = [...new Set(list.map(e => e.date.slice(0, 4)))].sort();
  const y = String(new Date().getFullYear()), yl = list.filter(e => e.date.startsWith(y));
  return {
    trips: list.length, km: Math.round(km), up: Math.round(up), tops: f.all.length, k1000: f.k1000.length,
    since: years[0] || null, inList: pts.length, done: pts.filter(p => p.done).length,
    miles: MILES.filter(m => m <= f.k1000.length),
    year: { y, trips: yl.length, up: Math.round(yl.reduce((a, e) => a + (e.act?.up || 0), 0)), news: f.all.filter(t => t.date.startsWith(y)).length },
    // Firestore tåler ikke lister i lister, så hver topp er et lite objekt
    map: pts.map(p => ({ a: +p.lat.toFixed(5), o: +p.lon.toFixed(5), e: Math.round(p.e || 0), d: p.done ? 1 : 0, n: String(p.n || "").slice(0, 40) }))
  };
}

/* ---------- kortet under Mer ---------- */
function promoCard() {
  const after = $("offCard") || $("privCard"); if (!after || $("promoCard")) return;
  after.insertAdjacentHTML("beforebegin", `<section class="card" id="promoCard">
    <h2>Vis appen for turvennene</h2>
    <p class="mut" style="margin-top:0">Lag en lenke til en appside med dine egne tall, Topplista på kart og turer du velger, med spor og bilder. Den som får lenken trenger ikke logge inn. Du velger hvor lenge lenken virker, og du kan stoppe den når som helst.</p>
    <div class="chips"><button id="promoMake">Lag presentasjon</button></div>
    <p class="mut" id="promoMsg" role="status" style="font-size:13px"></p></section>`);
  $("promoMake").onclick = promoPick;
}
async function promoPick() {
  if (!(await needLogin())) return;
  if (!JRN.list.length) jrnWatch();
  const mine = JRN.list.slice().sort((a, b) => b.date.localeCompare(a.date));
  const pre = new Set(mine.slice().sort((a, b) => (b.tops?.length || 0) - (a.tops?.length || 0) || (b.act?.up || 0) - (a.act?.up || 0)).slice(0, 3).map(e => e.id));
  let d = $("promoDlg"); if (!d) { d = document.createElement("dialog"); d.id = "promoDlg"; d.setAttribute("aria-label", "Lag presentasjon"); document.body.appendChild(d); }
  d.innerHTML = `<h2 style="margin-top:0">Lag presentasjon</h2>
    <p class="mut" style="margin-top:0">Med: tallene dine, milepæler og Topplista på kart. Velg opptil ${PROMO_MAX} turer som vises med spor.</p>
    <div class="promoList">${mine.length ? mine.map(e => `<label class="chk promoRow"><input type="checkbox" value="${e.id}" ${pre.has(e.id) ? "checked" : ""}><span><b>${esc(e.name)}</b><span class="mut"> · ${fmtDate(e.date)} ${e.date.slice(0, 4)} · ${fmtKm(e.act?.km)} km${e.tops?.length ? ` · ${e.tops.length} topp${e.tops.length > 1 ? "er" : ""}` : ""}</span></span></label>`).join("") : `<p class="mut">Ingen turer i dagboka ennå. Presentasjonen får bare tall og kart.</p>`}</div>
    <label class="chk" style="margin-top:10px"><input type="checkbox" id="promoPh" checked> Ta med forsidebildet fra turene</label>
    <div style="margin-top:10px">${durSel("promoDur", 168)}</div>
    <div class="chips"><button id="promoGo">Lag lenke</button><button class="sec" id="promoX">Avbryt</button></div><p class="mut" id="promoDMsg" role="status"></p>`;
  d.showModal(); $("promoX").onclick = () => d.close();
  d.querySelectorAll(".promoRow input").forEach(c => c.onchange = () => { const n = d.querySelectorAll(".promoRow input:checked").length; if (n > PROMO_MAX) { c.checked = false; $("promoDMsg").textContent = `Maks ${PROMO_MAX} turer.`; } else $("promoDMsg").textContent = ""; });
  $("promoGo").onclick = async () => {
    const ids = [...d.querySelectorAll(".promoRow input:checked")].map(c => c.value), sel = mine.filter(e => ids.includes(e.id));
    const h = +$("promoDur").value; d.close(); await promoCreate(sel, $("promoPh").checked, h);
  };
}
async function promoCreate(sel, withPhotos, hrs = SHARE_HOURS) {
  const msg = t => { const m = $("promoMsg"); if (m) m.textContent = t; };
  if (!BASETOPS.length && !RESULT.length) await loadBaseTops();
  const pv = sel.length ? await askSharePriv(sel, "presentasjonen", true) : { mode: "none" }; if (!pv) return;
  const { doc, setDoc, db, Timestamp } = FB.m, tok = randTok(24), exp = Timestamp.fromMillis(Date.now() + hrs * 36e5 - 6e4);
  try {
    msg("Lager presentasjonen …");
    let n = 0; const snap = [], todo = [];
    for (const e of sel) {
      const zs = pv.mode === "all" ? pv.s : pv.mode === "each" ? (e.priv?.s || 0) : 0, ze = pv.mode === "all" ? pv.e : pv.mode === "each" ? (e.priv?.e || 0) : 0;
      let ph = [];
      if (withPhotos) { const all = await jrnPhotos(e.id).catch(() => []); ph = all.filter(p => p.id === e.cover).concat(all.filter(p => p.id !== e.cover)).slice(0, 1); }
      const t = trimEntry(e, zs, ze, ph), ids = [];
      for (const p of t.photos) { ids.push(`p${n}`); todo.push([`p${n++}`, p]); }
      const { members, names, tripKey: tk, gid, priv, guests, ...rest } = t.e;
      snap.push({ ...rest, names: Object.fromEntries(Object.entries(names || {}).map(([u, nm]) => [u, String(nm).split(" ")[0]])), ph: ids });
    }
    await setDoc(doc(db, "shares", tok), { owner: jrnUid(), ownerName: (FB.user.displayName || "").split(" ")[0], title: "Troms 1000+", kind: "promo", exp, created: new Date().toISOString(), entries: snap, promo: promoData() });
    for (const [id, p] of todo) await sharePhotoPut(tok, id, p);
    JRN.shares.push({ id: tok, title: "Presentasjon", exp, n });
    msg(`Lenken er laget og virker til ${exp.toDate().toLocaleString("nb-NO", { weekday: "short", hour: "2-digit", minute: "2-digit" })}. Stopp den under Dagbok → Aktive lenker.`);
    copyText(shareUrl(tok), `Lenken er kopiert. Den virker i ${durTxt(hrs)}.`);
  } catch (e) { msg(""); alert("Kunne ikke lage presentasjonen: " + (e.code === "permission-denied" ? "Firestore-reglene for deling er ikke publisert." : e.message)); }
}

/* ---------- visningen for den som får lenken ---------- */
const nb = x => fmtInt(x);
function promoHtml(d) {
  const p = d.promo || {}, who = esc(d.ownerName || "");
  const feat = [
    ["M3 20l5-14 4 8 3-5 6 11z", "Planlegg ruter", "Tegn ruta – den følger stiene. Høydeprofil, bratthet og tid ut fra ditt eget tempo."],
    ["M8 12a3 3 0 100-6 3 3 0 000 6zM17 12a3 3 0 100-6 3 3 0 000 6zM2 20c1-4 4-6 6-6s5 2 6 6", "Turgrupper", "Felles ruter og turkalender, invitasjoner og varsel på telefonen."],
    ["M6 16a4 4 0 010-8 6 6 0 0111.5 1.5A3.5 3.5 0 0117 16z", "Vær, skred og lys", "Yr og Varsom for turdagen, vind på toppen og når det blir mørkt."],
    ["M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3z", "Turdagbok", "GPX eller Garmin, toppene finnes selv, bilder på kart."],
    ["M8 21h8M12 17v4M7 4h10v5a5 5 0 01-10 0z", "Topplista", "Alle 1000-meterne i Troms, milepæler og årsrapport."],
    ["M5 11h14v10H5zM8 11V7a4 4 0 018 0v4", "Personvern", "Turene ser bare dere som gikk. Skjul start og slutt, del i 24 timer."]];
  return `<div class="visWrap promo">
    <header class="prHead">
      <svg class="prIcon" viewBox="0 0 128 128" role="img" aria-label="Troms 1000+"><rect width="128" height="128" rx="28" fill="#141A22"/><path d="M10 104 L46 48 L62 70 L80 36 L118 104 Z" fill="#2B3644"/><path d="M80 36 L90 54 L84 52 L78 60 L72 50 Z" fill="#F4F1EA"/><path d="M18 104 C34 92 44 84 52 74 S70 58 80 38" fill="none" stroke="#E4572E" stroke-width="5" stroke-linecap="round" stroke-dasharray="1 9"/><circle cx="80" cy="37" r="7" fill="#D7F36B"/><text x="64" y="122" text-anchor="middle" font-family="Space Grotesk, sans-serif" font-weight="700" font-size="15" fill="#D7F36B">1000+</text></svg>
      <div><h1>Troms 1000+</h1><p class="prSub">Planlegg, gå og husk toppturene i Troms – sammen med turgjengen</p>
        <p class="mut">${who ? `${who} viser deg appen` : "Delt med deg"} · lenken virker i 24 timer</p>
        <div class="chips"><a class="btnlike" href="${location.pathname}">Åpne appen</a><a class="btnlike sec" href="#prStart">Slik kommer du i gang</a></div></div>
    </header>
    <div class="prFacts">
      <div><span>Turer</span><b>${nb(p.trips)}</b><small>${p.since ? `siden ${p.since}` : "i dagboka"}</small></div>
      <div><span>Høydemeter</span><b>${nb(p.up)}</b><small>${String(((p.up || 0) / 8849).toFixed(1)).replace(".", ",")} × Everest</small></div>
      <div><span>Topper</span><b>${nb(p.tops)}</b><small>${nb(p.km)} km til sammen</small></div>
      <div><span>Over 1000 m</span><b>${nb(p.k1000)}</b><small>${p.inList ? `${p.done} av ${p.inList} i Topplista` : "1000-metere"}</small></div>
    </div>
    <section class="card"><div class="jRow"><h2 style="margin:0">${who ? `${who}s` : "Mine"} 1000-metere</h2><span class="mut" style="font-size:13px"><span class="tmDot on"></span> gått <span class="tmDot"></span> igjen</span></div>
      <div class="prMap" id="prMap" role="img" aria-label="Kart over Topplista med gåtte og gjenstående topper${d.entries.length ? " og sporene fra turene under" : ""}"></div>
      <div class="mlBadges" style="margin-top:10px">${MILES.filter(m => m <= Math.max(25, (p.miles || []).slice(-1)[0] || 0) * 2).slice(0, 7).map(m => `<span class="mlB${(p.miles || []).includes(m) ? " on" : ""}"><b>${m}</b><small>${(p.miles || []).includes(m) ? "nådd" : "neste"}</small></span>`).join("")}</div></section>
    ${p.year?.trips ? `<section class="card prYear"><div class="mut">Hittil i ${p.year.y}</div><div class="prYearN"><div><b>${p.year.trips}</b><span>turer</span></div><div><b>${nb(p.year.up)}</b><span>høydemeter</span></div><div><b class="acc">+${p.year.news}</b><span>nye topper</span></div></div></section>` : ""}
    ${d.entries.length ? `<h2 class="prH2">Turer fra dagboka</h2><div class="jGrid">${d.entries.map((e, i) => jrnCard({ ...e, id: "v" + i, members: Object.keys(e.names || {}) })).join("")}</div><div id="visDet"></div>` : ""}
    <h2 class="prH2">Dette kan appen</h2>
    <div class="prFeat">${feat.map(([ic, h, t]) => `<div><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ic}"/></svg><h3>${h}</h3><p>${t}</p></div>`).join("")}</div>
    <section class="prStart" id="prStart"><h2>Slik kommer du i gang</h2><ol>
      <li>Åpne appen i Safari eller Chrome.</li><li>Del → «Legg til på Hjem-skjerm», så ligger den som en app.</li>
      <li>Logg inn med Google under Mer.</li><li>Be ${who || "den som delte"} om en invitasjon til turgruppa.</li></ol>
      <a class="btnlike" href="${location.pathname}">Åpne Troms 1000+</a></section>
    <p class="mut" style="font-size:12px">Kart og stedsnavn © Kartverket · Vær fra Yr (MET Norge) · Skredvarsel fra Varsom (NVE) · Stier fra OpenStreetMap.</p>
  </div>`;
}
async function promoAfter(d) {
  const el = $("prMap"); if (!el) return;
  try {
    await loadLeaflet();
    const m = L.map(el, { zoomControl: true, attributionControl: false, scrollWheelZoom: false });
    L.tileLayer("https://cache.kartverket.no/v1/wmts/1.0.0/topograatone/default/webmercator/{z}/{y}/{x}.png", { maxZoom: 17 }).addTo(m);
    const lay = [], pts = (d.promo?.map || []).map(q => Array.isArray(q) ? q : [q.a, q.o, q.e, q.d, q.n]).sort((a, b) => a[3] - b[3]);
    for (const [lat, lon, e, done, n] of pts) {
      const c = L.circleMarker([lat, lon], { radius: done ? 6 : 4, color: "#fff", weight: 1.5, fillColor: done ? "#2E9E5B" : "#7A8291", fillOpacity: done ? 1 : .7 }).addTo(m);
      c.bindPopup(`<b>${esc(n || "Topp")}</b>${e ? ` ${fmtInt(e)} m` : ""}<br>${done ? "Gått" : "Ikke gått ennå"}`); lay.push(c);
    }
    d.entries.forEach((e, i) => { const p = e.act?.p ? decPoly(e.act.p) : []; if (p.length < 2) return;
      const pl = L.polyline(p.map(q => [q.lat, q.lon]), { color: "#E4572E", weight: 4, opacity: .9 }).addTo(m); pl.bindPopup(`<b>${esc(e.name)}</b><br>${fmtDate(e.date)} ${e.date.slice(0, 4)}`); lay.push(pl); });
    if (lay.length) m.fitBounds(L.featureGroup(lay).getBounds(), { padding: [12, 12] }); else m.setView([69.6, 19], 7);
    setTimeout(() => m.invalidateSize(), 80);
  } catch (e) { el.innerHTML = `<p class="mut" style="padding:12px">Kartet kunne ikke lastes.</p>`; }
}
promoCard();
