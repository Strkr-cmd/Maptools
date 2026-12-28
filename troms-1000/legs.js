/* Troms 1000+ – turer med flere aktiviteter (etapper), f.eks. sykkel → fottur → topptur på ski.
   entry.legs = [{ akt, i0, i1, km, up, down, moving, elapsed }], der i0/i1 er punktnumre i sporet (act.p).
   Bare turer med to eller flere etapper har legs. Statistikk og tempo telles per etappe. */
"use strict";
const LEGCOL = { hike: "#639922", trail: "#BA7517", ski: "#D85A30", fjell: "#7F77DD", xc: "#0F6E56", bike: "#185FA5" };

// Tall for en del av sporet (punktene må ha lat, lon, ele og t i ms)
function legStat(raw, i0, i1) {
  const st = trackStats(raw.slice(i0, i1 + 1));
  return { km: st.km, up: st.up, down: st.down, moving: st.moving, elapsed: st.elapsed };
}
// bounds: [{ akt, i0 }] i rekkefølge. Slår sammen naboer med samme aktivitet. Null hvis bare én aktivitet.
function makeLegs(raw, bounds) {
  const b = bounds.slice().sort((x, y) => x.i0 - y.i0).filter((x, i, a) => x.i0 < raw.length - 1 && (i === 0 || x.i0 > a[i - 1].i0));
  if (!b.length) return null; b[0] = { ...b[0], i0: 0 };
  const m = []; for (const x of b) if (!m.length || m[m.length - 1].akt !== x.akt) m.push({ ...x });
  if (m.length < 2) return null;
  return m.map((x, i) => { const i1 = i < m.length - 1 ? m[i + 1].i0 : raw.length - 1;
    const s = legStat(raw, x.i0, i1); return { akt: x.akt === "ski" && s.km > 0 && s.up / s.km < 45 && s.down / s.km < 45 ? "fjell" : x.akt, i0: x.i0, i1, ...s }; });
}
const legBounds = legs => legs.map(l => ({ akt: l.akt, i0: l.i0 }));
const legMain = legs => legs.slice().sort((a, b) => (b.moving || b.km * 600) - (a.moving || a.km * 600))[0].akt;   // den med mest tid
// Etappene til en tur – eller hele turen som én etappe
function entryLegs(e) {
  if (e.legs?.length > 1) return e.legs;
  return [{ akt: aktE(e), km: e.act?.km || 0, up: e.act?.up || 0, down: e.act?.down ?? e.act?.up ?? 0, moving: e.act?.moving || 0, elapsed: e.act?.elapsed || 0 }];
}
const legsLabel = e => e.legs?.length > 1 ? e.legs.map(l => AKT[l.akt]?.n || l.akt).join(" + ") : "";
// Første punkt som er tatt opp ved eller etter tiden ms
const idxAt = (raw, ms) => { const i = raw.findIndex(p => p.t != null && p.t >= ms); return i < 0 ? raw.length - 1 : i; };

/* ---------- forslag: finn bytter ut fra fart og stigning ---------- */
// Grov klassifisering per ~300 m: rask og jevn = sykkel, rask nedover = ski (vinter), ellers til fots/ski etter årstid
function suggestLegs(raw, e) {
  if (!raw.some(p => p.t)) return null;
  const winter = e.season === "vinter" || /^(11|12|01|02|03|04)$/.test((e.date || "").slice(5, 7));
  const base = winter ? (aktE(e) === "bike" ? "ski" : (["ski", "fjell", "xc"].includes(aktE(e)) ? aktE(e) : "ski")) : (aktE(e) === "bike" ? "hike" : aktE(e));
  const win = []; let s = 0, d = 0;
  for (let i = 1; i < raw.length; i++) { d += C.distM(raw[i - 1], raw[i]); if (d >= 300 || i === raw.length - 1) { win.push({ i0: s, i1: i, d }); s = i; d = 0; } }
  const cls = win.map(w => { const a = raw[w.i0], b = raw[w.i1], h = (b.t - a.t) / 36e5; if (!(h > 0)) return null;
    const v = w.d / 1000 / h, dz = (b.ele ?? 0) - (a.ele ?? 0), slope = dz / Math.max(1, w.d);
    if (v > 12 && Math.abs(slope) < .06) return "bike";
    if (winter && v > 12 && slope < -.08) return base;   // nedkjøring hører til skituren
    return v > 1 ? base : null; });
  // Glatt ut: et vindu som skiller seg fra begge naboene tar naboenes aktivitet; korte biter (< 1 km) slås sammen
  for (let k = 1; k < cls.length - 1; k++) if (cls[k] && cls[k - 1] === cls[k + 1] && cls[k] !== cls[k - 1]) cls[k] = cls[k - 1];
  const bounds = []; cls.forEach((c, k) => { if (!c) return; if (!bounds.length || bounds[bounds.length - 1].akt !== c) bounds.push({ akt: c, i0: win[k].i0, d: 0 }); bounds[bounds.length - 1].d += win[k].d; });
  const big = bounds.filter((b, i) => b.d >= 1000 || i === 0);
  const legs = makeLegs(raw, big);
  return legs;
}

/* ---------- lagre ---------- */
async function legsSave(e, legs) {
  const upd = { legs: legs || null, updatedAt: new Date().toISOString() };
  if (legs) upd.akt = legMain(legs);
  await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), upd);
  Object.assign(e, upd); const x = JRN.list.find(y => y.id === e.id); if (x) Object.assign(x, upd);
  applyPace(); jrnRender();
}

/* ---------- visning på turen ---------- */
function legsChips(e) {
  if (!(e.legs?.length > 1)) return "";
  return `<div class="legChips">${e.legs.map((l, i) => `${i ? `<span class="legArr" aria-hidden="true">→</span>` : ""}<span class="legChip" style="--lc:${LEGCOL[l.akt] || "#888"}">${aktSvg(l.akt)} ${AKT[l.akt]?.n || l.akt} ${fmtKm(l.km)} km${l.up > 30 ? ` · ↑ ${fmtInt(l.up)} m` : ""}${l.moving ? ` · ${fmtDur(l.moving)}` : ""}</span>`).join("")}</div>`;
}
// Seksjonen «Etapper» med endring (eier) og knappene for å dele opp
function legsSection(e, canEdit) {
  const has = e.legs?.length > 1, hasT = !!e.act?.ts?.length;
  if (!has && !canEdit) return "";
  return `<section class="card" id="legCard"><div class="jRow"><h2 style="margin:0">Etapper</h2>${has ? `<span class="mut" style="font-size:13px">${e.legs.length} aktiviteter</span>` : ""}</div>
    ${has ? `${legsChips(e)}<p class="mut" style="font-size:13px;margin:6px 0 0">Tall og tempo telles for hver aktivitet for seg i statistikken.</p><div class="legList">${e.legs.map((l, i) => `<div class="legRow"><span class="legDot" style="background:${LEGCOL[l.akt] || "#888"}"></span>
      ${canEdit ? `<select data-legakt="${i}" aria-label="Aktivitet for etappe ${i + 1}">${AKT_ORDER.map(k => `<option value="${k}" ${k === l.akt ? "selected" : ""}>${AKT[k].n}</option>`).join("")}</select>` : `<b>${AKT[l.akt]?.n || l.akt}</b>`}
      <span class="mut">${fmtKm(l.km)} km · ↑ ${fmtInt(l.up)} m${l.moving ? ` · ${fmtDur(l.moving)}` : ""}</span>
      ${canEdit && i ? `<button class="sec sm" data-legjoin="${i}" aria-label="Slå sammen med forrige etappe">Slå sammen med forrige</button>` : ""}</div>`).join("")}</div>` : `<p class="mut" style="margin:6px 0 0;font-size:13px">Turen er én aktivitet. Byttet du underveis, for eksempel fra sykkel til ski, kan du dele den opp.</p>`}
    ${canEdit ? `<div class="chips" style="margin-top:8px"><button class="sec" id="legSplit">✂ Del opp her</button>${hasT && !has ? `<button class="sec" id="legSuggest">Foreslå etapper</button>` : ""}${has ? `<button class="sec" id="legClear">Gjør til én aktivitet</button>` : ""}</div>
      <p class="mut" id="legMsg" role="status" style="font-size:13px;margin:6px 0 0">Dra langs høydeprofilen til der aktiviteten byttet, og trykk «Del opp her».</p>` : ""}</section>`;
}
function legsBind(e, act) {
  const raw = entryRaw(e), cv = $("jProf");
  const cur = () => e.legs?.length > 1 ? legBounds(e.legs) : [{ akt: aktE(e), i0: 0 }];
  document.querySelectorAll("[data-legakt]").forEach(s => s.onchange = () => { const b = cur(); b[+s.dataset.legakt].akt = s.value; legsSave(e, makeLegs(raw, b)); });
  document.querySelectorAll("[data-legjoin]").forEach(bt => bt.onclick = () => { const b = cur(); b.splice(+bt.dataset.legjoin, 1); legsSave(e, makeLegs(raw, b)); });
  if ($("legClear")) $("legClear").onclick = () => { if (confirm("Gjøre turen til én aktivitet igjen?")) legsSave(e, null); };
  if ($("legSuggest")) $("legSuggest").onclick = () => {
    const s = suggestLegs(raw, e);
    if (!s) { $("legMsg").textContent = "Fant ingen tydelige bytter i farten. Del opp selv med høydeprofilen."; return; }
    if (confirm("Forslag:\n\n" + s.map(l => `• ${AKT[l.akt].n}: ${fmtKm(l.km)} km, ↑ ${fmtInt(l.up)} m`).join("\n") + "\n\nBruke dette? Du kan justere etterpå.")) legsSave(e, s);
  };
  if ($("legSplit")) $("legSplit").onclick = () => {
    const i = cv?._hov; if (i == null || i <= 0 || i >= raw.length - 1) { $("legMsg").textContent = "Dra først langs høydeprofilen til der aktiviteten byttet, så trykk «Del opp her»."; cv?.scrollIntoView({ block: "center", behavior: "smooth" }); return; }
    const b = cur(), leg = b.filter(x => x.i0 <= i).pop(), d = cv._d ? cv._d[i] / 1000 : null, t = raw[i].t ? new Date(raw[i].t).toTimeString().slice(0, 5) : "";
    let dl = $("legDlg"); if (!dl) { dl = document.createElement("dialog"); dl.id = "legDlg"; dl.setAttribute("aria-label", "Del opp turen"); document.body.appendChild(dl); }
    const opts = sel => AKT_ORDER.map(k => `<option value="${k}" ${k === sel ? "selected" : ""}>${AKT[k].n}</option>`).join("");
    dl.innerHTML = `<h2 style="margin-top:0">Del opp ved ${d != null ? fmtKm(d) + " km" : "punktet"}${t ? ` (kl. ${t})` : ""}</h2>
      <label style="display:block;margin:8px 0">Før: <select id="legA">${opts(leg.akt)}</select></label>
      <label style="display:block;margin:8px 0">Etter: <select id="legB">${opts(leg.akt === "bike" ? (["ski", "fjell", "xc"].includes(aktE(e)) ? aktE(e) : "hike") : "bike")}</select></label>
      <div class="chips" style="margin-top:12px"><button id="legGo">Del opp</button><button class="sec" id="legX">Avbryt</button></div>`;
    dl.showModal(); $("legX").onclick = () => dl.close();
    $("legGo").onclick = () => { leg.akt = $("legA").value; b.push({ akt: $("legB").value, i0: i }); dl.close(); legsSave(e, makeLegs(raw, b)); };
  };
}
// Sporet farget per etappe på kartet
function legsOnMap(m, e, act) {
  if (!(e.legs?.length > 1) || !window.L) return;
  for (const l of e.legs) { const seg = act.slice(l.i0, l.i1 + 1); if (seg.length > 1) L.polyline(seg.map(p => [p.lat, p.lon]), { color: LEGCOL[l.akt] || "#888", weight: 5, opacity: .95 }).addTo(m); }
  for (const l of e.legs.slice(1)) { const p = act[l.i0]; if (p) L.circleMarker([p.lat, p.lon], { radius: 6, color: "#333", weight: 2, fillColor: "#fff", fillOpacity: 1 }).bindPopup(`Bytte til ${AKT[l.akt]?.n || l.akt}`).addTo(m); }
}
