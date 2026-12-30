/* Troms 1000+ · Turdagbok
 * Fullførte turer med spor, sammenligning mot planlagt rute, vær den dagen, topper, tekst og bilder.
 * Lagring: Firestore (journal/{id}, bilder i journal/{id}/photos/{pid}).
 * Bilder: komprimert i Firestore nå. Med window.PHOTO_BACKEND = "storage" i firebase-config.js
 * lagres originalbildet i Firebase Storage (krever Blaze), mens et lite miniatyrbilde fortsatt ligger i Firestore.
 * Deling: øyeblikksbilde i shares/{token} som kan leses uten innlogging i 24 timer.
 */
"use strict";
const JRN = { list: [], unsub: null, open: null, year: String(new Date().getFullYear()), filter: "alle", photos: new Map(), shares: [], busy: false };
const SHARE_HOURS = 24;
// Hvor lenge en delt lenke virker
const SHARE_DUR = [[24, "24 timer"], [168, "7 dager"], [720, "30 dager"]];
const durTxt = h => (SHARE_DUR.find(x => x[0] === h) || [0, `${h} timer`])[1];
const durSel = (id, h = 24) => `<label class="mut sm" for="${id}">Lenken virker i</label> <select id="${id}">${SHARE_DUR.map(([v, l]) => `<option value="${v}" ${v === h ? "selected" : ""}>${l}</option>`).join("")}</select>`;
const jrnUid = () => FB.user?.uid;
const jrnStore = () => (window.PHOTO_BACKEND === "storage" ? "storage" : "fs");
const fmtKm = km => km == null ? "?" : String(km).replace(".", ",");
const fmtInt = n => n == null ? "?" : Math.round(n).toLocaleString("nb-NO");
const fmtDur = s => { if (s == null) return "?"; const m = Math.round(s / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`; };
const randTok = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), x => "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"[x % 57]).join("");

/* ---------- tempo: hvor mye lengre/kortere du bruker enn estimatet ---------- */
// Gjetter aktivitet fra GPX-type, navn, fart og årstid
function guessAkt({ type = "", name = "", km = 0, moving = null, up = 0, down = 0, date = "" } = {}) {
  const t = String(type).toLowerCase(), n = String(name).toLowerCase();
  if (/back.?country|skimo|ski.?tour|randon|topptur|alpine.?tour/.test(t)) return up && km && up / km < 45 ? "fjell" : "ski";   // lite stigning per km = fjellski
  if (/cross.?country|nordic|xc|skate|langrenn/.test(t)) return "xc";
  if (/ski/.test(t)) return "ski";
  if (/trail|run|løp/.test(t)) return "trail";
  if (/cycl|bik|ride|sykkel/.test(t)) return "bike";
  if (/hik|walk|trek|mountaineer|fot/.test(t)) return "hike";
  if (/topptur|toppski|randonee/.test(n)) return "ski";
  if (/fjellski|turski|telemark|skitur|på tur med ski|vidda/.test(n)) return "fjell";
  if (/langrenn|løype|smale ski/.test(n)) return "xc";
  if (/sykkel|bike|terrengsykkel|gravel/.test(n)) return "bike";
  if (/løp|løping|run|trail/.test(n)) return "trail";
  if (/\bski\b|ski$/.test(n)) return "ski";
  const winter = date && (+date.slice(5, 7) >= 11 || +date.slice(5, 7) <= 5);
  const v = moving ? km / (moving / 3600) : null;   // km/t i bevegelse
  if (v != null) {
    if (v > 13 && !winter) return "bike";
    if (winter && v > 7) return up < km * 25 ? "xc" : "ski";
    if (winter && v > 3.5 && up < km * 45) return "fjell";
    if (v > 7.5) return "trail";
  }
  return "hike";
}
const aktE = e => e.akt || guessAkt({ name: e.name, km: e.act?.km, moving: e.act?.moving, up: e.act?.up, down: e.act?.down, date: e.date });
// Tilpasser tempo per aktivitet: tid = a·km + b·hm opp + c·hm ned, dratt mot standard når det er få turer
function fitPace(trips, akt) {
  const b0 = stdBeta(akt), typ = [10, 800, 800], lam = 2, A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], r = [0, 0, 0];
  for (const t of trips) { const x = [t.km, t.up, t.down]; for (let i = 0; i < 3; i++) { r[i] += x[i] * t.h; for (let j = 0; j < 3; j++) A[i][j] += x[i] * x[j]; } }
  for (let j = 0; j < 3; j++) { const w = lam * typ[j] * typ[j]; A[j][j] += w; r[j] += w * b0[j]; }
  const M = A.map((row, i) => [...row, r[i]]);   // Gauss-eliminasjon
  for (let i = 0; i < 3; i++) { let p = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[p][i])) p = k; [M[i], M[p]] = [M[p], M[i]];
    for (let k = i + 1; k < 3; k++) { const f = M[k][i] / M[i][i]; for (let j = i; j < 4; j++) M[k][j] -= f * M[i][j]; } }
  const b = [0, 0, 0]; for (let i = 2; i >= 0; i--) { let v = M[i][3]; for (let j = i + 1; j < 3; j++) v -= M[i][j] * b[j]; b[i] = v / M[i][i]; }
  return b.map((v, j) => Math.max(b0[j] ? b0[j] * .25 : 0, isFinite(v) ? v : b0[j]));
}
// Målt nedovertempo fra GPS-sporet: høydemeter ned delt på tiden brukt på nedoverpartiene, per etappe
const DRATE = new Map();
function entryDescent(e) {
  const key = e.id + "|" + (e.updatedAt || "") + "|" + (e.legs?.length || 0); if (DRATE.has(key)) return DRATE.get(key);
  const out = [];
  if (e.act?.p && e.act?.ts) {
    const act = decPoly(e.act.p); act.forEach((p, i) => { p.ele = e.act.e?.[i] > -9000 ? e.act.e[i] : null; p.ts = e.act.ts?.[i] >= 0 ? e.act.ts[i] : null; });
    const legs = e.legs?.length > 1 ? e.legs : [{ akt: aktE(e), i0: 0, i1: act.length - 1 }];
    for (const l of legs) { const sb = segBreak(act.slice(l.i0 || 0, (l.i1 ?? act.length - 1) + 1)); if (sb && sb.down.h > .05 && sb.down.m > 50) out.push({ akt: l.akt, m: sb.down.m, h: sb.down.h }); }
  }
  DRATE.set(key, out); return out;
}
const median = a => { const x = a.filter(v => v != null && isFinite(v)).sort((p, q) => p - q); return x.length ? x[Math.floor((x.length - 1) / 2)] : null; };
function jrnPaceStats() {
  const out = {};
  for (const k of AKT_ORDER) {
    // Hver etappe teller for sin aktivitet (en tur med sykkel og ski bidrar til begge)
    const legsOf = e => typeof entryLegs === "function" ? entryLegs(e) : [{ akt: aktE(e), km: e.act?.km, up: e.act?.up, down: e.act?.down, moving: e.act?.moving, elapsed: e.act?.elapsed }];
    const all = JRN.list.flatMap(e => legsOf(e).filter(l => l.akt === k).map(l => ({ e, l }))), tr = all.filter(x => x.l.moving > 600 && x.l.km > .3);
    const trips = tr.map(({ e, l }) => ({ km: l.km, up: l.up || 0, down: l.down ?? l.up ?? 0, h: l.moving / 3600, el: l.elapsed, e }));
    const fill = median(trips.map(t => t.h / Math.max(.05, moveTime(t.km, t.up, t.down, k, "std"))));
    const pause = median(trips.filter(t => t.el && t.el >= t.h * 3600).map(t => t.el / (t.h * 3600) - 1));
    const dsc = JRN.list.flatMap(e => entryDescent(e).filter(x => x.akt === k)), dm = dsc.reduce((s, x) => s + x.m, 0), dh = dsc.reduce((s, x) => s + x.h, 0);
    out[k] = { n: trips.length, all: all.length, trips, fill, dn: dh > .1 ? dm / dh : null, dnN: dsc.length, pause: pause == null ? null : Math.min(1.5, Math.max(0, pause)), beta: trips.length >= 3 ? fitPace(trips, k) : null };
  }
  return out;
}
function applyPace() {
  const st = jrnPaceStats(); JRN.pace = st; const m = {};
  for (const k of AKT_ORDER) if (st[k].beta) m[k] = { beta: st[k].beta, pause: st[k].pause ?? .2, n: st[k].n };
  PACEM = m; try { drawTrack(); } catch (e) {}
}
// Fordeler tiden på en tur: opp, ned, flatt og pauser
function segBreak(pts) {
  const r = { up: { h: 0, m: 0 }, down: { h: 0, m: 0 }, flat: { h: 0, km: 0 }, pause: 0, total: 0 };
  const ts = pts.map(p => p.ts); if (ts.filter(v => v != null).length < 3) return null;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]; if (a.ts == null || b.ts == null) continue;
    const dt = b.ts - a.ts; if (dt <= 0) continue; r.total += dt;
    const d = C.distM(a, b), dz = (b.ele ?? a.ele ?? 0) - (a.ele ?? b.ele ?? 0);
    if (!(d / dt >= .2 || Math.abs(dz) / dt >= .04)) { r.pause += dt; continue; }
    const g = dz / Math.max(d, 1);
    if (g > .04) { r.up.h += dt; r.up.m += dz; } else if (g < -.04) { r.down.h += dt; r.down.m -= dz; } else { r.flat.h += dt; r.flat.km += d / 1000; }
  }
  for (const k of ["up", "down", "flat"]) r[k].h /= 3600; r.pause /= 3600; r.total /= 3600;
  return r;
}

/* ---------- Firestore ---------- */
function jrnWatch() {
  JRN.unsub && JRN.unsub(); JRN.unsub = null; JRN.list = []; JRN.err = null;
  acctRender();
  if (!FB.user) { jrnRender(); return; }
  const { collection, query, where, onSnapshot, db } = FB.m;
  JRN.unsub = onSnapshot(query(collection(db, "journal"), where("members", "array-contains", FB.user.uid)), snap => {
    JRN.list = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
    if (typeof goalsRefresh === "function") goalsRefresh();
    if (typeof rvRefresh === "function") rvRefresh();
    applyPace(); jrnRender(); jrnBadge(); if (typeof renderTrips === "function") renderTrips();
    try { if (jrnSyncDone()) render(); } catch (err) {}
    acctRender();
  }, e => { JRN.err = e.code === "permission-denied" ? "Dagboka mangler tilgang i Firestore. Lim inn de nye reglene fra firestore.rules i Firebase-konsollen (Firestore → Regler → Publiser)." : e.message; jrnRender(); });
  jrnLoadShares();
}
async function jrnLoadShares() {
  if (!FB.user) return;
  const { collection, query, where, getDocs, db } = FB.m;
  try {
    const snap = await getDocs(query(collection(db, "shares"), where("owner", "==", FB.user.uid)));
    const now = Date.now(), list = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    JRN.shares = list.filter(s => s.exp?.toMillis() > now && s.kind !== "trip").map(s => s.kind === "promo" ? { ...s, title: "Presentasjon" } : s);
    for (const s of list.filter(s => !(s.exp?.toMillis() > now))) jrnStopShare(s, true);
    if (!JRN.open) jrnRender();
  } catch (e) {}
}

/* ---------- toppene fra dagboka krysses av i Topplista ---------- */
const foldN = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+\d+$/, "").trim();
function jrnTopVisits() { // alle toppbesøk: { n, e, lat, lon, date, id }
  const out = []; for (const e of JRN.list) for (const t of e.tops || []) out.push({ n: t.n.replace(/ \d+$/, ""), e: t.e, lat: t.lat, lon: t.lon, date: e.date, id: e.id, first: t.first });
  return out;
}
function jrnSyncDone() {
  if (!RESULT.length || !JRN.list.length) return 0;
  const v = jrnTopVisits(); let n = 0;
  for (const r of RESULT) {
    if (r.lat == null || !(r.navn || r.kilde === "api")) continue;
    const k = rowKey(r); if (NOSYNC.has(k)) continue;
    const names = [r.navn, ...(String(r.sNavn || "").split(" / "))].filter(Boolean).map(foldN);
    let best = null;
    for (const x of v) { if (x.lat == null) continue; const d = C.distM(r, x);
      if (d < 150 || (d < 1500 && names.includes(foldN(x.n)))) if (!best || x.date < best) best = x.date; }
    if (best && (DONE[k] == null || (DONE[k] && best < DONE[k]))) { DONE[k] = best; n++; }
  }
  if (n) saveDone();
  return n;
}

/* ---------- ditt tempo per aktivitet ---------- */
const nfmt = (v, d = 1) => v == null || !isFinite(v) ? "–" : (Math.round(v * 10 ** d) / 10 ** d).toLocaleString("nb-NO");
function paceSection() {
  const st = JRN.pace || jrnPaceStats(), keys = AKT_ORDER.filter(k => st[k].all);
  if (!keys.length) return "";
  return `<section class="card tsPace"><h2>Ditt tempo</h2><p class="mut" style="margin:-4px 0 10px;font-size:13px">Regnet ut fra tid i bevegelse, hver aktivitet for seg. Pausene er et eget tillegg. Fra 3 turer med tid brukes ditt tempo i planleggeren.</p>
    <div class="paceGrid">${keys.map(k => { const p = st[k], b = p.beta || stdBeta(k), mine = !!p.beta;
      const xs = p.trips.map(t => moveTime(t.km, t.up, t.down, k, "std")), ys = p.trips.map(t => t.h), mx = Math.max(1, ...xs, ...ys);
      const dots = p.trips.map((t, i) => `<circle cx="${8 + 104 * xs[i] / mx}" cy="${66 - 58 * ys[i] / mx}" r="3.5" fill="var(--acc)"><title>${esc(t.e.name)}</title></circle>`).join("");
      return `<div class="paceCard"><div class="pcHead"><span class="pcIc">${aktSvg(k)}</span><div style="flex:1;min-width:0"><b>${AKT[k].n}</b><div class="mut">${p.all} tur${p.all === 1 ? "" : "er"}${p.n !== p.all ? `, ${p.n} med tid` : ""}</div></div>
        <div class="pcFill"><b class="acc">${p.fill != null && p.n ? nfmt(p.fill, 2) + " ×" : "–"}</b><span class="mut">av standard</span></div></div>
        <div class="pcNums"><div><b>${nfmt(1 / b[0])}</b><span>km/t flatt</span></div><div><b>${nfmt(1 / b[1], 0)}</b><span>hm/t opp</span></div><div><b>${p.dn ? nfmt(p.dn, 0) : "–"}</b><span>hm/t ned (målt)</span></div><div><b>${p.pause != null ? "+" + Math.round(p.pause * 100) + " %" : "–"}</b><span>pauser</span></div></div>
        ${p.n ? `<div class="pcPlot"><svg role="img" aria-label="Hver tur: standardestimat mot faktisk tid" width="120" height="74" viewBox="0 0 120 74"><path d="M8 66 L112 8" stroke="var(--mut)" stroke-width="1.2" stroke-dasharray="4 4" opacity=".6"/>${p.fill ? `<path d="M8 66 L112 ${66 - 58 * p.fill}" stroke="var(--acc)" stroke-width="1.5" opacity=".7"/>` : ""}${dots}</svg>
          <span class="mut">${b[2] * 6000 < .5 ? "Nedover: ingen ekstra tid utover distansen." : `Nedover: +${nfmt(b[2] * 6000, 0)} min per 100 hm utover distansen.`} ${mine ? "Ditt tempo brukes i planleggeren." : `Standardtall til du har 3 turer med tid${p.n ? ` (har ${p.n})` : ""}.`} Stiplet linje = standard, prikk = én tur.</span></div>` : `<p class="mut" style="font-size:12px;margin:8px 0 0">Ingen turer med tid ennå. Standard brukes.</p>`}</div>`; }).join("")}</div></section>`;
}

/* ---------- topper og statistikk ---------- */
const EVEREST = 8849, GALDH = 2469;
function jrnTopStats(box) {
  const list = JRN.list.filter(e => JRN.year === "alle" || e.date.startsWith(JRN.year)); if (!box) return;
  box.parentElement.querySelectorAll(".jFilt, .jStats, .jShares").forEach(x => x.style.display = "none");
  if (!list.length) { box.outerHTML = `<p class="mut">Ingen turer${JRN.year !== "alle" ? ` i ${JRN.year}` : ""} ennå.</p>`; return; }
  const allV = jrnTopVisits(), inSel = new Set(list.map(e => e.id)), v = allV.filter(x => inSel.has(x.id));
  const tops = new Map();
  for (const x of allV.sort((a, b) => a.date.localeCompare(b.date))) { const k = foldN(x.n);
    const t = tops.get(k) || { n: x.n, e: x.e, n_all: 0, n_sel: 0, first: x.date, last: x.date, ids: [] };
    t.n_all++; if (inSel.has(x.id)) { t.n_sel++; t.ids.push(x.id); } t.last = x.date; if (x.e != null && (t.e == null || x.e > t.e)) t.e = x.e; tops.set(k, t); }
  const sel = [...tops.values()].filter(t => t.n_sel);
  const newIn = JRN.year === "alle" ? sel.length : sel.filter(t => t.first.startsWith(JRN.year)).length;
  const hiT = sel.filter(t => t.e != null).sort((a, b) => b.e - a.e)[0], most = sel.slice().sort((a, b) => b.n_sel - a.n_sel || (b.e || 0) - (a.e || 0))[0];
  const k1000 = sel.filter(t => (t.e || 0) >= 1000).length;
  const listTotal = RESULT.length ? RESULT.filter(r => r.navn || r.kilde === "api").length : BASETOPS.filter(b => (b.estH || 0) >= 1000).length;
  if (!RESULT.length && !BASETOPS.length && !JRN.btLoading) { JRN.btLoading = true; loadBaseTops().then(() => { if (BASETOPS.length && JRN.view === "topper" && !JRN.open) jrnRender(); }); }
  const listDone = RESULT.length ? RESULT.filter(r => (r.navn || r.kilde === "api") && DONE[rowKey(r)] != null).length : null;
  const up = list.reduce((a, e) => a + (e.act?.up || 0), 0), km = list.reduce((a, e) => a + (e.act?.km || 0), 0);
  const by = f => list.filter(e => f(e) != null).sort((a, b) => f(b) - f(a))[0];
  const lng = by(e => e.act?.km), hm = by(e => e.act?.up), mv = by(e => e.act?.moving);
  const early = list.filter(e => e.time).sort((a, b) => a.time.localeCompare(b.time))[0];
  const mon = Array(12).fill(0); list.forEach(e => mon[+e.date.slice(5, 7) - 1]++); const fm = mon.indexOf(Math.max(...mon));
  const pals = {}; list.forEach(e => { Object.entries(e.names || {}).forEach(([u, n]) => { if (u !== jrnUid()) pals[n] = (pals[n] || 0) + 1; }); (e.guests || []).forEach(n => pals[n] = (pals[n] || 0) + 1); (e.dogs || []).forEach(n => { const k = n + " (hund)"; pals[k] = (pals[k] || 0) + 1; }); });
  const pal = Object.entries(pals).sort((a, b) => b[1] - a[1])[0];
  const yrs = {}; allV.forEach(x => { const t = tops.get(foldN(x.n)); if (t.first === x.date) yrs[x.date.slice(0, 4)] = (yrs[x.date.slice(0, 4)] || 0) + 1; });
  const yk = Object.keys(yrs).sort(), ymax = Math.max(1, ...Object.values(yrs));
  const c = (lbl, big, sub, act) => `<div class="tsCard"${act ? ` data-open="${act}" role="button" tabindex="0"` : ""}><div class="mut">${lbl}</div><b>${big}</b>${sub ? `<div class="mut">${sub}</div>` : ""}</div>`;
  const nf = x => String(x).replace(".", ",");
  const sorts = { hoyde: (a, b) => (b.e || 0) - (a.e || 0), antall: (a, b) => b.n_sel - a.n_sel || (b.e || 0) - (a.e || 0), sist: (a, b) => b.last.localeCompare(a.last), navn: (a, b) => a.n.localeCompare(b.n, "nb") };
  const so = JRN.tsort || "hoyde"; sel.sort(sorts[so]);
  box.outerHTML = `<div class="tsWrap">
    <div class="tsGrid">
      ${c("Topper", sel.length, `${v.length} toppbesøk · ${newIn} ny${newIn === 1 ? "" : "e"}${JRN.year === "alle" ? "" : ` i ${JRN.year}`}`)}
      ${hiT ? c("Høyeste topp", `${fmtInt(hiT.e)} m`, esc(hiT.n), hiT.ids[hiT.ids.length - 1]) : ""}
      ${most && most.n_sel > 1 ? c("Mest besøkt", `${most.n_sel} ganger`, esc(most.n)) : ""}
      ${c("Over 1000 m", k1000, listDone != null ? `${listDone} av ${listTotal} i Topplista krysset av` : listTotal ? `av ${listTotal} i Troms` : "")}
      ${c("Høydemeter", fmtInt(up), `${nf((up / EVEREST).toFixed(1))} × Mount Everest · ${nf((up / GALDH).toFixed(1))} × Galdhøpiggen`)}
      ${c("Kilometer", fmtInt(km), `${list.length} tur${list.length > 1 ? "er" : ""} · ${nf((km / list.length).toFixed(1))} km i snitt`)}
      ${lng ? c("Lengste tur", `${fmtKm(lng.act.km)} km`, esc(lng.name), lng.id) : ""}
      ${hm ? c("Mest stigning", `${fmtInt(hm.act.up)} m`, esc(hm.name), hm.id) : ""}
      ${mv ? c("Lengst i bevegelse", fmtDur(mv.act.moving), esc(mv.name), mv.id) : ""}
      ${early ? c("Tidligste start", `kl. ${early.time}`, esc(early.name), early.id) : ""}
      ${c("Favorittmåned", MONTHS[fm], `${mon[fm]} tur${mon[fm] > 1 ? "er" : ""}`)}
      ${pal ? c("Turvenn", esc(pal[0]), `${pal[1]} tur${pal[1] > 1 ? "er" : ""} sammen`) : ""}
    </div>
    ${paceSection()}
    ${yk.length > 1 ? `<section class="card tsYears"><h2>Nye topper per år</h2><div class="tsBars">${yk.map(y => `<div><span class="tsBar" style="height:${Math.max(6, 90 * yrs[y] / ymax)}px" title="${yrs[y]} nye i ${y}"></span><b>${yrs[y]}</b><span class="mut">${y}</span></div>`).join("")}</div></section>` : ""}
    <section class="card"><div class="jRow"><h2>Toppene${JRN.year === "alle" ? "" : ` i ${JRN.year}`}</h2></div>
      <div class="seg pill tsSort" role="group" aria-label="Sorter">${[["hoyde", "Høyde"], ["antall", "Antall"], ["sist", "Sist"], ["navn", "Navn"]].map(([k, l]) => `<button data-ts="${k}" class="${so === k ? "on" : ""}">${l}</button>`).join("")}</div>
      <div class="tsList">${sel.map((t, i) => `<button class="tsRow" data-open="${t.ids[t.ids.length - 1]}"><span class="tsNo">${i + 1}</span><span class="tsName"><b>${esc(t.n)}</b><span class="mut">${t.first === t.last ? fmtDate(t.first) + " " + t.first.slice(0, 4) : `første ${fmtDate(t.first)} ${t.first.slice(0, 4)}`}</span></span>
        <span class="tsH">${t.e != null ? fmtInt(t.e) + " m" : ""}${(t.e || 0) >= 1000 ? ` <span class="tsK">1000+</span>` : ""}</span><span class="tsN">${t.n_sel > 1 ? `× ${t.n_sel}` : ""}</span></button>`).join("")}</div>
      <p class="mut" style="font-size:12px;margin:10px 0 0">Høydene er sporets høyeste punkt ved toppen, så de kan avvike noen meter fra kartet. Toppene over 1000 m krysses av i Topplista automatisk.</p></section>
  </div>`;
  const wrap = document.querySelector(".tsWrap");
  wrap.querySelectorAll("[data-ts]").forEach(b => b.onclick = () => { JRN.tsort = b.dataset.ts; jrnRender(); });
  wrap.querySelectorAll("[data-open]").forEach(b => { b.onclick = () => { JRN.back = { y: scrollY, view: JRN.view }; JRN.open = b.dataset.open; jrnRender(); scrollTo(0, 0); }; if (b.tagName !== "BUTTON") b.onkeydown = ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); b.click(); } }; });
  if (typeof topperExtras === "function") topperExtras(wrap);
  if (typeof folgeCard === "function") folgeCard(wrap);
}

/* ---------- planlagte turer som ikke er ført ---------- */
// Turen har startet: tidligere dag, eller i dag etter starttidspunktet
const tripStarted = t => { const td = todayYmd(); if (t.date < td) return true; if (t.date > td) return false; const n = new Date(); return !t.time || `${String(n.getHours()).padStart(2, "0")}:${String(n.getMinutes()).padStart(2, "0")}` >= t.time; };
const tripKey = t => t.kind === "grp" ? `grp:${t.fid}:${t.id}` : `priv:${t.id}`;
function jrnPending() {
  const today = todayYmd(), from = ymd(new Date(Date.now() - 60 * 864e5)), keys = new Set(JRN.list.map(e => e.tripKey).filter(Boolean)), skip = jrnSkipped();
  return allTrips().filter(t => tripStarted(t) && t.date >= from && !keys.has(tripKey(t)) && !skip.has(tripKey(t)) && (t.kind === "priv" || !t.joins || !Object.keys(t.joins).length || t.joins[jrnUid()])).sort((a, b) => b.date.localeCompare(a.date));
}
function jrnSkipped() { try { return new Set(JSON.parse(localStorage.getItem("troms1000-jrnskip") || "[]")); } catch (e) { return new Set(); } }
function jrnBadge() {
  const b = document.querySelector('nav.tabs button[data-tab="log"]'); if (!b) return;
  let s = b.querySelector(".badge"); const n = FB.user ? jrnPending().length : 0;
  if (!n) { s && s.remove(); return; }
  if (!s) { s = document.createElement("span"); s.className = "badge"; b.appendChild(s); }
  s.textContent = n; s.setAttribute("aria-label", `${n} tur${n > 1 ? "er" : ""} å føre`);
}
function planPts(t) {
  if (!t) return null;
  if (t.kind === "grp") { const r = FB.routes.find(x => x.id === t.fid); return r ? fbPts(r) : null; }
  const r = ROUTES.find(x => x.id === t.routeId); return r ? r.pts : null;
}

/* ---------- GPX-spor ---------- */
function parseGpx(text) {
  const xml = new DOMParser().parseFromString(text, "application/xml");
  const raw = [...xml.querySelectorAll("trkpt")].length ? [...xml.querySelectorAll("trkpt")] : [...xml.querySelectorAll("rtept")];
  const pts = raw.map(p => { const e = p.querySelector("ele"), t = p.querySelector("time");
    return { lat: +p.getAttribute("lat"), lon: +p.getAttribute("lon"), ele: e ? +e.textContent : null, t: t ? Date.parse(t.textContent) : null }; })
    .filter(p => isFinite(p.lat) && isFinite(p.lon));
  if (pts.length < 2) throw new Error("Fant ikke noe spor i fila.");
  const name = (xml.querySelector("trk > name, metadata > name") || {}).textContent || "";
  const type = (xml.querySelector("trk > type") || {}).textContent || "";
  return { pts, name: name.trim(), type: type.trim() };
}
// Tynner til ca. hvert 15. meter og regner ut lengde, stigning, tid i bevegelse
function trackStats(pts) {
  const thin = [pts[0]];
  for (const p of pts) if (C.distM(thin[thin.length - 1], p) >= 15) thin.push(p);
  if (thin[thin.length - 1] !== pts[pts.length - 1]) thin.push(pts[pts.length - 1]);
  let km = 0, up = 0, down = 0, max = null, last = null, moving = 0;
  for (let i = 0; i < thin.length; i++) {
    const p = thin[i];
    if (i) { const q = thin[i - 1], d = C.distM(q, p); km += d;
      if (p.t && q.t) { const dt = (p.t - q.t) / 1000, dz = Math.abs((p.ele ?? 0) - (q.ele ?? 0)); if (dt > 0 && (d / dt >= .2 || dz / dt >= .04)) moving += dt; } }
    if (p.ele != null && !isNaN(p.ele)) { max = max == null ? p.ele : Math.max(max, p.ele);
      if (last == null) last = p.ele; else { const d = p.ele - last; if (Math.abs(d) >= 3) { d > 0 ? up += d : down -= d; last = p.ele; } } }
  }
  const t0 = thin[0].t, t1 = thin[thin.length - 1].t;
  return { thin, km: +(km / 1000).toFixed(1), up: Math.round(up), down: Math.round(down), max: max != null ? Math.round(max) : null,
    moving: t0 && t1 ? Math.round(moving) : null, elapsed: t0 && t1 ? Math.round((t1 - t0) / 1000) : null, start: t0 ? new Date(t0) : null };
}
async function addHeights(pts) {
  if (pts.filter(p => p.ele != null && !isNaN(p.ele)).length > pts.length * .8) return;
  const z = await C.heights(pts); pts.forEach((p, i) => { const v = z[i]?.z ?? z[i]; if (v != null && !isNaN(v)) p.ele = v; });
}
// Avstand fra hvert punkt i sporet til planlagt rute
function compareTracks(act, plan) {
  if (!plan || plan.length < 2) return null;
  let maxD = 0, maxI = 0, within = 0;
  act.forEach((p, i) => {
    const k = Math.cos(p.lat * Math.PI / 180) * 111320, m = 110540; let best = 1e9;
    for (let j = 1; j < plan.length; j++) {
      const ax = (plan[j - 1].lon - p.lon) * k, ay = (plan[j - 1].lat - p.lat) * m, bx = (plan[j].lon - p.lon) * k, by = (plan[j].lat - p.lat) * m;
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
      const d = Math.hypot(ax + t * dx, ay + t * dy); if (d < best) best = d;
    }
    if (best <= 100) within++;
    if (best > maxD) { maxD = best; maxI = i; }
  });
  return { maxDev: Math.round(maxD), maxIdx: maxI, within: Math.round(100 * within / act.length) };
}

/* ---------- topper på sporet: datasettet (1000+) og alle navngitte topper i Kartverkets stedsnavn ---------- */
const PEAK_T = /^(fjell|topp|egg|tind|haug|nut)/i;
async function findTops(pts, date, skipId) {
  const before = new Set(); for (const e of JRN.list) if (e.date < date && e.id !== skipId) for (const x of e.tops || []) before.add(x.n.replace(/ \d+$/, ""));
  const near = x => { let bi = 0, bd = 1e9; pts.forEach((p, i) => { const d = C.distM(p, x); if (d < bd) { bd = d; bi = i; } }); return { bi, bd }; };
  const found = [];
  if (!BASETOPS.length) { try { await loadBaseTops(); } catch (e) {} }
  for (const x of topsOnRoute(pts)) { const { bi } = near(x); found.push({ name: x.name.replace(/ \d+$/, ""), ele: x.ele, lat: x.lat, lon: x.lon, bi, row: RESULT.find(r => r.lat != null && C.distM(r, x) < 60) }); }
  // Lokale høydepunkter på sporet (minst 15 m over nærmeste dal på begge sider) → slå opp stedsnavn rundt dem
  const z = pts.map(p => p.ele), cand = [];
  for (let i = 0; i < pts.length; i++) {
    if (z[i] == null) continue; let ok = true, dl = 0, dr = 0;
    for (let k = i - 1; k >= 0 && ok; k--) { if (z[k] == null) continue; if (z[k] > z[i]) ok = false; dl = Math.max(dl, z[i] - z[k]); if (C.distM(pts[k], pts[i]) > 1500 || dl >= 15) break; }
    for (let k = i + 1; k < pts.length && ok; k++) { if (z[k] == null) continue; if (z[k] > z[i]) ok = false; dr = Math.max(dr, z[i] - z[k]); if (C.distM(pts[k], pts[i]) > 1500 || dr >= 15) break; }
    if (ok && (dl >= 15 || i === 0) && (dr >= 15 || i === pts.length - 1) && !cand.some(c => C.distM(pts[c], pts[i]) < 250)) cand.push(i);
  }
  const hi = z.reduce((a, v, i) => v != null && (a < 0 || v > z[a]) ? i : a, -1); if (hi >= 0 && !cand.some(c => C.distM(pts[c], pts[hi]) < 250)) cand.push(hi);
  // Navnepunktet i Kartverket ligger ofte et stykke fra selve toppen (der navnet står på kartet).
  // Derfor: nærmeste topp-navn innen 700 m fra hvert høydepunkt på sporet, ett navn per høydepunkt.
  const hits = [];
  for (const i of cand.slice(0, 14)) {
    try {
      const names = (await C.nearNames(pts[i], 900)).filter(n => PEAK_T.test(n.type || "") && n.names[0]);
      const n = names.sort((a, b) => C.distM(pts[i], a.pos) - C.distM(pts[i], b.pos))[0];
      if (n && C.distM(pts[i], n.pos) <= 700) hits.push({ n, i, d: C.distM(pts[i], n.pos) });
    } catch (e) { console.warn("Stedsnavn", e); }
  }
  for (const h of hits.sort((a, b) => a.d - b.d)) {
    const nm = h.n.names[0];
    if (found.some(f => f.name === nm || C.distM(f, pts[h.i]) < 150)) continue;
    found.push({ name: nm, ele: z[h.i] ?? null, lat: pts[h.i].lat, lon: pts[h.i].lon, bi: h.i });
  }
  return found.sort((a, b) => a.bi - b.bi).map(x => {
    const dk = x.row ? rowKey(x.row) : null, first = !before.has(x.name) && !(dk && DONE[dk] && DONE[dk] < date);
    return { n: x.name, e: x.ele != null ? Math.round(x.ele) : null, lat: +(+x.lat).toFixed(5), lon: +(+x.lon).toFixed(5), t: pts[x.bi].t ? new Date(pts[x.bi].t).toTimeString().slice(0, 5) : null, first, i: x.bi };
  });
}

/* ---------- vær den dagen (Open-Meteo, gratis, uten nøkkel) og skredvarsel (Varsom) ---------- */
const WMO = c => c == null ? ["", "ukjent"] : c === 0 ? ["☀️", "klart"] : c <= 2 ? ["🌤", "lettskyet"] : c === 3 ? ["☁️", "skyet"] : c <= 48 ? ["🌫", "tåke"] : c <= 57 ? ["🌦", "yr"] : c <= 67 ? ["🌧", "regn"] : c <= 77 ? ["🌨", "snø"] : c <= 82 ? ["🌦", "regnbyger"] : c <= 86 ? ["🌨", "snøbyger"] : ["⛈", "torden"];
async function wxDay(p, date, hour) {
  const ago = (Date.now() - Date.parse(date + "T12:00")) / 864e5;
  const host = ago > 80 ? "https://archive-api.open-meteo.com/v1/archive" : "https://api.open-meteo.com/v1/forecast";
  const u = `${host}?latitude=${p.lat.toFixed(4)}&longitude=${p.lon.toFixed(4)}${p.ele != null ? `&elevation=${Math.round(p.ele)}` : ""}&start_date=${date}&end_date=${date}`
    + `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,wind_speed_10m_max&hourly=temperature_2m,wind_speed_10m,weather_code&wind_speed_unit=ms&timezone=Europe%2FOslo`;
  const r = await fetch(u); if (!r.ok) throw new Error("Open-Meteo svarte " + r.status);
  const d = await r.json(), h = Math.max(0, Math.min(23, hour ?? 12));
  const n = v => v == null ? null : Math.round(v);
  return { code: d.daily?.weather_code?.[0] ?? null, tmax: n(d.daily?.temperature_2m_max?.[0]), tmin: n(d.daily?.temperature_2m_min?.[0]), mm: d.daily?.precipitation_sum?.[0] ?? null, wmax: n(d.daily?.wind_speed_10m_max?.[0]),
    t: n(d.hourly?.temperature_2m?.[h]), w: n(d.hourly?.wind_speed_10m?.[h]), hcode: d.hourly?.weather_code?.[h] ?? null, h };
}

/* ---------- bilder ---------- */
// Når bildet ble tatt: DateTimeOriginal fra EXIF i JPEG (canvas fjerner EXIF, så det må leses fra fila først)
// Leser EXIF fra JPEG: når bildet ble tatt, GPS-posisjon, høyde og kompassretning (GPSImgDirection)
async function exifMeta(file) {
  const out = { taken: null, lat: null, lon: null, alt: null, dir: null };
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) !== 0xFFD8) throw 0;
    let o = 2;
    while (o + 4 < v.byteLength) {
      const m = v.getUint16(o), len = v.getUint16(o + 2);
      if (m === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {
        const t = o + 10, le = v.getUint16(t) === 0x4949, u16 = x => v.getUint16(t + x, le), u32 = x => v.getUint32(t + x, le);
        const find = (ifd, tag) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return e; } return null; };
        const str = (e, n) => { const cnt = u32(e + 4), off = cnt <= 4 ? e + 8 : u32(e + 8); let r = ""; for (let i = 0; i < Math.min(n, cnt); i++) { const c = v.getUint8(t + off + i); if (!c) break; r += String.fromCharCode(c); } return r; };
        const rat = (e, k = 0) => { const off = u32(e + 8) + k * 8, d = u32(off + 4); return d ? u32(off) / d : null; };
        const dms = e => { const a = rat(e, 0), b = rat(e, 1), c = rat(e, 2); return a == null ? null : a + (b || 0) / 60 + (c || 0) / 3600; };
        const ifd0 = u32(4), ex = find(ifd0, 0x8769);
        let e = ex != null ? find(u32(ex + 8), 0x9003) || find(u32(ex + 8), 0x9004) : null;
        if (e == null) e = find(ifd0, 0x0132);
        if (e != null) { const d = str(e, 19).replace(/^(\d{4}):(\d{2}):(\d{2}) /, "$1-$2-$3T"); if (!isNaN(Date.parse(d))) out.taken = d; }
        const g = find(ifd0, 0x8825);
        if (g != null) { const gi = u32(g + 8), la = find(gi, 2), lo = find(gi, 4), laR = find(gi, 1), loR = find(gi, 3), al = find(gi, 6), di = find(gi, 0x11);
          if (la != null && lo != null) { let a = dms(la), b = dms(lo); if (laR != null && str(laR, 1) === "S") a = -a; if (loR != null && str(loR, 1) === "W") b = -b;
            if (a != null && b != null && Math.abs(a) <= 90 && Math.abs(b) <= 180 && (a || b)) { out.lat = +a.toFixed(6); out.lon = +b.toFixed(6); } }
          if (al != null) { const x = rat(al); if (x != null) out.alt = Math.round(x); }
          if (di != null) { const x = rat(di); if (x != null && x >= 0 && x <= 360) out.dir = Math.round(x) % 360; } }
        break;
      }
      if ((m & 0xFF00) !== 0xFF00) break;
      o += 2 + len;
    }
  } catch (e) {}
  if (!out.taken && file.lastModified) out.taken = new Date(file.lastModified - new Date(file.lastModified).getTimezoneOffset() * 6e4).toISOString().slice(0, 19);
  return out;
}
const takenAt = async file => (await exifMeta(file)).taken;
// Klokkeslett bildet ble tatt (med dato hvis det er en annen dag enn turen)
const takenLbl = (p, date) => { const t = p.taken; if (!t || t.length < 16) return ""; const hm = t.slice(11, 16); return date && t.slice(0, 10) !== date ? `${fmtDate(t.slice(0, 10))} kl. ${hm}` : `kl. ${hm}`; };
const byTaken = (a, b) => (a.taken || a.at || "").localeCompare(b.taken || b.at || "") || (a.at || "").localeCompare(b.at || "");
// Sorterer valgte filer etter når de ble tatt, før opplasting
async function sortFiles(files) { const w = await Promise.all(files.map(async f => { const m = await exifMeta(f); return { f, t: m.taken, m }; })); return w.sort((a, b) => (a.t || "").localeCompare(b.t || "")); }
function loadImg(file) { return new Promise((res, rej) => { const u = URL.createObjectURL(file), i = new Image(); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = () => rej(new Error("Kunne ikke lese bildet " + file.name)); i.src = u; }); }
function shrink(img, max, q, type = "image/jpeg", keepCanvas = false) {
  const s = Math.min(1, max / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
  const c = document.createElement("canvas"); c.width = Math.round((img.naturalWidth || img.width) * s); c.height = Math.round((img.naturalHeight || img.height) * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  const out = { url: c.toDataURL(type, q), canvas: c, w: c.width, h: c.height };
  if (!keepCanvas) { c.width = c.height = 0; out.canvas = null; }   // iOS Safari har lite minne til canvas
  return out;
}
// Komprimert versjon til Firestore: maks ca. 250 KB
function fsVersion(img) { let q = .72, r; for (let dim of [1280, 1100, 900]) { for (q = .72; q >= .5; q -= .08) { r = shrink(img, dim, q); if (r.url.length < 340000) return r; } } return r; }
async function storageMod() {
  if (!FB.st) { const s = await import(FBU + "firebase-storage.js"); FB.st = { ...s, storage: s.getStorage(FB.app) }; }
  return FB.st;
}
async function photoAdd(jid, file, cap, taken, meta) {
  const { doc, setDoc, collection, db } = FB.m, img = await loadImg(file), ref = doc(collection(db, "journal", jid, "photos"));
  if (!meta) { meta = await exifMeta(file); if (taken === undefined) taken = meta.taken; }
  const thumb = shrink(img, 360, .62), data = { t: thumb.url, by: jrnUid(), at: new Date().toISOString(), taken: taken || null, cap: cap || "", store: jrnStore(),
    ...(meta.lat != null ? { lat: meta.lat, lon: meta.lon } : {}), ...(meta.alt != null ? { alt: meta.alt } : {}), ...(meta.dir != null ? { dir: meta.dir } : {}) };
  if (data.store === "storage") {
    const st = await storageMod(), big = shrink(img, 2400, .86, "image/jpeg", true), blob = await new Promise(r => big.canvas.toBlob(r, "image/jpeg", .86)); big.canvas.width = big.canvas.height = 0;
    const path = `journal/${jid}/${ref.id}.jpg`; await st.uploadBytes(st.ref(st.storage, path), blob, { contentType: "image/jpeg" });
    Object.assign(data, { path, w: big.w, h: big.h });
  } else { const v = fsVersion(img); Object.assign(data, { d: v.url, w: v.w, h: v.h }); }
  await setDoc(ref, data);
  return { id: ref.id, thumb: thumb.url, bytes: (data.d || "").length * .75 + thumb.url.length * .75 };
}
/* Opplasting i bakgrunnen: to om gangen, tidsavbrudd per bilde, fremdrift og «prøv igjen» */
const UP = { jobs: [], wake: null };
function upToast() {
  if (typeof fbRecover === "function" && UP.jobs.some(j => j.fail.some(f => /terminated/i.test(f.err || "")))) fbRecover();
  let el = $("upToast"); const act = UP.jobs.filter(j => !j.hidden);
  if (!act.length) { el && el.remove(); return; }
  if (!el) { el = document.createElement("div"); el.id = "upToast"; el.setAttribute("role", "status"); document.body.appendChild(el); el.onclick = upAction; }
  el.innerHTML = act.map(j => { const n = j.ok.length + j.fail.length, pct = Math.round(100 * n / j.total), avg = j.ok.length ? j.ms / j.ok.length / 1000 : null, kb = j.ok.length ? j.bytes / j.ok.length / 1024 : null;
    const doneAll = n === j.total;
    return `<div class="upJob" data-job="${j.id}"><div class="jRow"><b>${doneAll ? (j.fail.length ? `${j.ok.length} av ${j.total} bilder lastet opp` : `✓ ${j.total} bilde${j.total > 1 ? "r" : ""} lastet opp`) : `Laster opp bilder ${n} av ${j.total}`}</b><span class="mut">${esc(j.name)}</span></div>
      <div class="upBar"><i style="width:${pct}%"></i></div>
      <div class="mut">${avg ? `≈ ${avg.toFixed(1).replace(".", ",")} s og ${Math.round(kb)} KB per bilde` : "Komprimerer første bilde …"}${!doneAll && avg ? ` · ca. ${Math.max(1, Math.round(avg * (j.total - n) / 2 / 60))} min igjen` : ""}${!doneAll ? " · hold skjermen på" : ""}</div>
      ${j.fail.length ? `<div class="upErr">${j.fail.length} feilet: ${j.fail.some(f => /terminated/i.test(f.err || "")) ? "Appen mistet kontakten med lagringen og lastes på nytt. Velg bildene igjen etterpå." : esc([...new Set(j.fail.map(f => f.err))].join("; "))}</div>` : ""}
      ${doneAll ? `<div class="chips" style="margin-top:6px">${j.fail.length ? `<button data-up="retry">Prøv ${j.fail.length > 1 ? `de ${j.fail.length}` : "det"} igjen</button>` : ""}<button class="sec" data-up="hide">Lukk</button></div>` : ""}</div>`; }).join("");
}
function upAction(ev) {
  const b = ev.target.closest("[data-up]"); if (!b) return;
  const j = UP.jobs.find(x => x.id === b.closest("[data-job]").dataset.job); if (!j) return;
  if (b.dataset.up === "hide") { j.hidden = true; UP.jobs = UP.jobs.filter(x => x !== j); upToast(); }
  if (b.dataset.up === "retry") { const f = j.fail.map(x => x.file); UP.jobs = UP.jobs.filter(x => x !== j); jrnUpload(j.jid, f, j.name); }
}
const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what)), ms))]);
async function jrnUpload(jid, files, name) {
  if (typeof fbDead === "function" && fbDead()) { alert("Appen mistet kontakten med lagringen og lastes på nytt. Velg bildene igjen etterpå."); fbRecover(); return; }
  const job = { id: randTok(8), jid, name, total: files.length, ok: [], fail: [], ms: 0, bytes: 0 }; UP.jobs.push(job); upToast();
  try { UP.wake = UP.wake || await navigator.wakeLock?.request("screen"); } catch (e) {}
  const { doc, updateDoc, getDoc, db, arrayUnion } = FB.m, queue = files.slice(); let pending = [];
  const flush = async () => { if (!pending.length) return; const ids = pending; pending = [];
    try { const cur = (await getDoc(doc(db, "journal", jid))).data() || {}, first = job.ok.find(o => o.id === ids[0]);
      await updateDoc(doc(db, "journal", jid), { photos: arrayUnion(...ids), ...(cur.cover ? {} : { cover: ids[0], thumb: first?.thumb || null }), updatedAt: new Date().toISOString() });
      JRN.photos.delete(jid); } catch (e) { console.warn("Kunne ikke oppdatere turen", e); pending.unshift(...ids); } };
  const worker = async () => { while (queue.length) { const it = queue.shift(), t0 = performance.now();
    try { const r = await withTimeout(photoAdd(jid, it.f, "", it.t, it.m), 120000, "tidsavbrudd etter 2 min");
      job.ok.push({ id: r.id, thumb: r.thumb }); job.ms += performance.now() - t0; job.bytes += r.bytes; pending.push(r.id);
      if (pending.length >= 5) await flush(); }
    catch (e) { job.fail.push({ file: it, err: e.code === "permission-denied" ? "mangler tilgang" : e.message || String(e) }); }
    upToast(); } };
  await Promise.all([worker(), worker()]); await flush(); upToast();
  if (!UP.jobs.some(j => j.ok.length + j.fail.length < j.total)) { try { await UP.wake?.release(); } catch (e) {} UP.wake = null; }
  if (!job.fail.length) setTimeout(() => { if (UP.jobs.includes(job)) { UP.jobs = UP.jobs.filter(x => x !== job); upToast(); } }, 8000);
}
document.addEventListener("visibilitychange", async () => { if (document.visibilityState === "visible" && UP.jobs.some(j => j.ok.length + j.fail.length < j.total)) { try { UP.wake = await navigator.wakeLock?.request("screen"); } catch (e) {} } });
async function photoUrl(p) {
  if (p.d) return p.d;
  if (p.path) { try { const st = await storageMod(); return await st.getDownloadURL(st.ref(st.storage, p.path)); } catch (e) { return p.t; } }
  return p.t;
}
async function jrnPhotos(jid) {
  if (JRN.photos.has(jid)) return JRN.photos.get(jid);
  const { collection, getDocs, db } = FB.m, snap = await getDocs(collection(db, "journal", jid, "photos"));
  const list = snap.docs.map(d => ({ id: d.id, ...d.data() })).sort(byTaken);
  JRN.photos.set(jid, list); return list;
}

/* ---------- føre en tur ---------- */
let DONECTX = null;
function openDone(t) {
  if (!FB.user) { if (typeof needAuth === "function") needAuth("Logg inn for å føre turen", "Turen lagres i dagboka di, med spor, bilder og hvem som var med."); else alert("Logg inn for å bruke dagboka."); return; }
  DONECTX = { trip: t || null, gpx: null, files: [] };
  const plan = planPts(t);
  $("doneT").textContent = t ? "Gikk dere turen?" : "Legg inn tur";
  $("doneWhere").textContent = t ? `${t.name} · planlagt ${fmtDate(t.date)}` : "Fra en GPX-fil, eller fra en lagret rute du har gått";
  $("doneName").value = t?.name || ""; $("doneDate").value = t?.date || todayYmd(); $("doneTime").value = t?.time || "09:00";
  $("doneRouteRow").hidden = !!t;
  $("doneRoute").innerHTML = `<option value="">Ingen planlagt rute</option>` + ROUTES.map(r => `<option value="p:${r.id}">Privat: ${esc(r.name)}</option>`).join("") + FB.routes.map(r => `<option value="g:${r.id}">Gruppe: ${esc(r.name)}</option>`).join("");
  $("donePlan").disabled = !plan; $("donePlanLbl").classList.toggle("mut", !plan);
  document.querySelector('input[name=doneSrc][value=gpx]').checked = true;
  $("doneGpxInfo").textContent = "Velg GPX-fila fra klokka eller appen du brukte.";
  // Hvem var med: medlemmer i gruppa (for gruppetur) eller fra alle gruppene dine
  const people = new Map(), gs = t?.kind === "grp" ? rtGroups(t.fid).map(id => FB.groups.find(x => x.id === id)).filter(Boolean) : [];
  for (const gr of gs.length ? gs : FB.groups) for (const [u, n] of Object.entries(gr.names || {})) if (u !== jrnUid()) people.set(u, n);
  const viaLink = t?.share && typeof tinvUsers === "function" ? tinvUsers(t.share).filter(([u]) => u !== jrnUid()) : [];   // meldt på via lenke med konto
  for (const [u, n] of viaLink) people.set(u, n);
  $("donePeople").innerHTML = people.size ? [...people].map(([u, n]) => `<label class="chk"><input type="checkbox" value="${u}" data-n="${esc(n)}" ${t?.joins?.[u] || viaLink.some(x => x[0] === u) ? "checked" : ""}> ${esc(n)}</label>`).join("") : `<span class="mut">Ingen fra turgruppene dine ennå. Skriv inn navn under.</span>`;
  if (typeof guestsUi === "function") { guestsUi($("donePeople"), t?.share && typeof tinvNames === "function" ? tinvNames(t.share) : []); guestsUi($("donePeople"), [], "dogs"); }
  $("doneText").value = ""; $("donePhotos").value = ""; $("donePhotoInfo").textContent = ""; $("doneMsg").textContent = "";
  $("doneSave").disabled = false; $("doneDlg").showModal();
}
// Lager selve dagbokoppføringen fra et spor: lengde, høyder, topper, vær og skredvarsel
async function buildEntry({ rawPts, plan = null, src = "gpx", trip = null, name, date, time, people = [], text = "", msg = () => {}, akt = null, gtype = "" }) {
  if (!BASETOPS.length) await loadBaseTops();
  let st = trackStats(rawPts);
  if (st.up === 0 || st.max == null) { msg("Henter høyder …"); await addHeights(st.thin); st = { ...trackStats(st.thin), moving: st.moving, elapsed: st.elapsed, start: st.start }; }
  const pts = st.thin; date = date || (st.start ? ymd(st.start) : todayYmd()); time = time || (st.start ? st.start.toTimeString().slice(0, 5) : "09:00");
  const t0 = pts[0].t;
  const cmp = src === "gpx" ? compareTracks(pts, plan) : (plan ? { maxDev: 0, maxIdx: 0, within: 100 } : null);
  msg("Finner toppene på sporet …");
  const tops = await findTops(pts, date);
  msg("Henter været den dagen …");
  const hi = pts.reduce((a, p) => (p.ele ?? -1e9) > (a.ele ?? -1e9) ? p : a, pts[0]), hour = +time.slice(0, 2);
  akt = akt || trip?.akt || guessAkt({ type: gtype, name, km: st.km, moving: st.moving, up: st.up, down: st.down, date });
  const topHour = hi.t ? new Date(hi.t).getHours() : Math.min(23, hour + Math.round((st.moving || walkTime(st.km * 1000, st.up, akt) * 3600) / 7200));
  const [w1, w2, av] = await Promise.all([wxDay(pts[0], date, hour).catch(() => null), wxDay({ lat: hi.lat, lon: hi.lon, ele: hi.ele }, date, topHour).catch(() => null),
    inAvSeason(date) ? avalanche({ lat: hi.lat, lon: hi.lon }, date).catch(() => null) : null]);
  const me = jrnUid(), meName = FB.user.displayName || FB.user.email;
  const names = { [me]: meName }; people.forEach(x => names[x.uid] = x.name);
  const entry = {
    owner: me, ownerName: meName, members: [me, ...people.map(x => x.uid)], names,
    name: name || "Tur", date, time, akt, season: trip?.season || (+date.slice(5, 7) >= 11 || +date.slice(5, 7) <= 4 ? "vinter" : "sommer"),
    gid: trip?.kind === "grp" ? (rtGroups(trip.fid)[0] || null) : null, tripKey: trip ? tripKey(trip) : null, src,
    plan: plan ? { p: encPoly(plan), km: +(trackLen(plan) / 1000).toFixed(1), est: Math.round(walkTime(trackLen(plan), trip?.up ?? st.up, akt) * 60) } : null,
    act: { t0: t0 || null, p: encPoly(pts), e: pts.map(p => p.ele != null ? Math.round(p.ele) : -9999), ts: t0 ? pts.map(p => p.t ? Math.round((p.t - t0) / 1000) : -1) : [], km: st.km, up: st.up, down: st.down, max: st.max, moving: st.moving, elapsed: st.elapsed },
    cmp, tops, wx: { start: w1, top: w2 ? { ...w2, name: tops.slice().sort((a, b) => (b.e || 0) - (a.e || 0))[0]?.n || "", ele: hi.ele != null ? Math.round(hi.ele) : null } : null },
    aval: av ? { lvl: +av.DangerLevel || 0, region: av.RegionName || "" } : null,
    text, photos: [], cover: null, thumb: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  return { entry, st };
}
async function jrnSaveDone(ev) {
  ev.preventDefault();
  const t = DONECTX.trip, src = document.querySelector("input[name=doneSrc]:checked").value, msg = s => $("doneMsg").textContent = s;
  let plan = planPts(t);
  if (!t && $("doneRoute").value) { const [k, id] = $("doneRoute").value.split(":"); plan = k === "p" ? ROUTES.find(r => r.id === id)?.pts : fbPts(FB.routes.find(r => r.id === id) || {}); }
  if (src === "gpx" && !DONECTX.gpx) { msg("Velg en GPX-fil, eller velg «Vi fulgte planen»."); return; }
  if (src === "plan" && !plan) { msg("Turen har ingen planlagt rute å bruke."); return; }
  $("doneSave").disabled = true;
  try {
    msg("Regner ut sporet …");
    const rawPts = src === "gpx" ? DONECTX.gpx.pts : plan.map(p => ({ lat: p.lat, lon: p.lon, ele: p.ele ?? null, t: null }));
    const people = [...$("donePeople").querySelectorAll("input:checked")].map(i => ({ uid: i.value, name: i.dataset.n }));
    const { entry, st } = await buildEntry({ rawPts, plan, src, trip: t, name: $("doneName").value.trim() || DONECTX.gpx?.name || "Tur", date: $("doneDate").value, time: $("doneTime").value, people, text: $("doneText").value.trim(), msg, gtype: DONECTX.gpx?.type || "" });
    if (typeof guestsGet === "function") { const g = guestsGet($("donePeople")), dg = guestsGet($("donePeople"), "dogs"); if (g.length) entry.guests = g; if (dg.length) entry.dogs = dg; }
    msg("Lagrer …");
    const { doc, setDoc, collection, db } = FB.m;
    let ref = t?.kind === "grp" ? doc(db, "journal", `g_${t.fid}_${t.id}`) : doc(collection(db, "journal"));
    try { await setDoc(ref, entry); } catch (e) { if (t?.kind !== "grp") throw e; ref = doc(collection(db, "journal")); await setDoc(ref, entry); }
    const raw = [...$("donePhotos").files];
    if (raw.length) { msg("Sorterer bildene …"); jrnUpload(ref.id, await sortFiles(raw), entry.name); }
    if (t && typeof safeTripLogged === "function") safeTripLogged(tripKey(t));
    if (entry.gid && entry.members.length > 1) ntfySend(entry.gid, `📔 ${entry.name} er ført i dagboka`, `${entry.ownerName} førte turen ${fmtDate(entry.date)}: ${fmtKm(st.km)} km, ↑ ${fmtInt(st.up)} m.`, location.origin + location.pathname);
    $("doneDlg").close(); JRN.open = ref.id; showTab("log");
  } catch (e) { msg("Noe gikk galt: " + e.message); $("doneSave").disabled = false; }
}

/* ---------- import av mange GPX-filer, med sjekk for duplikater ---------- */
const IMP = { items: [], i: 0, all: null, allNoTop: null, saved: 0, skipped: 0, bad: 0, busy: false };
const decim = (pts, n) => pts.length <= n ? pts : pts.filter((p, i) => i % Math.ceil(pts.length / n) === 0 || i === pts.length - 1);
function startOf(e) { if (e.act?.t0) return e.act.t0; if (e.date && e.time) { const t = Date.parse(`${e.date}T${e.time}`); return isNaN(t) ? null : t; } return null; }
function dupCheck(it, others) {
  // others: [{ kind: "jrn"|"fil", date, start, pts, label, ref }]
  let best = null;
  for (const o of others) {
    if (o.date !== it.date) continue;
    const dt = it.start != null && o.start != null ? Math.abs(it.start - o.start) / 6e4 : null;
    let ov = null; const why = [];
    if (dt != null && dt <= 15) why.push(`start ${Math.round(dt)} min fra hverandre`);
    if (o.pts && o.pts.length > 1) { ov = compareTracks(decim(it.st.thin, 250), decim(o.pts, 400))?.within ?? 0; if (ov >= 80) why.push(`${ov} % av sporet overlapper`); }
    if (why.length && (!best || (ov ?? 0) > (best.ov ?? 0))) best = { o, ov, dt, reason: "Samme dato, " + why.join(", ") + "." };
  }
  return best;
}
async function impPick(files) {
  if (!FB.user) { if (typeof needAuth === "function") needAuth("Logg inn for å bruke dagboka", "Dagboka lagres på kontoen din, så du har turene på alle enheter."); else alert("Logg inn for å bruke dagboka."); return; }
  Object.assign(IMP, { items: [], i: 0, all: null, allNoTop: null, saved: 0, skipped: 0, bad: 0, busy: false, phase: "list" });
  $("impDlg").showModal(); $("impBody").innerHTML = `<p class="mut">Leser ${files.length} filer …</p>`;
  const jr = JRN.list.map(e => ({ kind: "jrn", date: e.date, start: startOf(e), pts: e.act?.p ? decPoly(e.act.p) : null, label: e.name, ref: e }));
  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name, "nb", { numeric: true }));
  for (const f of sorted) {
    const it = { file: f, fname: f.name.replace(/\.gpx$/i, ""), status: "ny" };
    try {
      const g = parseGpx(await f.text()); it.gpx = g; it.st = trackStats(g.pts);
      if (it.st.thin.length < 3 || it.st.km < .1) throw new Error("for kort spor");
      it.name = g.name || it.fname;
      it.start = it.st.start ? it.st.start.getTime() : null;
      it.date = it.st.start ? ymd(it.st.start) : ymd(new Date(f.lastModified || Date.now()));
      it.time = it.st.start ? it.st.start.toTimeString().slice(0, 5) : "";
      it.akt = guessAkt({ type: g.type, name: it.name, km: it.st.km, moving: it.st.moving, up: it.st.up, down: it.st.down, date: it.date });
      const prev = IMP.items.filter(x => x.status !== "feil").map(x => ({ kind: "fil", date: x.date, start: x.start, pts: x.st.thin, label: x.file.name, ref: x }));
      const d = dupCheck(it, jr) || dupCheck(it, prev);
      if (d) { it.status = d.o.kind === "jrn" ? "dup" : "dupfil"; it.dup = d; }
    } catch (e) { it.status = "feil"; it.err = /spor/.test(e.message) ? "Ingen spor" : e.message; }
    IMP.items.push(it);
  }
  impRender();
}
const impPill = it => it.status === "ny" ? `<span class="iP ok">Ny</span>` : it.status === "dup" ? `<span class="iP warn">Mulig duplikat</span>` : it.status === "dupfil" ? `<span class="iP warn">Duplikat i utvalget</span>` : `<span class="iP bad">${esc(it.err || "Feil")}</span>`;
const impMeta = it => it.st ? `${fmtDate(it.date)} ${it.date.slice(0, 4)}${it.time ? " kl. " + it.time : ""} · ${fmtKm(it.st.km)} km${it.st.up ? ` · ↑ ${fmtInt(it.st.up)} m` : ""}` : "";
function impRender() {
  const el = $("impBody"), its = IMP.items, n = s => its.filter(x => x.status === s).length;
  if (IMP.phase === "list") {
    el.innerHTML = `<div class="impHead"><div><div class="mut">Importer GPX-filer</div><h2>${its.length} fil${its.length > 1 ? "er" : ""} lest</h2></div></div>
      <div class="chips" style="margin:10px 0 4px">${n("ny") ? `<span class="iP ok">${n("ny")} ny${n("ny") > 1 ? "e" : ""}</span>` : ""}${n("dup") + n("dupfil") ? `<span class="iP warn">${n("dup") + n("dupfil")} mulig${n("dup") + n("dupfil") > 1 ? "e" : ""} duplikat${n("dup") + n("dupfil") > 1 ? "er" : ""}</span>` : ""}${n("feil") ? `<span class="iP bad">${n("feil")} uten spor</span>` : ""}</div>
      <div class="impList">${its.map(it => `<div class="impRow">${it.st ? trackSvg(it.st.thin, 44, 44) : `<span class="impNo"></span>`}<div class="impTxt"><div class="jRow"><b>${esc(it.file.name)}</b>${impPill(it)}</div>
        <div class="mut">${impMeta(it)}</div>${it.st ? `<label class="impAkt">Aktivitet <select data-ia="${its.indexOf(it)}">${AKT_ORDER.map(k => `<option value="${k}" ${k === it.akt ? "selected" : ""}>${AKT[k].n}</option>`).join("")}</select></label>` : ""}${it.dup ? `<div class="impWhy">${it.status === "dup" ? `Ligner «${esc(it.dup.o.label)}» i dagboka` : `Samme som «${esc(it.dup.o.label)}»`}</div>` : ""}</div></div>`).join("")}</div>
      <p class="mut" style="font-size:12px">Duplikat = samme dato og start innen 15 min, eller sporene overlapper mer enn 80 %. Hver tur får topper, vær og skredvarsel som vanlig.</p>
      <div class="chips"><button id="impGo" ${n("ny") + n("dup") + n("dupfil") ? "" : "disabled"}>Gå gjennom og lagre</button><button class="sec" id="impCancel">Avbryt</button></div>`;
    el.querySelectorAll("[data-ia]").forEach(sl => sl.onchange = () => { its[+sl.dataset.ia].akt = sl.value; });
    $("impGo").onclick = () => { IMP.phase = "run"; impNext(); };
    $("impCancel").onclick = () => $("impDlg").close();
    return;
  }
  if (IMP.phase === "done") {
    el.innerHTML = `<div class="impHead"><h2>Importen er ferdig</h2></div>
      <div class="impSum"><div><b class="acc">${IMP.saved}</b><span>lagret</span></div><div><b>${IMP.skipped}</b><span>forkastet</span></div><div><b style="color:var(--bad)">${IMP.bad}</b><span>hoppet over</span></div></div>
      <div class="impList">${its.map(it => `<div class="impRow"><span class="impNo ${it.res || ""}" aria-hidden="true">${it.res === "saved" ? "✓" : it.res === "err" || it.status === "feil" ? "!" : "–"}</span><div class="impTxt"><b>${esc(it.name || it.file.name)}</b>
        <div class="mut">${it.res === "saved" ? `Lagret${it.tops ? ` · ${it.tops} topp${it.tops > 1 ? "er" : ""}${it.newTops ? `, ${it.newTops} ny${it.newTops > 1 ? "e" : ""}` : ""}` : ""}` : it.res === "skip" ? (it.why === "ingen topper" ? "Forkastet – ingen topper" : "Forkastet – duplikat") : it.res === "err" ? "Feilet: " + esc(it.err || "") : "Hoppet over – " + esc(it.err || "ingen spor")}</div></div></div>`).join("")}</div>
      <p class="mut" style="font-size:12px">Topper over 1000 m krysses av i Topplista. Navn, tekst, hvem som var med og bilder kan du legge til på hver tur etterpå.</p>
      <div class="chips"><button id="impClose">Til dagboka</button></div>`;
    $("impClose").onclick = () => { $("impDlg").close(); JRN.view = "turer"; JRN.year = "alle"; showTab("log"); };
  }
}
function impProg(label) {
  const its = IMP.items, k = IMP.i;
  return `<div class="impProg"><div class="jRow"><span class="mut">Fil ${Math.min(k + 1, its.length)} av ${its.length}</span><span class="mut">${IMP.saved} lagret · ${IMP.skipped} forkastet</span></div><div class="upBar"><i style="width:${Math.round(100 * k / its.length)}%"></i></div></div>${label ? `<p class="mut">${label}</p>` : ""}`;
}
async function impNext() {
  const its = IMP.items;
  while (IMP.i < its.length) {
    const it = its[IMP.i];
    if (it.status === "feil") { IMP.bad++; IMP.i++; continue; }
    // filer som var duplikat av en fil som ble forkastet, regnes som nye
    if (it.status === "dupfil" && it.dup.o.ref.res === "skip") { it.status = "ny"; it.dup = null; }
    if ((it.status === "dup" || it.status === "dupfil") && !it.decided) {
      if (IMP.all) { it.decided = IMP.all; } else { impAsk(it); return; }
    }
    if (it.decided === "skip") { it.res = "skip"; IMP.skipped++; IMP.i++; continue; }
    $("impBody").innerHTML = impProg(`Lagrer «${esc(it.name)}» …`) + `<p class="mut" id="impMsg"></p>`;
    try {
      if (!it.entry) it.entry = (await buildEntry({ rawPts: it.gpx.pts, src: "gpx", name: it.name, date: it.date, time: it.time, akt: it.akt, msg: s => { const m = $("impMsg"); if (m) m.textContent = s; } })).entry;
      const entry = it.entry;
      // Turer uten kjente topper: spør om de skal forkastes
      if (!entry.tops.length && !it.noTop) {
        if (IMP.allNoTop) it.noTop = IMP.allNoTop; else { impAskNoTop(it); return; }
      }
      if (it.noTop === "skip") { it.res = "skip"; it.why = "ingen topper"; IMP.skipped++; IMP.i++; continue; }
      const { doc, setDoc, collection, db } = FB.m, ref = doc(collection(db, "journal"));
      await setDoc(ref, entry);
      if (!JRN.list.some(x => x.id === ref.id)) JRN.list.push({ id: ref.id, ...entry }); // så neste fil kan bruke «første gang» riktig
      it.res = "saved"; it.tops = entry.tops.length; it.newTops = entry.tops.filter(t => t.first).length; IMP.saved++;
    } catch (e) { it.res = "err"; it.err = e.message; IMP.bad++; }
    IMP.i++;
  }
  IMP.phase = "done"; impRender();
}
function impAskNoTop(it) {
  const e = it.entry, rest = IMP.items.slice(IMP.i + 1).filter(x => x.status !== "feil" && x.decided !== "skip").length;
  $("impBody").innerHTML = impProg() + `<h2 class="impQ">«${esc(e.name)}» har ingen topper – forkast?</h2>
    <div class="impWhy">Fant ingen navngitte topper på sporet. Det kan være en tur i lavlandet, en skitur i løypa eller en fil som ikke hører hjemme i dagboka.</div>
    <div class="impMap" id="impMap"></div>
    <table class="jCmp impCmp"><tbody>
      <tr><td>Fil</td><td>${esc(it.file.name)}</td></tr>
      <tr><td>Dato</td><td>${fmtDate(e.date)} ${e.date.slice(0, 4)}${e.time ? " kl. " + e.time : ""}</td></tr>
      <tr><td>Lengde</td><td>${fmtKm(e.act.km)} km · ↑ ${fmtInt(e.act.up)} m · høyeste ${fmtInt(e.act.max)} moh</td></tr>
    </tbody></table>
    ${rest ? `<label class="impAll"><input type="checkbox" id="impAll"> Gjør det samme for resten av turene uten topper</label>` : ""}
    <div class="impBtns"><button class="sec" id="impKeep">Lagre likevel</button><button id="impSkip">Forkast</button></div>`;
  const decide = v => { it.noTop = v; if ($("impAll")?.checked) IMP.allNoTop = v; impNext(); };
  $("impKeep").onclick = () => decide("keep"); $("impSkip").onclick = () => decide("skip"); $("impSkip").focus();
  impMapDraw(null, it.st.thin);
}
async function impMapDraw(op, ip) {
  try { await loadLeaflet(); const m = L.map("impMap", { zoomControl: false, attributionControl: false, scrollWheelZoom: false });
    L.tileLayer("https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", { maxZoom: 17 }).addTo(m);
    const a = op && op.length > 1 ? L.polyline(op.map(q => [q.lat, q.lon]), { color: "#2F6FEB", weight: 6, opacity: .75 }).addTo(m) : null;
    const b = L.polyline(ip.map(q => [q.lat, q.lon]), a ? { color: "#E4572E", weight: 3, dashArray: "7 6" } : { color: "#E4572E", weight: 4 }).addTo(m);
    m.fitBounds((a || b).getBounds(), { padding: [14, 14] }); setTimeout(() => m.invalidateSize(), 50);
  } catch (err) { $("impMap").innerHTML = trackSvg(ip, 320, 180); }
}
function impAsk(it) {
  const o = it.dup.o, e = o.kind === "jrn" ? o.ref : null, op = o.pts || [], ip = it.st.thin;
  const restDup = IMP.items.slice(IMP.i + 1).filter(x => x.status === "dup" || x.status === "dupfil").length;
  $("impBody").innerHTML = impProg() + `<h2 class="impQ">Dette er et duplikat av «${esc(o.label)}» – forkast?</h2>
    <div class="impWhy">${esc(it.dup.reason)}</div>
    <div class="impMap" id="impMap"></div>
    <div class="jLeg"><span><i class="lp" style="border-top:4px solid #2F6FEB"></i>${o.kind === "jrn" ? "I dagboka" : "Fil i utvalget"}</span><span><i class="la" style="border-top:3px dashed #E4572E"></i>Ny fil</span></div>
    <table class="jCmp impCmp"><thead><tr><th></th><th>${o.kind === "jrn" ? "I dagboka" : "Første fil"}</th><th>Ny fil</th></tr></thead><tbody>
      <tr><td>Navn</td><td>${esc(o.label)}</td><td>${esc(it.file.name)}</td></tr>
      <tr><td>Dato</td><td>${fmtDate(o.date)} ${o.date.slice(0, 4)}</td><td>${fmtDate(it.date)} ${it.date.slice(0, 4)}</td></tr>
      <tr><td>Start</td><td>${o.start ? "kl. " + new Date(o.start).toTimeString().slice(0, 5) : "–"}</td><td>${it.time ? "kl. " + it.time : "–"}</td></tr>
      <tr><td>Lengde</td><td>${e ? fmtKm(e.act?.km) : fmtKm(o.ref.st?.km)} km</td><td>${fmtKm(it.st.km)} km</td></tr>
      ${e ? `<tr><td>Bilder, tekst</td><td>${[(e.photos || []).length ? `${e.photos.length} bilde${e.photos.length > 1 ? "r" : ""}` : "", e.text ? "tekst" : ""].filter(Boolean).join(", ") || "–"}</td><td>–</td></tr>` : ""}
    </tbody></table>
    ${restDup ? `<label class="impAll"><input type="checkbox" id="impAll"> Gjør det samme for resten av duplikatene (${restDup})</label>` : ""}
    <div class="impBtns"><button class="sec" id="impKeep">Lagre likevel</button><button id="impSkip">Forkast</button></div>`;
  const decide = v => { it.decided = v; if ($("impAll")?.checked) IMP.all = v; impNext(); };
  $("impKeep").onclick = () => decide("keep"); $("impSkip").onclick = () => decide("skip");
  $("impSkip").focus();
  (async () => { try { await loadLeaflet(); const m = L.map("impMap", { zoomControl: false, attributionControl: false, dragging: true, scrollWheelZoom: false });
    L.tileLayer("https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", { maxZoom: 17 }).addTo(m);
    const a = op.length > 1 ? L.polyline(op.map(q => [q.lat, q.lon]), { color: "#2F6FEB", weight: 6, opacity: .75 }).addTo(m) : null;
    const b = L.polyline(ip.map(q => [q.lat, q.lon]), { color: "#E4572E", weight: 3, dashArray: "7 6" }).addTo(m);
    m.fitBounds((a || b).getBounds(), { padding: [14, 14] }); setTimeout(() => m.invalidateSize(), 50);
  } catch (err) { $("impMap").innerHTML = trackSvg(ip, 320, 180); } })();
}

/* ---------- visning ---------- */
const trackSvg = (p, w, h, stroke = "#D9481C") => {
  const pts = typeof p === "string" ? decPoly(p) : p; if (!pts || pts.length < 2) return "";
  let a = 90, b = -90, c = 180, d = -180; pts.forEach(q => { a = Math.min(a, q.lat); b = Math.max(b, q.lat); c = Math.min(c, q.lon); d = Math.max(d, q.lon); });
  const k = Math.cos((a + b) / 2 * Math.PI / 180), sx = (d - c) * k || 1e-6, sy = (b - a) || 1e-6, s = Math.min((w - 12) / sx, (h - 12) / sy);
  const ox = (w - sx * s) / 2, oy = (h - sy * s) / 2;
  const path = pts.filter((q, i) => i % Math.max(1, Math.floor(pts.length / 120)) === 0 || i === pts.length - 1).map((q, i) => `${i ? "L" : "M"}${(ox + (q.lon - c) * k * s).toFixed(1)} ${(oy + (b - q.lat) * s).toFixed(1)}`).join(" ");
  return `<svg class="jMini" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path d="${path}" fill="none" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
};
const wxLine = w => w ? `${WMO(w.hcode ?? w.code)[0]} ${w.t ?? w.tmax}°` : "";
function jrnYears() { const y = new Set(JRN.list.map(e => e.date.slice(0, 4))); y.add(String(new Date().getFullYear())); return [...y].sort().reverse(); }
function jrnFiltered() {
  const q = (JRN.q || "").trim();   // søket gjelder alle år
  return JRN.list.filter(e => (q || JRN.year === "alle" || e.date.startsWith(JRN.year)) && (JRN.filter === "alle" || (JRN.filter === "gruppe" ? e.members.length > 1 : e.season === JRN.filter))
    && (typeof jrnSearchHit !== "function" || jrnSearchHit(e, q)));
}
/* ---------- turer som går utenfor Norge: OpenStreetMap-kart (OpenTopoMap) i stedet for Kartverket ---------- */
const ABROAD = (() => { try { return JSON.parse(localStorage.getItem("troms1000-abroad") || "{}"); } catch (e) { return {}; } })();
const isAbroad = e => e?.abroad ?? ABROAD[e?.id];
// Sjekker noen punkter langs sporet mot Kartverkets kommuneoppslag: et punkt uten kommune ligger utenfor Norge
async function abroadCheck(pts) {
  const n = pts.length; if (n < 2) return false;
  const idx = new Set([0, n - 1]); for (let k = 1; k < 8; k++) idx.add(Math.round(k * (n - 1) / 8));
  for (const key of ["lat", "lon"]) { let lo = 0, hi = 0; pts.forEach((p, i) => { if (p[key] < pts[lo][key]) lo = i; if (p[key] > pts[hi][key]) hi = i; }); idx.add(lo); idx.add(hi); }
  let unknown = false;
  for (const i of idx) { const p = pts[i];
    try { const r = await fetch(`https://ws.geonorge.no/kommuneinfo/v1/punkt?nord=${p.lat.toFixed(5)}&ost=${p.lon.toFixed(5)}&koordsys=4258`);
      if (r.status === 404) return true; if (!r.ok) { unknown = true; continue; }
      const j = await r.json().catch(() => ({})); if (!j.kommunenummer && !j.kommunenavn) return true; }
    catch (err) { unknown = true; } }
  return unknown ? null : false;
}
function baseLayer(e) {
  return isAbroad(e) ? L.tileLayer("https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png", { subdomains: "abc", maxNativeZoom: 17, maxZoom: 18, attribution: "© OpenStreetMap-bidragsytere, SRTM | © OpenTopoMap (CC-BY-SA)" })
    : L.tileLayer("https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", { maxZoom: 18, attribution: "© Kartverket" });
}
// Sjekker turene i bakgrunnen, én om gangen, og husker svaret (på turen hvis den er din, ellers på enheten)
let ABQ = false;
async function abroadScan() {
  if (ABQ || !FB.user) return; ABQ = true;
  try {
    for (const e of JRN.list.filter(x => x.act?.p && isAbroad(x) === undefined)) {
      const v = await abroadCheck(decPoly(e.act.p)); if (v == null) continue;
      ABROAD[e.id] = v; try { localStorage.setItem("troms1000-abroad", JSON.stringify(ABROAD)); } catch (err) {}
      if (e.owner === jrnUid()) FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { abroad: v }).then(() => { e.abroad = v; }).catch(() => {});
      if (v) jrnRender();
    }
  } finally { ABQ = false; }
}
// Forsidekart for turer uten bilder: Kartverket-fliser rundt sporet, sommer- eller vinterpreget etter dato
function coverMap(e) {
  const p = e.act?.p ? decim(decPoly(e.act.p), 200) : []; if (p.length < 2) return `<div class="jNoPic"></div>`;
  const W = 320, H = 132, wx = lon => (lon + 180) / 360, wy = lat => { const r = lat * Math.PI / 180; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2; };
  const xs = p.map(q => wx(q.lon)), ys = p.map(q => wy(q.lat)), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let z = 15; while (z > 6 && ((x1 - x0) * 256 * 2 ** z > W * .78 || (y1 - y0) * 256 * 2 ** z > H * .72)) z--;
  const S = 256 * 2 ** z, cx = (x0 + x1) / 2 * S, cy = (y0 + y1) / 2 * S, L0 = cx - W / 2, T0 = cy - H / 2;
  const m = +(e.date || "").slice(5, 7), winter = e.season === "vinter" || (!e.season && (m >= 11 || m <= 4)) || ["ski", "fjell", "xc"].includes(e.akt);
  const lay = winter ? "topograatone" : "topo", tiles = [], ab = isAbroad(e);
  const url = (tx, ty) => ab ? `https://${"abc"[(tx + ty) % 3]}.tile.opentopomap.org/${z}/${tx}/${ty}.png` : `https://cache.kartverket.no/v1/wmts/1.0.0/${lay}/default/webmercator/${z}/${ty}/${tx}.png`;
  for (let tx = Math.floor(L0 / 256); tx <= Math.floor((L0 + W) / 256); tx++) for (let ty = Math.floor(T0 / 256); ty <= Math.floor((T0 + H) / 256); ty++)
    tiles.push(`<image href="${url(tx, ty)}" x="${(tx * 256 - L0).toFixed(1)}" y="${(ty * 256 - T0).toFixed(1)}" width="256" height="256"/>`);
  const pts = p.map(q => `${(wx(q.lon) * S - L0).toFixed(1)},${(wy(q.lat) * S - T0).toFixed(1)}`), a = pts[0].split(","), b = pts[pts.length - 1].split(",");
  return `<svg class="jCovMap ${winter ? "winter" : "summer"}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="${W}" height="${H}" class="jMapBg"/>${tiles.join("")}
    ${winter ? `<rect width="${W}" height="${H}" fill="#EAF3FA" opacity=".42"/>` : `<rect width="${W}" height="${H}" fill="#F4F1E4" opacity=".18"/>`}
    <polyline points="${pts.join(" ")}" fill="none" stroke="#fff" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" opacity=".85"/>
    <polyline points="${pts.join(" ")}" fill="none" stroke="#D9481C" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
    <circle cx="${a[0]}" cy="${a[1]}" r="4.5" fill="#fff" stroke="#D9481C" stroke-width="2.5"/><circle cx="${b[0]}" cy="${b[1]}" r="3.5" fill="#D9481C"/></svg>`;
}
function jrnCard(e) {
  const nNew = (e.tops || []).filter(x => x.first).length;
  return `<article class="jCard" data-j="${e.id}" tabindex="0" role="button" aria-label="${esc(e.name)}, ${fmtDate(e.date)}">
    <div class="jCover">${e.thumb ? `<img src="${e.thumb}" alt="">${trackSvg(e.act?.p, 64, 64)}` : coverMap(e)}
      <div class="jBadges">${nNew ? `<span class="jNew">${nNew} ny${nNew > 1 ? "e" : ""} topp${nNew > 1 ? "er" : ""}</span>` : ""}${e.members.length > 1 ? `<span class="jGrp">${e.members.length} stk</span>` : ""}</div></div>
    <div class="jTxt"><div class="jRow"><h3>${esc(e.name)}</h3><span class="mut">${fmtDate(e.date)}</span></div>
      <div class="mut">${fmtKm(e.act?.km)} km · ↑ ${fmtInt(e.act?.up)} m${e.act?.moving ? ` · ${fmtDur(e.act.moving)}` : ""}</div>${typeof legsLabel === "function" && legsLabel(e) ? `<div class="legLbl">${esc(legsLabel(e))}</div>` : ""}
      <div class="jChips">${(e.tops || []).length ? `<span>${e.tops.length} topp${e.tops.length > 1 ? "er" : ""}</span>` : ""}${e.wx?.start ? `<span>${wxLine(e.wx.start)}</span>` : ""}${e.aval?.lvl ? `<span>Skredfare ${e.aval.lvl}</span>` : ""}</div></div></article>`;
}
function jrnRender() {
  const el = $("jrnBody"); if (!el) return;
  if (!window.FIREBASE_CONFIG) { el.innerHTML = `<p class="mut">Dagboka bruker samme Firebase-oppsett som turgruppene, og det mangler.</p>`; return; }
  if (!FB.ok) { el.innerHTML = `<p class="mut">Laster …</p>`; return; }
  if (!FB.user) { el.innerHTML = `<section class="card"><h2 style="margin-top:0">Turdagboka</h2><p>Før turene du har gått, med spor, bilder, vær og topper. Dagboka lagres på Google-kontoen din, og de du gikk med ser turen i sin dagbok.</p><button id="jrnLogin">Logg inn med Google</button></section>`;
    $("jrnLogin").onclick = () => fbLogin().catch(e => alert(e.message)); return; }
  if (JRN.err) { el.innerHTML = `<section class="card"><p class="err" style="color:var(--bad)">${esc(JRN.err)}</p></section>`; return; }
  const tab = $("tab-log"); if (tab) tab.classList.toggle("jOpen", !!(JRN.open && JRN.list.some(x => x.id === JRN.open)));
  if (JRN.open) { const e = JRN.list.find(x => x.id === JRN.open); if (e) { jrnDetail(el, e, false); return; } JRN.open = null; }
  const list = jrnFiltered(), pend = jrnPending();
  const sum = list.reduce((a, e) => ({ n: a.n + 1, km: a.km + (e.act?.km || 0), up: a.up + (e.act?.up || 0), nw: a.nw + (e.tops || []).filter(x => x.first).length }), { n: 0, km: 0, up: 0, nw: 0 });
  const months = Array(12).fill(0); list.forEach(e => months[+e.date.slice(5, 7) - 1] += e.act?.up || 0);
  const mMax = Math.max(1, ...months), cur = new Date().getMonth();
  const bars = months.map((v, i) => `<rect x="${i * 29.5 + 1}" y="${54 - Math.max(v ? 4 : 2, 52 * v / mMax)}" width="24" height="${Math.max(v ? 4 : 2, 52 * v / mMax)}" rx="3" fill="${JRN.year === String(new Date().getFullYear()) && i === cur ? "var(--acc)" : "currentColor"}" opacity="${JRN.year === String(new Date().getFullYear()) && i === cur ? 1 : .35}"><title>${MONTHS[i]}: ${fmtInt(v)} høydemeter</title></rect>`).join("");
  el.innerHTML = `
    ${pend.length ? `<section class="card jPend"><h2 style="margin:0 0 6px">Gikk dere disse?</h2>${pend.map(t => `<div class="jPendRow" data-tk="${esc(tripKey(t))}"><div><b>${esc(t.name)}</b><div class="mut">${fmtDate(t.date)}${t.kind === "grp" ? " · 👥" : ""}</div></div><div class="chips" style="margin:0"><button data-pa="done">Før turen</button><button class="sec" data-pa="skip" aria-label="Ikke gått, skjul">Ikke gått</button></div></div>`).join("")}</section>` : ""}
    <div class="seg pill jView" role="group" aria-label="Visning"><button data-v="turer" class="${JRN.view !== "topper" ? "on" : ""}">Turer</button><button data-v="topper" class="${JRN.view === "topper" ? "on" : ""}">Topper og statistikk</button></div>
    <div class="jHead"><div class="seg pill jYears" role="group" aria-label="År">${["alle", ...jrnYears()].map(y => `<button data-y="${y}" class="${JRN.year === y ? "on" : ""}">${y === "alle" ? "Alle år" : y}</button>`).join("")}</div>
      <div class="chips" style="margin:0"><button id="jrnAdd">＋ Legg inn tur</button><label class="btnlike sec" id="jrnImp">⬆ Importer GPX-filer<input type="file" id="jrnImpIn" accept=".gpx,application/gpx+xml" multiple hidden></label><button class="sec" id="jrnGarmin">⌚ Fra Garmin</button></div></div>
    <section class="jStats"><div class="jNums"><div><b>${sum.n}</b><span>turer</span></div><div><b>${fmtInt(sum.km)}</b><span>km</span></div><div><b>${sum.up >= 10000 ? (sum.up / 1000).toFixed(1).replace(".", ",") + "k" : fmtInt(sum.up)}</b><span>høydemeter</span></div><div><b class="acc">+${sum.nw}</b><span>nye topper</span></div></div>
      ${JRN.year !== "alle" ? `<svg role="img" aria-label="Høydemeter per måned" viewBox="0 0 354 56" class="jBars">${bars}</svg><div class="jMon"><span>jan</span><span>apr</span><span>jul</span><span>okt</span><span>des</span></div>` : ""}
      </section>
    ${JRN.view !== "topper" ? `<div class="jSearch"><input type="search" id="jSearch" placeholder="Søk: tur, topp, person eller hund" value="${esc(JRN.q || "")}" aria-label="Søk i dagboka">${JRN.q ? `<span class="mut sm">${list.length} treff i alle år</span>` : ""}</div>` : ""}
    <div class="chips jFilt">${[["alle", "Alle"], ["sommer", "Sommer"], ["vinter", "Vinter"], ["gruppe", "Med andre"]].map(([k, l]) => `<button data-f="${k}" class="${JRN.filter === k ? "" : "sec"}">${l}</button>`).join("")}
      ${list.length ? `<button class="sec" id="jrnShareAll">🔗 Vis familie og venner</button>` : ""}</div>
    ${JRN.shares.length ? `<div class="mut jShares">Aktive lenker: ${JRN.shares.map(s => `${esc(s.title)} (utløper ${s.exp.toDate().toLocaleString("nb-NO", { weekday: "short", hour: "2-digit", minute: "2-digit" })}) <button class="linkBtn" data-stop="${s.id}">Stopp</button> <button class="linkBtn" data-copy="${s.id}">Kopier</button>`).join(" · ")}</div>` : ""}
    <div class="jGrid">${list.length ? list.map(jrnCard).join("") : `<p class="mut">Ingen turer${JRN.year !== "alle" ? ` i ${JRN.year}` : ""} ennå. Når en planlagt tur har vært, dukker den opp øverst her. Du kan også legge inn en tur fra en GPX-fil.</p>`}</div>`;
  if (typeof jgSection === "function" && JRN.view !== "topper") { el.insertAdjacentHTML("beforeend", jgSection()); jgBind(el); }
  if (typeof rvBanner === "function" && JRN.view !== "topper") { el.insertAdjacentHTML("afterbegin", rvBanner()); rvBind(el); }
  el.querySelectorAll("[data-y]").forEach(b => b.onclick = () => { JRN.year = b.dataset.y; jrnRender(); });
  if ($("jSearch")) $("jSearch").oninput = ev => { clearTimeout(JRN.qT); const v = ev.target.value; JRN.qT = setTimeout(() => { JRN.q = v; jrnRender(); const i = $("jSearch"); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250); };
  el.querySelectorAll("[data-v]").forEach(b => b.onclick = () => { JRN.view = b.dataset.v; jrnRender(); });
  if (JRN.view === "topper") jrnTopStats(el.querySelector(".jGrid"));
  el.querySelectorAll("[data-f]").forEach(b => b.onclick = () => { JRN.filter = b.dataset.f; jrnRender(); });
  el.querySelectorAll("[data-j]").forEach(c => { c.onclick = () => { JRN.back = { y: scrollY, view: JRN.view }; JRN.open = c.dataset.j; jrnRender(); scrollTo(0, 0); }; c.onkeydown = ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); c.click(); } }; });
  if (typeof mergeMark === "function") mergeMark(el);
  setTimeout(abroadScan, 1500);
  el.querySelectorAll("[data-pa]").forEach(b => b.onclick = () => {
    const k = b.closest("[data-tk]").dataset.tk, t = allTrips().find(x => tripKey(x) === k);
    if (b.dataset.pa === "done") openDone(t); else { const s = jrnSkipped(); s.add(k); try { localStorage.setItem("troms1000-jrnskip", JSON.stringify([...s])); } catch (e) {} jrnRender(); jrnBadge(); } });
  $("jrnAdd").onclick = () => openDone(null);
  if ($("jrnGarmin")) $("jrnGarmin").onclick = () => typeof gmOpen === "function" ? gmOpen() : alert("Garmin-modulen er ikke lastet.");
  if (typeof mileCheck === "function") mileCheck();
  $("jrnImpIn").onchange = ev => { const f = [...ev.target.files]; ev.target.value = ""; if (f.length) impPick(f); };
  if ($("jrnShareAll")) $("jrnShareAll").onclick = () => jrnShare(list.slice(0, 20), JRN.year === "alle" ? "Turdagboka" : `Turdagboka ${JRN.year}`);
  el.querySelectorAll("[data-stop]").forEach(b => b.onclick = () => { const s = JRN.shares.find(x => x.id === b.dataset.stop); if (s && confirm(`Stoppe lenken «${s.title}»? Den slutter å virke med en gang.`)) jrnStopShare(s); });
  el.querySelectorAll("[data-copy]").forEach(b => b.onclick = () => copyText(shareUrl(b.dataset.copy), "Lenken er kopiert."));
}

// Én tur. ro = skrivebeskyttet (delt lenke)
async function jrnDetail(el, e, ro, photos) {
  const me = jrnUid(), act = decPoly(e.act?.p || ""), plan = e.plan ? decPoly(e.plan.p) : null;
  act.forEach((p, i) => { p.ele = e.act.e?.[i] > -9000 ? e.act.e[i] : null; p.ts = e.act.ts?.[i] >= 0 ? e.act.ts[i] : null; });
  const who = [...Object.entries(e.names || {}).filter(([u]) => u !== e.owner).map(([, n]) => n), ...(e.guests || [])];
  const est = e.plan?.est, mov = e.act?.moving ? Math.round(e.act.moving / 60) : null;
  const dRow = (l, a, b, unit, f = v => v) => `<tr><td>${l}</td><td>${a != null ? f(a) + unit : "–"}</td><td>${b != null ? f(b) + unit : "–"}</td><td class="${a != null && b != null && b - a > 0 ? "warn" : ""}">${a != null && b != null ? (b - a > 0 ? "+" : "") + f(+(b - a).toFixed(1)) : ""}</td></tr>`;
  const w1 = e.wx?.start, w2 = e.wx?.top, nNew = (e.tops || []).filter(x => x.first).length;
  el.innerHTML = `<div class="jDet">
    <div class="jHero"><div class="jHeroImg" id="jHeroImg">${e.thumb ? `<img src="${e.thumb}" alt="">` : `<div class="jNoPic"></div>`}</div>
      ${ro ? "" : `<button class="jBack" id="jBack" aria-label="Tilbake til dagboka"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>`}
      <div class="jHeroTxt"><div>${fmtDate(e.date)} ${e.date.slice(0, 4)}${who.length ? ` · med ${esc(who.join(", "))}` : ""}${(e.dogs || []).length ? ` · ${typeof dogSvg === "function" ? dogSvg() : ""} ${esc(e.dogs.join(", "))}` : ""}${ro && e.ownerName ? ` · ${esc(e.ownerName)}` : ""}</div><h1>${esc(e.name)}${!ro && e.owner === me ? `<button class="jRename" id="jRename" aria-label="Endre navn på turen"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg></button>` : ""}</h1></div></div>
    <section class="jNums jBox"><div><b>${fmtKm(e.act?.km)}</b><span>km</span></div><div><b>${fmtInt(e.act?.up)}</b><span>høydemeter</span></div><div><b>${e.act?.moving ? fmtDur(e.act.moving) : "–"}</b><span>i bevegelse</span></div><div><b>${fmtInt(e.act?.max)}</b><span>høyeste m</span></div></section>
    <section class="card"><div class="jRow"><h2>${plan ? "Planlagt mot faktisk" : "Sporet"}</h2>${!ro && e.owner === me ? `<button class="sec sm" id="jPriv" aria-label="Velg hva som skjules når turen deles">🔒 ${privTxt(e.priv) ? "Skjuler " + privTxt(e.priv) : "Skjul start/slutt"}</button>` : ""}</div><div class="jRow" style="margin-top:4px">${e.cmp && e.src === "gpx" ? `<span class="mut">${e.cmp.within} % innen 100 m av planen</span>` : e.src === "plan" ? `<span class="mut">Planlagt rute brukt som spor</span>` : ""}</div>
      <div class="jMap" id="jMap"></div>
      ${plan && e.src === "gpx" ? `<div class="jLeg"><span><i class="lp"></i>Planlagt</span><span><i class="la"></i>Gått</span>${e.cmp?.maxDev > 30 ? `<span><i class="lr"></i>Lengst unna: ${fmtInt(e.cmp.maxDev)} m</span>` : ""}</div>
      <table class="jCmp"><thead><tr><th></th><th>Planlagt</th><th>Faktisk</th><th>Avvik</th></tr></thead><tbody>
        ${dRow("Lengde", e.plan.km, e.act.km, " km", v => String(v).replace(".", ","))}
        ${est != null && mov != null ? `<tr><td>Tid</td><td>${fmtDur(est * 60)}</td><td>${fmtDur(mov * 60)}</td><td class="${mov > est ? "warn" : ""}">${mov - est > 0 ? "+" : ""}${mov - est} min</td></tr>` : ""}
      </tbody></table>` : ""}</section>
    <section class="card"><h2>Høydeprofil${e.act?.ts?.length ? " og fart" : ""}</h2><canvas id="jProf" width="700" height="220" style="width:100%;height:auto" role="img" aria-label="Høydeprofil"></canvas></section>
    ${aktDetail(e, act, ro)}
    ${typeof legsSection === "function" ? legsSection(e, !ro && e.owner === jrnUid()) : ""}
    <section class="jTwo">
      <div class="card"><div class="mut">Været den dagen</div>${w1 ? `<div class="jBig">${WMO(w1.hcode ?? w1.code)[0]} ${w1.t ?? w1.tmax}°</div><div class="mut">${WMO(w1.hcode ?? w1.code)[1]} ved start kl. ${String(w1.h).padStart(2, "0")} · vind ${w1.w ?? w1.wmax} m/s${w1.mm ? ` · ${String(w1.mm).replace(".", ",")} mm i døgnet` : ""}</div>` : `<div class="mut">Ikke hentet</div>`}
        ${w2 ? `<div class="mut" style="margin-top:6px">${esc(w2.name ? w2.name.replace(/ \d+$/, "") : "Høyeste punkt")}: <b>${w2.t ?? "?"}°</b>, vind ${w2.w ?? "?"} m/s</div>` : ""}
        ${e.aval?.lvl ? `<div class="jAv"><span style="background:${AVCOL[e.aval.lvl]};color:${e.aval.lvl === 2 ? "#000" : "#fff"}">${e.aval.lvl}</span>Skredfare ${AVNAME[e.aval.lvl].toLowerCase()} · ${esc(e.aval.region)}</div>` : ""}
        <div class="mut" style="font-size:11px;margin-top:6px">Vær: Open-Meteo${e.aval ? " · Skred: Varsom" : ""}</div></div>
      <div class="card"><div class="jRow"><div class="mut">Topper</div>${ro ? "" : `<div class="chips" style="margin:0;gap:6px"><button class="sec sm" id="jTops" aria-label="Finn toppene på sporet på nytt">↻ Finn på nytt</button><button class="sec sm" id="jTopAdd" aria-label="Legg til en topp manuelt">➕ Legg til</button></div>`}</div><div class="jBig">${(e.tops || []).length}${nNew ? ` <span class="acc" style="font-size:15px">· ${nNew} ny${nNew > 1 ? "e" : ""}</span>` : ""}</div>
        ${(e.tops || []).map((x, k) => `<div class="jTop"><span><b>${esc(x.n.replace(/ \d+$/, ""))}</b> ${x.e ?? ""}${x.first ? ` <span class="jFirst">første gang</span>` : ""}</span><span class="mut">${x.t || ""}${ro ? "" : ` <button class="linkBtn" data-deltop="${k}" aria-label="Fjern ${esc(x.n)}"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`}</span></div>`).join("") || `<div class="mut">Ingen kjente topper på sporet.</div>`}</div></section>
    <section class="card"><div class="jRow"><h2>Turbeskrivelse</h2></div>${ro ? "" : `<div class="chips jTxtBtns">${e.owner === me && typeof guestsEdit === "function" ? `<button class="sec sm" id="jGuests">👥 Hvem var med</button>` : ""}${e.owner === me && typeof jrnGroupsAsk === "function" && FB.groups.length ? `<button class="sec sm" id="jGrp">${e.groups?.length ? "👥 Delt med " + esc(groupsLabel(e.groups)) : "👥 Del med gruppe"}</button>` : ""}${e.owner === me && typeof mergePick === "function" ? `<button class="sec sm" id="jMerge">⇄ Slå sammen</button>` : ""}${e.owner === me && typeof tripInviteAsk === "function" && !ro ? `<button class="sec sm" id="jInv">🔗 Legg til en som var med</button>` : ""}<button class="sec sm" id="jEditTxt">✏ Endre</button></div>`}
      <div id="jTxt">${e.text ? esc(e.text).replace(/\n/g, "<br>") : `<span class="mut">${ro ? "" : "Ingen tekst ennå."}</span>`}</div>
      <div class="jPics" id="jPics">${(e.photos || []).length ? `<span class="mut">Henter bilder …</span>` : ""}</div>
      <div class="chips jPicBtns"><button class="sec" id="jPicMap" hidden>🗺 Bilder på kart</button>${ro ? "" : `<label class="btnlike sec jAddPic">📷 Legg til bilder<input type="file" id="jAddPic" accept="image/*" multiple hidden></label><span class="mut" id="jPicMsg" style="font-size:13px"></span>`}</div></section>
    ${ro ? "" : `<div class="chips"><button id="jAgain">Gå den igjen</button><button class="sec" id="jShare">🔗 Vis familie og venner</button><button class="sec" id="jGpx">💾 GPX</button>${e.owner === me ? `<button class="sec" id="jDel">Slett</button>` : ""}</div>`}
  </div>`;
  // kart
  let dmap = null;
  try { await loadLeaflet(); const m = L.map("jMap", { zoomControl: false, attributionControl: true, scrollWheelZoom: false }); dmap = m;
    baseLayer(e).addTo(m);
    if (plan && e.src === "gpx") L.polyline(plan.map(p => [p.lat, p.lon]), { color: "#2F6FEB", weight: 3, dashArray: "7 6", opacity: .9 }).addTo(m);
    const line = L.polyline(act.map(p => [p.lat, p.lon]), { color: "#E4572E", weight: 4 }).addTo(m);
    if (typeof legsOnMap === "function") legsOnMap(m, e, act);
    if (!ro && (e.priv?.s || e.priv?.e)) { const [ka, kb] = keepRange(act, e.priv.s || 0, e.priv.e || 0);
      [act.slice(0, ka + 1), act.slice(kb - 1)].forEach(seg => { if (seg.length > 1) L.polyline(seg.map(p => [p.lat, p.lon]), { color: "#8A919C", weight: 5, dashArray: "2 6" }).bindTooltip("Skjules når turen deles").addTo(m); }); }
    if (e.cmp?.maxDev > 30 && act[e.cmp.maxIdx]) L.circleMarker([act[e.cmp.maxIdx].lat, act[e.cmp.maxIdx].lon], { radius: 14, color: "#14181F", weight: 1.5, dashArray: "3 3", fill: false }).addTo(m);
    (e.tops || []).forEach(x => L.circleMarker([x.lat, x.lon], { radius: 5, color: "#fff", weight: 2, fillColor: x.first ? "#E4572E" : "#14181F", fillOpacity: 1 }).bindTooltip(x.n).addTo(m));
    m.fitBounds(line.getBounds(), { padding: [16, 16] }); setTimeout(() => m.invalidateSize(), 50);
  } catch (err) { $("jMap").innerHTML = trackSvg(act, 320, 200); }
  if ($("jProf")) $("jProf")._legs = e.legs?.length > 1 ? e.legs : null;
  jrnProfile($("jProf"), act);
  profScrub($("jProf"), act, () => dmap, e.act?.t0);
  if (typeof legsBind === "function" && $("legCard")) legsBind(e, act);
  // bilder
  (async () => {
    const box = $("jPics"); if (!box || !(e.photos || []).length) return;
    try {
      const list = photos || await jrnPhotos(e.id);
      box.innerHTML = list.map(p => `<figure data-p="${p.id}"><button class="jPic" aria-label="Vis bildet større"><img src="${p.t || p.d}" alt="${esc(p.cap || "Bilde fra turen")}" loading="lazy"></button>
        ${p.taken || p.cap ? `<figcaption>${p.taken ? `<span class="pTime">${takenLbl(p, e.date)}</span>` : ""}${p.cap ? esc(p.cap) : ""}</figcaption>` : ""}
        ${ro ? "" : `<div class="jPicAct"><button class="sec sm" data-cap="${p.id}" aria-label="${p.cap ? "Endre bildeteksten" : "Skriv bildetekst"}">✏ Tekst</button>${e.cover === p.id ? `<span class="sm on" title="Forsidebilde">⭐<span class="lbl"> Forside</span></span>` : `<button class="sec sm" data-cover="${p.id}" aria-label="Bruk som forsidebilde" title="Bruk som forsidebilde">⭐<span class="lbl"> Forside</span></button>`}${p.by === me || e.owner === me ? `<button class="sec sm" data-delp="${p.id}" aria-label="Slett bildet" title="Slett bildet">🗑<span class="lbl"> Slett</span></button>` : ""}</div>`}</figure>`).join("");
      if (list.length && $("jPicMap")) { $("jPicMap").hidden = false; $("jPicMap").onclick = () => photoMap(e, list, act); }
      const cov = list.find(p => p.id === e.cover) || list[0];
      if (cov) photoUrl(cov).then(u => { const h = $("jHeroImg"); if (h) h.innerHTML = `<img src="${u}" alt="">`; });
      box.querySelectorAll(".jPic").forEach(b => b.onclick = () => jrnLightbox(list, list.findIndex(x => x.id === b.closest("figure").dataset.p), e.date));
      box.querySelectorAll("[data-cap]").forEach(b => b.onclick = async () => { const p = list.find(x => x.id === b.dataset.cap), v = await textEditor("Bildetekst", p.cap || "", { small: true, placeholder: "Hva viser bildet?", max: 500 }); if (v === null) return;
        try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id, "photos", p.id), { cap: v.trim() }); p.cap = v.trim(); jrnRender(); } catch (err) { alert("Kunne ikke lagre teksten: " + err.message); } });
      box.querySelectorAll("[data-cover]").forEach(b => b.onclick = async () => { const p = list.find(x => x.id === b.dataset.cover); await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { cover: p.id, thumb: p.t, updatedAt: new Date().toISOString() }); });
      box.querySelectorAll("[data-delp]").forEach(b => b.onclick = async () => { if (!confirm("Slette bildet?")) return; const id = b.dataset.delp, p = list.find(x => x.id === id);
        const { doc, deleteDoc, updateDoc, db, arrayRemove } = FB.m; await deleteDoc(doc(db, "journal", e.id, "photos", id));
        if (p?.path) { try { const st = await storageMod(); await st.deleteObject(st.ref(st.storage, p.path)); } catch (err) {} }
        const rest = list.filter(x => x.id !== id); JRN.photos.set(e.id, rest);
        await updateDoc(doc(db, "journal", e.id), { photos: arrayRemove(id), ...(e.cover === id ? { cover: rest[0]?.id || null, thumb: rest[0]?.t || null } : {}), updatedAt: new Date().toISOString() }); });
    } catch (err) { box.innerHTML = `<span class="mut">Fikk ikke hentet bildene: ${esc(err.message)}</span>`; }
  })();
  if (ro || !$("jBack")) return;   // skrivebeskyttet, eller visningen er byttet ut mens den lastet
  // Tilbake til lista der du var: husker hvor langt ned du hadde bladd
  $("jBack").onclick = () => { const b = JRN.back; JRN.open = null; jrnRender();
    if (b && b.view === JRN.view) { const go = () => scrollTo(0, b.y); go(); requestAnimationFrame(go); setTimeout(go, 150); } else scrollTo(0, 0); };
  if ($("jPriv")) $("jPriv").onclick = () => privEdit(e);
  el.querySelectorAll("[data-jakt]").forEach(b => b.onclick = async () => { try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { akt: b.dataset.jakt, updatedAt: new Date().toISOString() }); } catch (err) { alert(err.message); } });
  $("jTopAdd").onclick = async () => {
    const q = await textEditor("Legg til topp", "", { small: true, placeholder: "Navn på toppen, f.eks. Skjeggefjellet", max: 80 }); if (!q || !q.trim()) return;
    try {
      const res = (await C.searchName(q.trim())) || [];
      const best = res.filter(r => r.pos?.lat != null).map(r => { let bi = 0, bd = 1e9; act.forEach((p, i) => { const d = C.distM(p, r.pos); if (d < bd) { bd = d; bi = i; } }); return { r, bi, bd }; }).sort((a, b) => a.bd - b.bd)[0];
      let tp;
      if (best && best.bd < 3000) { // høyeste sporpunkt innen 700 m fra navnet
        let hi = best.bi; act.forEach((p, i) => { if (p.ele != null && C.distM(p, best.r.pos) < 700 && p.ele > (act[hi].ele ?? -1e9)) hi = i; });
        tp = { n: best.r.names[0], e: act[hi].ele != null ? Math.round(act[hi].ele) : null, lat: +act[hi].lat.toFixed(5), lon: +act[hi].lon.toFixed(5), i: hi };
      } else { if (!confirm(`Fant ikke «${q.trim()}» i Kartverkets stedsnavn nær sporet. Legge den til på sporets høyeste punkt?`)) return;
        const hi = act.reduce((a, p, i) => (p.ele ?? -1e9) > (act[a].ele ?? -1e9) ? i : a, 0);
        tp = { n: q.trim(), e: act[hi].ele != null ? Math.round(act[hi].ele) : null, lat: +act[hi].lat.toFixed(5), lon: +act[hi].lon.toFixed(5), i: hi }; }
      const before = JRN.list.some(x => x.id !== e.id && x.date < e.date && (x.tops || []).some(t => t.n.replace(/ \d+$/, "") === tp.n));
      tp.first = !before; tp.t = e.act?.t0 && act[tp.i]?.ts != null ? new Date(e.act.t0 + act[tp.i].ts * 1000).toTimeString().slice(0, 5) : null;
      const tops = [...(e.tops || []).filter(t => t.n !== tp.n), tp].sort((a, b) => (a.i ?? 0) - (b.i ?? 0));
      await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { tops, updatedAt: new Date().toISOString() });
    } catch (err) { alert("Kunne ikke legge til toppen: " + err.message); } };
  document.querySelectorAll("[data-deltop]").forEach(b => b.onclick = async () => { const k = +b.dataset.deltop, t = e.tops[k]; if (!confirm(`Fjerne ${t.n} fra turen?`)) return;
    await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { tops: e.tops.filter((x, j) => j !== k), updatedAt: new Date().toISOString() }); });
  $("jTops").onclick = async ev => { const b = ev.currentTarget; b.disabled = true; b.textContent = "Leter …";
    try { const t = await findTops(act, e.date, e.id); await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { tops: t, updatedAt: new Date().toISOString() }); }
    catch (err) { alert("Fikk ikke sjekket toppene: " + err.message); b.disabled = false; b.textContent = "↻ Finn på nytt"; } };
  if ($("jGuests")) $("jGuests").onclick = () => guestsEdit(e);
  if ($("jGrp")) $("jGrp").onclick = () => jrnGroupsAsk(e);
  if ($("jRename")) $("jRename").onclick = async () => {
    let d = $("renDlg"); if (!d) { d = document.createElement("dialog"); d.id = "renDlg"; d.setAttribute("aria-label", "Endre navn"); document.body.appendChild(d); }
    d.innerHTML = `<h2 style="margin-top:0">Endre navn</h2><input id="renIn" maxlength="80" autocomplete="off" style="width:100%" aria-label="Navn på turen">
      <div class="chips" style="margin-top:12px"><button id="renGo">Lagre</button><button class="sec" id="renX">Avbryt</button></div><p class="mut" id="renMsg" role="status"></p>`;
    d.showModal(); const inp = $("renIn"); inp.value = e.name || ""; inp.focus(); inp.select();
    $("renX").onclick = () => d.close();
    const go = async () => { const v = inp.value.trim().replace(/\s+/g, " "); if (!v) { $("renMsg").textContent = "Turen må ha et navn."; return; } if (v === e.name) { d.close(); return; }
      try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { name: v, updatedAt: new Date().toISOString() }); e.name = v; const x = JRN.list.find(y => y.id === e.id); if (x) x.name = v; d.close(); jrnRender(); }
      catch (err) { $("renMsg").textContent = "Kunne ikke lagre: " + err.message; } };
    $("renGo").onclick = go; inp.onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); go(); } };
  };
  if ($("jMerge")) $("jMerge").onclick = () => mergePick(e);
  if ($("jInv")) $("jInv").onclick = () => tripInviteAsk(e);
  $("jEditTxt").onclick = async () => { const v = await textEditor("Turbeskrivelse", e.text || "", { placeholder: "Hvordan var turen? Forhold, utsikt, vanskelige partier …" }); if (v === null) return; await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { text: v.trim(), updatedAt: new Date().toISOString() }); };
  $("jAddPic").onchange = async ev => { const raw = [...ev.target.files]; ev.target.value = ""; if (!raw.length) return;
    $("jPicMsg").textContent = "Sorterer bildene …"; const files = await sortFiles(raw); $("jPicMsg").textContent = ""; jrnUpload(e.id, files, e.name); };
  $("jAgain").onclick = () => { const src = plan && e.src !== "gpx" ? plan : (plan || act); DRAW.id = null; DRAW.gid = DRAW.fid = null; DRAW.back = false;
    DRAW.pts = src.filter((p, i) => i % Math.max(1, Math.floor(src.length / 150)) === 0 || i === src.length - 1).map(p => ({ lat: p.lat, lon: p.lon }));
    $("drawName").value = DRAW.name = e.name; saveDraw(); showTab("plan"); setTimeout(() => fitRoute(DRAW.pts), 300); };
  $("jShare").onclick = () => jrnShare([e], e.name);
  $("jGpx").onclick = () => download(fileName(e.name), gpxOf([{ name: e.name, season: e.season, pts: act, dense: act }]), "application/gpx+xml");
  if ($("jDel")) $("jDel").onclick = async () => { if (!confirm(`Slette «${e.name}» fra dagboka${e.members.length > 1 ? " for alle som var med" : ""}? Bildene slettes også.`)) return;
    const { doc, deleteDoc, db } = FB.m; for (const p of await jrnPhotos(e.id).catch(() => [])) { await deleteDoc(doc(db, "journal", e.id, "photos", p.id)).catch(() => {}); if (p.path) { try { const st = await storageMod(); await st.deleteObject(st.ref(st.storage, p.path)); } catch (err) {} } }
    await deleteDoc(doc(db, "journal", e.id)); JRN.open = null; jrnRender(); };
}
// Aktivitet og tempo på én tur
function aktDetail(e, act, ro) {
  if (e.legs?.length > 1 && typeof legsSection === "function") return "";   // vises i «Etapper»
  const k = aktE(e), me = jrnUid(), canEdit = !ro && e.owner === me, sb = segBreak(act);
  const p = (JRN.pace || {})[k], b = p?.beta || stdBeta(k);
  const row = (l, a, c) => `<tr><td>${l}</td><td>${a}</td><td>${c}</td></tr>`;
  let tbl = "", bar = "";
  if (sb && sb.total > .05) {
    const up = sb.up.h > .05 ? sb.up.m / sb.up.h : null, dn = sb.down.h > .05 ? sb.down.m / sb.down.h : null, fl = sb.flat.h > .05 ? sb.flat.km / sb.flat.h : null;
    const pz = sb.total - sb.pause > 0 ? sb.pause / (sb.total - sb.pause) : null;
    tbl = `<table class="jCmp"><thead><tr><th></th><th>Denne turen</th><th>${p?.beta ? "Ditt snitt" : "Standard"} (${AKT[k].n.toLowerCase()})</th></tr></thead><tbody>
      ${row("Opp", up ? nfmt(up, 0) + " hm/t" : "–", nfmt(1 / b[1], 0) + " hm/t")}${row("Ned", dn ? nfmt(dn, 0) + " hm/t" : "–", p?.dn ? nfmt(p.dn, 0) + " hm/t" : "–")}
      ${row("Flatt", fl ? nfmt(fl) + " km/t" : "–", nfmt(1 / b[0]) + " km/t")}${row("Pauser", `${hhmm(sb.pause).replace(" min", "")}${pz != null ? ` (+${Math.round(pz * 100)} %)` : ""}`, p?.pause != null ? `+${Math.round(p.pause * 100)} %` : "–")}</tbody></table>`;
    const est = moveTime(e.act.km, e.act.up || 0, e.act.down ?? e.act.up, k), mv = sb.total - sb.pause, diff = est > 0 ? (mv - est) / est : null;
    if (diff != null && e.act.moving) tbl += `<div class="paceDiff ${diff < 0 ? "acc" : ""}">${Math.abs(diff) < .03 ? "Akkurat som vanlig" : `${Math.round(Math.abs(diff) * 100)} % ${diff < 0 ? "raskere" : "saktere"} enn ${p?.beta ? "vanlig for deg" : "standard"}`} på ${AKT[k].n.toLowerCase()}</div>`;
    const seg = [["Opp", sb.up.h, "var(--acc)"], ["Ned", sb.down.h, "#7FD3F2"], ["Flatt", sb.flat.h, "var(--chip2, #C9CFD6)"], ["Pause", sb.pause, "#4A525E"]].filter(x => x[1] > .01);
    bar = `<h3 class="pcH3">Hvor tiden gikk</h3><div class="tBar">${seg.map(([l, h, c]) => `<span style="flex:${h};background:${c}" title="${l} ${hhmm(h)}"></span>`).join("")}</div>
      <div class="mut tBarLeg">${seg.map(([l, h]) => `${l} ${hhmm(h).replace(" min", "")}`).join(" · ")} · Totalt ${hhmm(sb.total).replace(" min", "")}</div>`;
  }
  return `<section class="card"><div class="jRow"><h2>Aktivitet og tempo</h2>${e.akt ? "" : `<span class="mut">gjettet</span>`}</div>
    ${canEdit ? `<div class="aktRow" role="group" aria-label="Aktivitet">${AKT_ORDER.map(x => `<button class="aktChip${x === k ? " on" : ""}" data-jakt="${x}" aria-pressed="${x === k}">${aktSvg(x)}<span>${AKT[x].n}</span></button>`).join("")}</div>`
      : `<div class="aktRow"><span class="aktChip on">${aktSvg(k)}<span>${AKT[k].n}</span></span></div>`}
    ${tbl}${bar}${!sb ? `<p class="mut" style="font-size:13px;margin:6px 0 0">Sporet har ingen tider, så tempoet kan ikke regnes ut for denne turen.</p>` : ""}</section>`;
}

// Dra på høydeprofilen: viser punktet på kartet og høyde/avstand/klokkeslett
function profScrub(cv, pts, getMap, t0) {
  if (!cv || pts.length < 2) return;
  let mk = null; const d = cv._d;
  const at = ev => { const r = cv.getBoundingClientRect(), x = (ev.clientX - r.left) * cv.width / r.width, D = d[d.length - 1];
    const v = Math.max(0, Math.min(D, (x - 44) / (cv.width - 52) * D)); let lo = 0, hi = d.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; d[m] < v ? lo = m + 1 : hi = m; } return lo; };
  const show = i => { const p = pts[i]; cv._hov = i; jrnProfile(cv, pts, i, t0); const m = getMap(); if (!m || !window.L) return;
    if (!mk) mk = L.circleMarker([p.lat, p.lon], { radius: 8, color: "#fff", weight: 3, fillColor: "#2F6FEB", fillOpacity: 1 }).addTo(m); else mk.setLatLng([p.lat, p.lon]);
    if (m.getBounds && !m.getBounds().contains?.([p.lat, p.lon])) m.panTo([p.lat, p.lon]); };
  const end = () => { jrnProfile(cv, pts, null, t0); if (mk) { mk.remove(); mk = null; } };
  let down = false;
  cv.style.touchAction = "pan-y"; cv.style.cursor = "crosshair";
  cv.addEventListener("pointerdown", ev => { down = true; try { cv.setPointerCapture(ev.pointerId); } catch (e) {} show(at(ev)); });
  cv.addEventListener("pointermove", ev => { if (down || ev.pointerType === "mouse") show(at(ev)); });
  cv.addEventListener("pointerup", () => { down = false; });
  cv.addEventListener("pointercancel", () => { down = false; end(); });
  cv.addEventListener("pointerleave", ev => { if (ev.pointerType === "mouse") end(); });
}
function jrnProfile(cv, pts, hover = null, t0 = null) {
  if (!cv || pts.length < 2) return;
  const g = cv.getContext("2d"), W = cv.width, H = cv.height, css = getComputedStyle(document.documentElement), ink = css.getPropertyValue("--mut").trim() || "#5B6270", acc = "#E4572E";
  const d = cv._d || [0]; if (!cv._d) { for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + C.distM(pts[i - 1], pts[i])); cv._d = d; }
  const el = pts.map(p => p.ele).filter(v => v != null); if (!el.length) { g.fillStyle = ink; g.font = "24px Inter, sans-serif"; g.fillText("Mangler høyder", 20, 40); return; }
  const hasT = pts.some(p => p.ts != null), ph = hasT ? H - 60 : H - 24, lo = Math.min(...el), hi = Math.max(...el), D = d[d.length - 1] || 1;
  const X = v => 44 + (W - 52) * v / D, Y = v => 10 + (ph - 20) * (1 - (v - lo) / Math.max(1, hi - lo));
  g.clearRect(0, 0, W, H); g.font = "20px Inter, sans-serif"; g.fillStyle = ink;
  g.fillText(Math.round(hi) + " m", 0, 24); g.fillText(Math.round(lo) + " m", 0, ph);
  g.beginPath(); pts.forEach((p, i) => { if (p.ele == null) return; i ? g.lineTo(X(d[i]), Y(p.ele)) : g.moveTo(X(d[i]), Y(p.ele)); });
  g.strokeStyle = acc; g.lineWidth = 3; g.stroke(); g.lineTo(X(D), ph); g.lineTo(X(0), ph); g.closePath(); g.fillStyle = "rgba(228,87,46,.15)"; g.fill();
  // Etapper: hver aktivitet i sin farge, med stiplet strek ved byttene
  if (cv._legs && typeof LEGCOL !== "undefined") for (const l of cv._legs) {
    g.beginPath(); let st = false; for (let i = l.i0; i <= Math.min(l.i1, pts.length - 1); i++) { const p = pts[i]; if (p.ele == null) continue; st ? g.lineTo(X(d[i]), Y(p.ele)) : (g.moveTo(X(d[i]), Y(p.ele)), st = true); }
    g.strokeStyle = LEGCOL[l.akt] || acc; g.lineWidth = 4; g.stroke();
    if (l.i0 > 0) { g.save(); g.setLineDash([6, 6]); g.strokeStyle = ink; g.lineWidth = 1.5; g.beginPath(); g.moveTo(X(d[l.i0]), 4); g.lineTo(X(d[l.i0]), ph); g.stroke(); g.restore(); } }
  if (hasT) { // minutter per km som søyler
    const kms = Math.ceil(D / 1000), per = [];
    for (let k = 0; k < kms; k++) { let a = null, b = null; pts.forEach((p, i) => { if (p.ts == null) return; if (d[i] >= k * 1000 && a == null) a = p.ts; if (d[i] <= (k + 1) * 1000) b = p.ts; }); per.push(a != null && b != null && b > a ? (b - a) / 60 : null); }
    const mx = Math.max(1, ...per.filter(Boolean));
    per.forEach((v, k) => { if (v == null) return; const x0 = X(k * 1000) + 1, x1 = X(Math.min(D, (k + 1) * 1000)) - 1, h = 30 * v / mx; g.fillStyle = ink; g.globalAlpha = .45; g.fillRect(x0, H - 20 - h, Math.max(2, x1 - x0), h); g.globalAlpha = 1; });
    g.fillStyle = ink; g.fillText("min per km", 44, H - 2);
  }
  g.fillStyle = ink; g.textAlign = "right"; g.fillText((D / 1000).toFixed(1).replace(".", ",") + " km", W, hasT ? H - 2 : H - 2); g.textAlign = "left";
  if (hover != null && pts[hover]) { const p = pts[hover], x = X(d[hover]);
    g.strokeStyle = "#2F6FEB"; g.lineWidth = 2; g.beginPath(); g.moveTo(x, 4); g.lineTo(x, ph); g.stroke();
    if (p.ele != null) { g.fillStyle = "#2F6FEB"; g.beginPath(); g.arc(x, Y(p.ele), 7, 0, 7); g.fill(); g.strokeStyle = "#fff"; g.lineWidth = 2.5; g.stroke(); }
    const lbl = [(d[hover] / 1000).toFixed(1).replace(".", ",") + " km", p.ele != null ? Math.round(p.ele) + " m" : null, t0 && p.ts != null ? "kl. " + new Date(t0 + p.ts * 1000).toTimeString().slice(0, 5) : null].filter(Boolean).join(" · ");
    g.font = "600 22px Inter, sans-serif"; const w = g.measureText(lbl).width + 20, lx = Math.max(44, Math.min(W - w, x - w / 2));
    g.fillStyle = "rgba(20,24,31,.88)"; g.beginPath(); g.roundRect ? g.roundRect(lx, 0, w, 32, 8) : g.rect(lx, 0, w, 32); g.fill(); g.fillStyle = "#fff"; g.fillText(lbl, lx + 10, 23); }
}
// Bildevisning i karusell: sveip eller piltaster, tekst under bildet
function jrnLightbox(list, start = 0, date) {
  const d = document.createElement("dialog"); d.className = "jLight"; d.setAttribute("aria-label", "Bilder fra turen");
  let hide = false; try { hide = localStorage.getItem("troms1000-lbtxt") === "0"; } catch (e) {}
  d.innerHTML = `<div class="jlTrack" tabindex="0">${list.map((p, i) => `<div class="jlSlide" data-i="${i}"><figure><div class="jlImg"><img alt="${esc(p.cap || "Bilde fra turen")}" src="${p.t || p.d}">${p.taken ? `<span class="jlTime">${takenLbl(p, date)}</span>` : ""}</div>
      <figcaption>${p.taken ? `<span class="pTime">${takenLbl(p, date)}</span>` : ""}${p.cap ? `<span class="jlCap">${esc(p.cap)}</span>` : ""}</figcaption></figure></div>`).join("")}</div>
    <div class="jlBar"><button class="jlNav" data-d="-1" aria-label="Forrige bilde"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><span class="jlCount" aria-live="polite"></span><button class="jlNav" data-d="1" aria-label="Neste bilde"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
      <button class="jlTxt" aria-label="Vis klokkeslett og bildetekst" aria-pressed="${!hide}">Aa</button></div>
    <button class="jlClose" aria-label="Lukk"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
  document.body.appendChild(d); d.showModal();
  const tr = d.querySelector(".jlTrack"), slides = [...d.querySelectorAll(".jlSlide")], loaded = new Set();
  const load = i => { if (i < 0 || i >= list.length || loaded.has(i)) return; loaded.add(i); photoUrl(list[i]).then(u => { if (u) slides[i].querySelector("img").src = u; }); };
  const cur = () => Math.round(tr.scrollLeft / Math.max(1, tr.clientWidth));
  const upd = () => { const i = cur(); d.querySelector(".jlCount").textContent = `${i + 1} / ${list.length}`; load(i); load(i + 1); load(i - 1);
    d.querySelector('[data-d="-1"]').disabled = i === 0; d.querySelector('[data-d="1"]').disabled = i === list.length - 1; };
  const go = i => tr.scrollTo({ left: Math.max(0, Math.min(list.length - 1, i)) * tr.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  let t; tr.addEventListener("scroll", () => { clearTimeout(t); t = setTimeout(upd, 60); });
  d.querySelectorAll(".jlNav").forEach(b => b.onclick = () => go(cur() + +b.dataset.d));
  const setTxt = v => { hide = !v; d.classList.toggle("noTxt", hide); d.querySelector(".jlTxt").setAttribute("aria-pressed", String(v)); try { localStorage.setItem("troms1000-lbtxt", v ? "1" : "0"); } catch (e) {} };
  setTxt(!hide);
  d.querySelector(".jlTxt").onclick = () => setTxt(hide);
  // Trykk på bildet slår tekst og knapper av/på
  tr.addEventListener("click", ev => { if (ev.target.closest(".jlImg")) { setTxt(hide); d.classList.toggle("noUi", hide); } });
  const close = () => { d.close(); d.remove(); };
  d.querySelector(".jlClose").onclick = close; d.addEventListener("cancel", close);
  d.addEventListener("click", ev => { if (ev.target.classList.contains("jlSlide") || ev.target === d) close(); });
  d.addEventListener("keydown", ev => { if (ev.key === "ArrowRight") { ev.preventDefault(); go(cur() + 1); } if (ev.key === "ArrowLeft") { ev.preventDefault(); go(cur() - 1); } });
  if (list.length < 2) d.querySelector(".jlBar").hidden = true;
  requestAnimationFrame(() => { tr.scrollLeft = start * tr.clientWidth; upd(); tr.focus({ preventScroll: true }); });
}
/* ---------- bilder på kart ---------- */
const COMPASS = ["nord", "nordøst", "øst", "sørøst", "sør", "sørvest", "vest", "nordvest"];
const dirName = d => d == null ? "" : "mot " + COMPASS[Math.round(d / 45) % 8];
// Posisjon for et bilde: fra EXIF, ellers fra sporet ut fra klokkeslettet (krever GPX med tider)
function photoPos(p, e, act) {
  if (p.lat != null && p.lon != null) return { lat: p.lat, lon: p.lon, src: "gps" };
  const t0 = e.act?.t0, tk = p.taken ? Date.parse(p.taken) : NaN;
  if (!t0 || isNaN(tk) || !act.some(q => q.ts != null)) return null;
  const s = (tk - t0) / 1000, ts = act.map(q => q.ts);
  const last = ts.reduce((a, v) => v != null ? v : a, null);
  if (s < -600 || s > last + 600) return null;
  let i = ts.findIndex(v => v != null && v >= s); if (i < 0) i = act.length - 1;
  return { lat: act[i].lat, lon: act[i].lon, src: "spor", i };
}
function kmAlong(act, pos) {
  let best = 0, bd = 1e9, d = 0, at = 0;
  act.forEach((q, i) => { if (i) d += C.distM(act[i - 1], q); const x = C.distM(q, pos); if (x < bd) { bd = x; at = d; } });
  return bd < 300 ? at / 1000 : null;
}
async function photoMap(e, list, act) {
  const items = list.map(p => ({ p, pos: photoPos(p, e, act) }));
  let cur = Math.max(0, items.findIndex(x => x.pos)), cone = true; try { cone = localStorage.getItem("troms1000-pmcone") !== "0"; } catch (err) {}
  const v = document.createElement("div"); v.id = "pmView"; v.setAttribute("role", "dialog"); v.setAttribute("aria-label", "Bilder på kart");
  v.innerHTML = `<div class="pmMap" id="pmMap"></div>
    <div class="pmTop"><button class="pmBtn" data-pm="close" aria-label="Tilbake til turen"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><div class="pmTitle">${esc(e.name)} · ${list.length} bilde${list.length > 1 ? "r" : ""}</div>
      <button class="pmBtn" data-pm="cone" aria-label="Vis eller skjul retning" aria-pressed="${cone}"><svg viewBox="0 0 24 24" class="ic" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 20L5 6a12 12 0 0114 0z"/></svg></button></div>
    <aside class="pmSide"><div class="pmPhoto"><button class="pmBig" aria-label="Vis bildet i full skjerm"><img alt=""></button><span class="pmTime"></span><div class="pmCap"></div></div>
      <div class="pmNav"><button class="pmBtn" data-pm="prev" aria-label="Forrige bilde"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button><span class="pmCount" aria-live="polite"></span><button class="pmBtn" data-pm="next" aria-label="Neste bilde"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button></div>
      <div class="pmMeta mut"></div>
      <div class="pmStrip">${items.map((x, i) => `<button class="pmTh${x.pos ? "" : " noPos"}" data-i="${i}" aria-label="Bilde ${i + 1}${x.p.cap ? ": " + esc(x.p.cap) : ""}"><img src="${x.p.t || x.p.d}" alt="" loading="lazy"><span class="pmThTxt"><b>${x.p.taken ? x.p.taken.slice(11, 16) : ""}</b>${x.p.cap ? esc(x.p.cap) : x.pos ? "" : "Uten posisjon"}</span></button>`).join("")}</div></aside>`;
  document.body.appendChild(v); document.body.classList.add("visOn");
  await loadLeaflet();
  const m = L.map("pmMap", { zoomControl: false, attributionControl: true });
  baseLayer(e).addTo(m);
  const line = act.length > 1 ? L.polyline(act.map(q => [q.lat, q.lon]), { color: "#E4572E", weight: 4 }).addTo(m) : null;
  const dots = items.map((x, i) => x.pos ? L.circleMarker([x.pos.lat, x.pos.lon], { radius: 7, color: "#fff", weight: 2.5, fillColor: "#14181F", fillOpacity: 1 }).on("click", () => show(i)).addTo(m) : null);
  let selM = null;
  const selIcon = d => L.divIcon({ className: "pmSel", iconSize: [140, 140], iconAnchor: [70, 70],
    html: `<svg width="140" height="140" viewBox="0 0 140 140" aria-hidden="true">${cone && d != null ? `<g transform="rotate(${d} 70 70)"><path d="M70 70 L38 8 A70 70 0 0 1 102 8 Z" fill="#2F6FEB" fill-opacity=".38" stroke="#2F6FEB" stroke-opacity=".8" stroke-width="1.5"/></g>` : ""}<circle cx="70" cy="70" r="12" fill="#2F6FEB" stroke="#fff" stroke-width="3"/></svg>` });
  const pts = items.filter(x => x.pos).map(x => [x.pos.lat, x.pos.lon]);
  const b = line ? line.getBounds() : pts.length ? L.latLngBounds(pts) : null;
  if (b) { pts.forEach(q => b.extend(q)); m.fitBounds(b, { padding: [24, 24] }); } else m.setView([69.65, 18.95], 10);
  const img = v.querySelector(".pmBig img");
  async function show(i, pan = true) {
    cur = Math.max(0, Math.min(items.length - 1, i)); const x = items[cur], p = x.p;
    img.src = p.t || p.d || ""; img.alt = p.cap || "Bilde fra turen"; photoUrl(p).then(u => { if (items[cur] === x && u) img.src = u; });
    v.querySelector(".pmTime").textContent = [takenLbl(p, e.date), dirName(p.dir)].filter(Boolean).join(" · ");
    v.querySelector(".pmTime").hidden = !v.querySelector(".pmTime").textContent;
    v.querySelector(".pmCap").textContent = p.cap || ""; v.querySelector(".pmCap").hidden = !p.cap;
    v.querySelector(".pmCount").textContent = `${cur + 1} / ${items.length}`;
    v.querySelector('[data-pm="prev"]').disabled = cur === 0; v.querySelector('[data-pm="next"]').disabled = cur === items.length - 1;
    const km = x.pos && act.length > 1 ? kmAlong(act, x.pos) : null;
    v.querySelector(".pmMeta").textContent = x.pos ? [`${x.pos.lat.toFixed(4).replace(".", ",")}° N ${x.pos.lon.toFixed(4).replace(".", ",")}° Ø`, p.alt != null ? `${fmtInt(p.alt)} moh` : null, km != null ? `${km.toFixed(1).replace(".", ",")} km ut i turen` : null, x.pos.src === "spor" ? "plassert etter klokkeslett" : null].filter(Boolean).join(" · ") : "Bildet har ingen posisjon.";
    v.querySelectorAll(".pmTh").forEach((t, k) => { t.classList.toggle("on", k === cur); t.setAttribute("aria-current", k === cur ? "true" : "false"); });
    const th = v.querySelector(`.pmTh[data-i="${cur}"]`); th && th.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    selM && selM.remove(); selM = null;
    if (x.pos) { selM = L.marker([x.pos.lat, x.pos.lon], { icon: selIcon(p.dir), interactive: false, zIndexOffset: 1000 }).addTo(m); if (pan) m.panTo([x.pos.lat, x.pos.lon], { animate: true }); }
  }
  const close = () => { m.remove(); v.remove(); document.body.classList.toggle("visOn", !!$("visView") && !$("visView").hidden); document.removeEventListener("keydown", key); };
  const key = ev => { if (ev.key === "Escape" && !document.querySelector("dialog.jLight")) close(); if (ev.key === "ArrowRight") show(cur + 1); if (ev.key === "ArrowLeft") show(cur - 1); };
  document.addEventListener("keydown", key);
  v.addEventListener("click", ev => {
    const b = ev.target.closest("[data-pm]"), th = ev.target.closest(".pmTh");
    if (th) show(+th.dataset.i);
    if (ev.target.closest(".pmBig")) jrnLightbox(list, cur, e.date);
    if (!b) return;
    if (b.dataset.pm === "close") close();
    if (b.dataset.pm === "prev") show(cur - 1);
    if (b.dataset.pm === "next") show(cur + 1);
    if (b.dataset.pm === "cone") { cone = !cone; b.setAttribute("aria-pressed", cone); try { localStorage.setItem("troms1000-pmcone", cone ? "1" : "0"); } catch (err) {} show(cur, false); }
  });
  // sveip på det store bildet
  let sx = null; const big = v.querySelector(".pmPhoto");
  big.addEventListener("touchstart", ev => { sx = ev.touches[0].clientX; }, { passive: true });
  big.addEventListener("touchend", ev => { if (sx == null) return; const dx = ev.changedTouches[0].clientX - sx; sx = null; if (Math.abs(dx) > 50) { ev.preventDefault(); show(cur + (dx < 0 ? 1 : -1)); } });
  setTimeout(() => m.invalidateSize(), 60); addEventListener("resize", () => m.invalidateSize());
  show(cur, false);
}

// Tekstredigering i full skjerm (erstatter prompt(), som bare gir én linje)
function textEditor(title, value, opts = {}) {
  return new Promise(res => {
    const d = document.createElement("dialog"); d.className = "tEdit" + (opts.small ? " small" : "");
    d.innerHTML = `<form method="dialog"><div class="tEditHead"><button type="button" class="sec" data-x="cancel">Avbryt</button><h2>${esc(title)}</h2><button type="submit" data-x="ok">Lagre</button></div>
      <textarea aria-label="${esc(title)}" placeholder="${esc(opts.placeholder || "")}" ${opts.max ? `maxlength="${opts.max}"` : ""}></textarea></form>`;
    document.body.appendChild(d); const ta = d.querySelector("textarea"); ta.value = value || "";
    const done = v => { d.close(); d.remove(); res(v); };
    d.querySelector("[data-x=cancel]").onclick = () => done(null);
    d.addEventListener("cancel", ev => { ev.preventDefault(); done(null); });
    d.querySelector("form").onsubmit = ev => { ev.preventDefault(); done(ta.value); };
    d.showModal(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length);
  });
}
const copyText = (s, ok) => navigator.clipboard?.writeText(s).then(() => alert(ok)).catch(() => prompt("Kopier:", s)) ?? prompt("Kopier:", s);

/* ---------- personvernsone: skjul starten og/eller slutten av sporet når turen deles ---------- */
const PRIV_OPTS = [[0, "Ikke skjul"], [200, "200 m"], [500, "500 m"], [1000, "1 km"], [2000, "2 km"]];
const privTxt = p => { const a = p?.s ? `start (${PRIV_OPTS.find(o => o[0] === p.s)?.[1] || p.s + " m"})` : "", b = p?.e ? `slutt (${PRIV_OPTS.find(o => o[0] === p.e)?.[1] || p.e + " m"})` : ""; return [a, b].filter(Boolean).join(" og "); };
// Indekser [fra, til) som beholdes når s meter fra starten og e meter fra slutten skjules
function keepRange(pts, sM, eM) {
  let a = 0, b = pts.length, d = 0;
  if (sM) { for (a = 1; a < pts.length; a++) { d += C.distM(pts[a - 1], pts[a]); if (d >= sM) break; } }
  if (eM) { d = 0; for (b = pts.length - 2; b > a; b--) { d += C.distM(pts[b], pts[b + 1]); if (d >= eM) break; } b = b + 1; }
  return b - a >= 2 ? [a, b] : [Math.floor(pts.length / 2) - 1, Math.floor(pts.length / 2) + 1];
}
// Gir en kopi av turen med starten/slutten fjernet fra spor, plan, topper og bildeposisjoner
function trimEntry(e, sM, eM, photos) {
  if (!sM && !eM) return { e, photos };
  const act = decPoly(e.act?.p || ""); if (act.length < 3) return { e, photos };
  const [a, b] = keepRange(act, sM, eM), hidden = [...act.slice(0, a), ...act.slice(b)];
  const inHidden = q => q && q.lat != null && hidden.some(h => C.distM(h, q) < 150);
  const ne = { ...e, act: { ...e.act, p: encPoly(act.slice(a, b)), e: (e.act.e || []).slice(a, b), ts: (e.act.ts || []).length ? e.act.ts.slice(a, b) : [] } };
  if (e.plan?.p) { const pl = decPoly(e.plan.p); const [pa, pb] = keepRange(pl, sM, eM); ne.plan = { ...e.plan, p: encPoly(pl.slice(pa, pb)) }; }
  if (e.cmp) ne.cmp = { ...e.cmp, maxIdx: e.cmp.maxIdx - a, maxDev: e.cmp.maxIdx >= a && e.cmp.maxIdx < b ? e.cmp.maxDev : 0 };
  ne.tops = (e.tops || []).filter(t => !inHidden(t)).map(t => ({ ...t, i: t.i != null ? t.i - a : t.i }));
  const ph = (photos || []).map(p => inHidden(p) ? (({ lat, lon, dir, alt, ...r }) => r)(p) : p);
  return { e: ne, photos: ph };
}
async function privEdit(e) {
  const p = e.priv || {}, sel = (id, v) => `<select id="${id}">${PRIV_OPTS.map(([m, l]) => `<option value="${m}" ${m === (v || 0) ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  const d = document.createElement("dialog"); d.className = "privDlg";
  d.innerHTML = `<form method="dialog"><h2 style="margin:0 0 6px">Skjul start og slutt</h2>
    <p class="mut" style="margin:0 0 12px">Mange turer starter hjemme. Velg hvor mye av starten og slutten som skal skjules når du deler turen med familie og venner. Du og de som var med, ser fortsatt hele sporet.</p>
    <label class="privRow">Skjul starten ${sel("pvS", p.s)}</label><label class="privRow">Skjul slutten ${sel("pvE", p.e)}</label>
    <div class="chips" style="margin-top:14px"><button type="submit" value="ok">Lagre</button><button class="sec" type="submit" value="cancel">Avbryt</button></div></form>`;
  document.body.appendChild(d); d.showModal();
  d.addEventListener("close", async () => { const ok = d.returnValue === "ok", s2 = +d.querySelector("#pvS").value, e2 = +d.querySelector("#pvE").value; d.remove();
    if (!ok) return; try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { priv: { s: s2, e: e2 }, updatedAt: new Date().toISOString() }); } catch (err) { alert(err.message); } });
}
// Spørsmål ved deling: bruk innstillingen per tur, skjul på alle, eller vis hele sporene
function askSharePriv(entries, title, noDur) {
  return new Promise(res => {
    const withP = entries.filter(e => e.priv?.s || e.priv?.e).length;
    const sel = id => `<select id="${id}">${PRIV_OPTS.map(([m, l]) => `<option value="${m}" ${m === 500 ? "selected" : ""}>${l}</option>`).join("")}</select>`;
    const d = document.createElement("dialog"); d.className = "privDlg";
    d.innerHTML = `<form method="dialog"><h2 style="margin:0 0 4px">Vis familie og venner</h2>
      <p class="mut" style="margin:0 0 10px">«${esc(title)}» · ${entries.length} tur${entries.length > 1 ? "er" : ""}. Alle som får lenken, kan se turene, sporene og bildene uten å logge inn. Du kan stoppe den når du vil.</p>
      ${noDur ? "" : `<div style="margin:0 0 10px">${durSel("shDur")}</div>`}
      <fieldset class="dSrc" style="margin:0"><legend>Skjul start og slutt i lenken?</legend>
        <label class="dOpt"><input type="radio" name="pv" value="each" ${withP ? "checked" : ""}> <span><b>Bruk innstillingen på hver tur</b><br><span class="mut">${withP ? `${withP} av ${entries.length} turer har valgt hva som skjules` : "Ingen av turene har valgt noe ennå, så hele sporene vises"}</span></span></label>
        <label class="dOpt"><input type="radio" name="pv" value="all" ${withP ? "" : "checked"}> <span><b>Skjul på ${entries.length > 1 ? "alle turene" : "turen"}</b><br><span class="privInl">Start ${sel("shS")} Slutt ${sel("shE")}</span></span></label>
        <label class="dOpt"><input type="radio" name="pv" value="none"> <span><b>Vis hele sporene</b></span></label>
      </fieldset>
      <div class="chips" style="margin-top:12px"><button type="submit" value="ok">Lag lenke</button><button class="sec" type="submit" value="cancel">Avbryt</button></div></form>`;
    document.body.appendChild(d); d.showModal();
    d.addEventListener("close", () => { const v = d.querySelector("input[name=pv]:checked").value, r = d.returnValue === "ok" ? { mode: v, s: +d.querySelector("#shS").value, e: +d.querySelector("#shE").value, h: +(d.querySelector("#shDur")?.value || SHARE_HOURS) } : null; d.remove(); res(r); });
  });
}

/* ---------- deling i 24 timer, uten innlogging ---------- */
const shareUrl = tok => `${location.origin}${location.pathname}#vis=${tok}`;
async function jrnShare(entries, title) {
  if (!entries.length) return;
  const pv = await askSharePriv(entries, title); if (!pv) return;
  const { doc, setDoc, db, Timestamp } = FB.m, tok = randTok(24), hrs = pv.h || SHARE_HOURS, exp = Timestamp.fromMillis(Date.now() + hrs * 36e5 - 6e4);
  try {
    let n = 0; const snap = [], todo = [];
    for (const e of entries) {
      const zs = pv.mode === "all" ? pv.s : pv.mode === "each" ? (e.priv?.s || 0) : 0, ze = pv.mode === "all" ? pv.e : pv.mode === "each" ? (e.priv?.e || 0) : 0;
      const t = trimEntry(e, zs, ze, (await jrnPhotos(e.id).catch(() => [])).slice(0, 8));
      const ph = [];
      for (const p of t.photos) { if (n >= 60) break; ph.push(`p${n}`); todo.push([`p${n++}`, p]); }
      const { members, names, tripKey: tk, gid, priv, guests, ...rest } = t.e;   // navn på dem som ikke er innlogget deles ikke
      snap.push({ ...rest, names: Object.fromEntries(Object.entries(names || {}).map(([u, nm]) => [u, String(nm).split(" ")[0]])), ph });
    }
    await setDoc(doc(db, "shares", tok), { owner: jrnUid(), ownerName: (FB.user.displayName || "").split(" ")[0], title, exp, created: new Date().toISOString(), entries: snap });
    for (const [id, p] of todo) await sharePhotoPut(tok, id, p);
    JRN.shares.push({ id: tok, title, exp, n }); copyText(shareUrl(tok), `Lenken er kopiert. Den virker i ${durTxt(hrs)}.`); if (!JRN.open) jrnRender();
  } catch (e) { alert("Kunne ikke lage lenken: " + (e.code === "permission-denied" ? "Firestore-reglene for deling er ikke publisert ennå." : e.message)); }
}
async function sharePhotoPut(tok, id, p) {
  const { doc, setDoc, db } = FB.m;
  let d = p.d; if (!d) { try { const u = await photoUrl(p), img = await new Promise((res, rej) => { const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => res(i); i.onerror = rej; i.src = u; }); d = fsVersion(img).url; } catch (err) { d = p.t; } }
      await setDoc(doc(db, "shares", tok, "photos", id), { d, t: p.t, cap: p.cap || "", taken: p.taken || null, ...(p.lat != null ? { lat: p.lat, lon: p.lon } : {}), ...(p.dir != null ? { dir: p.dir } : {}), ...(p.alt != null ? { alt: p.alt } : {}) });
}
async function jrnStopShare(s, quiet) {
  const { doc, deleteDoc, db } = FB.m;
  try { const n = s.entries ? s.entries.reduce((a, e) => a + (e.ph || []).length, 0) : (s.n ?? 60);
    for (let i = 0; i < n; i++) await deleteDoc(doc(db, "shares", s.id, "photos", `p${i}`)).catch(() => {});
    await deleteDoc(doc(db, "shares", s.id)); JRN.shares = JRN.shares.filter(x => x.id !== s.id); if (!quiet && !JRN.open) jrnRender(); }
  catch (e) { if (!quiet) alert(e.message); }
}
// Visning for den som får lenken
async function jrnViewer(tok) {
  const v = $("visView"); v.hidden = false; document.body.classList.add("visOn");
  v.innerHTML = `<div class="visWrap"><p class="mut">Henter turdagboka …</p></div>`;
  try {
    const { doc, getDoc, db } = FB.m, s = await getDoc(doc(db, "shares", tok));
    if (!s.exists()) throw new Error("gone");
    const d = s.data(), left = d.exp.toMillis() - Date.now();
    const days = Math.floor(left / 864e5), hrs = Math.floor(left % 864e5 / 36e5), min = Math.round(left % 36e5 / 6e4);
    if (d.kind === "safety" && typeof safeViewHtml === "function") { document.title = "Turvarsel"; v.innerHTML = safeViewHtml(d, tok); safeViewAfter(d, tok); return; }
    if (d.kind === "trip" && typeof tripViewHtml === "function") { document.title = d.trip?.name || "Turinvitasjon"; v.innerHTML = tripViewHtml(d, tok); tripViewAfter(d, tok); return; }
    if (d.kind === "promo" && typeof promoHtml === "function") { document.title = "Troms 1000+"; v.innerHTML = promoHtml(d); }
    else v.innerHTML = `<div class="visWrap"><header class="visHead"><div><div class="mut">${esc(d.ownerName || "")}${d.ownerName ? " deler" : "Delt"} · lenken virker ${days ? `${days} d ${hrs} t` : `${hrs ? `${hrs} t ` : ""}${min} min`} til</div><h1>${esc(d.title)}</h1></div><a class="btnlike sec" href="${location.pathname}">Åpne Troms 1000+</a></header>
      ${/^Årsrapport \d{4}$/.test(d.title || "") && typeof yearReport === "function" ? `<section class="card">${yearReport(d.entries, d.title.slice(-4))}</section>` : ""}
      ${d.entries.length > 1 ? `<div class="jGrid">${d.entries.map((e, i) => jrnCard({ ...e, id: "v" + i, members: Object.keys(e.names || {}) })).join("")}</div>` : ""}<div id="visDet"></div></div>`;
    const show = async i => { const e = d.entries[i], photos = [];
      for (const id of e.ph || []) { try { const p = await getDoc(doc(db, "shares", tok, "photos", id)); if (p.exists()) photos.push({ id, ...p.data() }); } catch (err) {} }
      await jrnDetail($("visDet"), { ...e, id: "v" + i, photos: photos.map(p => p.id), cover: photos[0]?.id, members: Object.keys(e.names || {}) }, true, photos);
      $("visDet").scrollIntoView({ behavior: "smooth" }); };
    v.querySelectorAll("[data-j]").forEach(c => c.onclick = () => show(+c.dataset.j.slice(1)));
    if (d.kind === "promo") { if (typeof promoAfter === "function") promoAfter(d); }
    else if (d.entries.length === 1) show(0);
  } catch (e) {
    v.innerHTML = `<div class="visWrap"><h1>Lenken virker ikke lenger</h1><p>Delte lenker fra Troms 1000+ virker en begrenset tid, eller til den som delte dem stopper lenken. Be om en ny lenke.</p><a class="btnlike" href="${location.pathname}">Åpne Troms 1000+</a></div>`;
  }
}

/* ---------- mine data: last ned alt og slett meg ---------- */
const pvMsg = t => { const m = $("pvMsg"); if (m) m.textContent = t; };
async function needLogin() { if (FB.user) return true; if (!FB.ok) { alert("Firebase er ikke lastet ennå."); return false; } if (!confirm("Dagboka og turgruppene krever innlogging. Logge inn nå?")) return false; await fbLogin(); return !!FB.user; }
async function pvExport() {
  const out = { laget: new Date().toISOString(), app: "Troms 1000+", lokalt: {}, konto: null };
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("troms1000-") && !/cache|osm|kugo|dataset/i.test(k)) { try { out.lokalt[k] = JSON.parse(localStorage.getItem(k)); } catch (e) { out.lokalt[k] = localStorage.getItem(k); } } } } catch (e) {}
  if (FB.user) {
    pvMsg("Henter dagboka og bildene …");
    out.konto = { navn: FB.user.displayName, epost: FB.user.email, id: FB.user.uid, turgrupper: FB.groups.map(g => ({ id: g.id, navn: g.name, eier: g.owner === FB.user.uid, medlemmer: Object.values(g.names || {}) })), dagbok: [] };
    for (const e of JRN.list) { const ph = await jrnPhotos(e.id).catch(() => []);
      out.konto.dagbok.push({ ...e, bilder: await Promise.all(ph.map(async p => ({ id: p.id, tatt: p.taken, tekst: p.cap, lat: p.lat, lon: p.lon, retning: p.dir, data: p.d || (p.path ? await photoUrl(p) : p.t) }))) }); }
  }
  download(`troms1000-mine-data-${todayYmd()}.json`, JSON.stringify(out, null, 1), "application/json");
  pvMsg(`Lastet ned${FB.user ? `: ${JRN.list.length} dagbokturer` : ""} og alt som ligger på denne enheten.`);
}
function pvGpx() {
  if (!JRN.list.length) { pvMsg("Ingen turer i dagboka."); return; }
  const r = JRN.list.slice().sort((a, b) => a.date.localeCompare(b.date)).map(e => { const pts = decPoly(e.act?.p || ""); pts.forEach((p, i) => { p.ele = e.act.e?.[i] > -9000 ? e.act.e[i] : null; }); return { name: `${e.date} ${e.name}`, season: e.season, pts, dense: pts }; });
  download(`troms1000-dagbok-${todayYmd()}.gpx`, gpxOf(r), "application/gpx+xml"); pvMsg(`${r.length} turer lastet ned som én GPX-fil.`);
}
async function pvDelete() {
  if (!(await needLogin())) return;
  const own = JRN.list.filter(e => e.owner === FB.user.uid).length, other = JRN.list.length - own, grpOwn = FB.groups.filter(g => g.owner === FB.user.uid);
  const txt = `Dette sletter for godt:\n• ${own} dagbokturer du eier, med bilder\n• dine bilder i ${other} turer andre har ført (du fjernes fra turene)\n• delingslenkene dine\n• medlemskapet ditt i ${FB.groups.length} turgruppe${FB.groups.length === 1 ? "" : "r"}${grpOwn.length ? ` (gruppene du eier, gis til et annet medlem, eller slettes hvis du er alene)` : ""}\n• alt som ligger på denne enheten\n• Google-innloggingen din i Troms 1000+\n\nFelles ruter du har laget i grupper med andre, blir liggende.\n\nTa gjerne «Last ned alle mine data» først.`;
  if (!confirm(txt)) return;
  if ((prompt("Skriv SLETT for å bekrefte:") || "").trim().toUpperCase() !== "SLETT") { pvMsg("Ikke slettet."); return; }
  const { doc, deleteDoc, updateDoc, getDocs, collection, query, where, arrayRemove, deleteField, db } = FB.m, me = FB.user.uid, errs = [];
  const delStorage = async p => { if (p?.path) { try { const st = await storageMod(); await st.deleteObject(st.ref(st.storage, p.path)); } catch (e) {} } };
  try {
    pvMsg("Sletter delingslenker …");
    try { const sh = await getDocs(query(collection(db, "shares"), where("owner", "==", me))); for (const d of sh.docs) await jrnStopShare({ id: d.id, ...d.data() }, true); } catch (e) { errs.push("lenker: " + e.message); }
    pvMsg("Sletter dagboka …");
    for (const e of JRN.list.slice()) {
      try { const ph = await jrnPhotos(e.id).catch(() => []);
        if (e.owner === me) { for (const p of ph) { await deleteDoc(doc(db, "journal", e.id, "photos", p.id)).catch(() => {}); await delStorage(p); } await deleteDoc(doc(db, "journal", e.id)); }
        else { const mine = ph.filter(p => p.by === me); for (const p of mine) { await deleteDoc(doc(db, "journal", e.id, "photos", p.id)).catch(() => {}); await delStorage(p); }
          if (mine.length) await updateDoc(doc(db, "journal", e.id), { photos: arrayRemove(...mine.map(p => p.id)), updatedAt: new Date().toISOString() }).catch(() => {});
          await updateDoc(doc(db, "journal", e.id), { members: arrayRemove(me), [`names.${me}`]: deleteField() }); }
      } catch (err) { errs.push(`«${e.name}»: ${err.message}`); }
    }
    pvMsg("Sletter planlagte turer …");
    try { const pt = await getDocs(collection(db, "ptrips", me, "trips")); for (const d of pt.docs) await deleteDoc(d.ref); } catch (e) { errs.push("planlagte turer: " + e.message); }
    pvMsg("Melder deg ut av turgruppene …");
    for (const g of FB.groups.slice()) {
      try { const ref = doc(db, "groups", g.id), rest = (g.members || []).filter(u => u !== me);
        if (g.owner === me && rest.length) await updateDoc(ref, { owner: rest[0], members: arrayRemove(me), [`names.${me}`]: deleteField() });
        else if (g.owner === me) { const rs = await getDocs(collection(db, "groups", g.id, "routes")); for (const r of rs.docs) await deleteDoc(r.ref); await deleteDoc(ref); }
        else await updateDoc(ref, { members: arrayRemove(me), [`names.${me}`]: deleteField() });
      } catch (err) { errs.push(`gruppe «${g.name}»: ${err.message}`); }
    }
    pvMsg("Sletter data på denne enheten …");
    try { Object.keys(localStorage).filter(k => k.startsWith("troms1000-")).forEach(k => localStorage.removeItem(k)); } catch (e) {}
    pvMsg("Sletter innloggingen …");
    try { await FB.user.delete(); }
    catch (e) { if (/requires-recent-login/.test(e.code || "")) { alert("Google krever at du logger inn én gang til for å slette innloggingen."); try { await fbLogin(); await FB.m.auth.currentUser?.delete(); } catch (e2) { errs.push("innlogging: " + e2.message); } } else errs.push("innlogging: " + e.message); }
    try { await FB.m.signOut(FB.m.auth); } catch (e) {}
    pvMsg(errs.length ? `Ferdig, men noe ble ikke slettet: ${errs.join("; ")}` : "Alt er slettet. Takk for at du brukte Troms 1000+.");
    alert(errs.length ? "Slettingen er ferdig, men noe feilet:\n\n" + errs.join("\n") : "Alt er slettet."); location.reload();
  } catch (e) { pvMsg("Noe gikk galt: " + e.message); }
}
if ($("pvExport")) { $("pvExport").onclick = () => pvExport().catch(e => pvMsg("Noe gikk galt: " + e.message)); $("pvGpx").onclick = pvGpx; $("pvDelete").onclick = () => pvDelete(); }

/* ---------- konto under Mer ---------- */
function acctRender() {
  const el = $("acctBody"); if (!el) return;
  if (!window.FIREBASE_CONFIG) { el.textContent = "Innlogging er ikke satt opp."; return; }
  if (!FB.ok) { el.textContent = "Laster …"; return; }
  const u = FB.user;
  if (!u) { el.innerHTML = `<p class="mut" style="margin:0 0 10px">Logg inn med Google for å bruke turgrupper og dagboka, og for å få dem på alle enhetene dine. Private ruter fungerer uten innlogging.</p><button id="acctIn">Logg inn med Google</button>`;
    $("acctIn").onclick = () => fbLogin().catch(e => alert("Innloggingen feilet: " + e.message)); return; }
  const own = JRN.list.filter(e => e.owner === u.uid).length;
  el.innerHTML = `<div class="acctRow">${u.photoURL ? `<img src="${esc(u.photoURL)}" alt="" referrerpolicy="no-referrer">` : ""}<div class="acctWho"><b>${esc(u.displayName || "Innlogget")}</b><span class="mut">${esc(u.email || "")}</span></div>
    <button class="sec" id="acctOut">Logg ut</button></div>
    <p class="mut" style="margin:10px 0 0;font-size:13px">${FB.groups.length} turgruppe${FB.groups.length === 1 ? "" : "r"} · ${JRN.list.length} tur${JRN.list.length === 1 ? "" : "er"} i dagboka${own !== JRN.list.length ? ` (${own} ført av deg)` : ""}. Logger du ut, blir private ruter og innstillinger liggende på denne enheten.</p>`;
  $("acctOut").onclick = async () => { if (!confirm("Logge ut av Troms 1000+ på denne enheten?")) return; try { await FB.m.signOut(FB.m.auth); } catch (e) { alert(e.message); } };
}

/* ---------- oppstart ---------- */
function jrnBoot() {
  const m = location.hash.match(/vis=([\w-]+)/);
  if (m) jrnViewer(m[1]);   // lenken beholdes i adressen, så den overlever «Ny versjon – oppdater» og omlasting
  jrnRender(); acctRender();
}
$("doneF").addEventListener("submit", jrnSaveDone);
$("doneCancel").onclick = () => $("doneDlg").close();
$("doneGpx").onchange = async ev => {
  const f = ev.target.files[0]; if (!f) return;
  try { DONECTX.gpx = parseGpx(await f.text()); const s = trackStats(DONECTX.gpx.pts);
    $("doneGpxInfo").textContent = `${f.name}: ${fmtKm(s.km)} km${s.moving ? `, ${fmtDur(s.moving)} i bevegelse` : ""}${s.start ? `, startet ${s.start.toLocaleString("nb-NO", { dateStyle: "short", timeStyle: "short" })}` : ""}`;
    if (s.start && !DONECTX.trip) { $("doneDate").value = ymd(s.start); $("doneTime").value = s.start.toTimeString().slice(0, 5); }
    if (!$("doneName").value && DONECTX.gpx.name) $("doneName").value = DONECTX.gpx.name;
    document.querySelector("input[name=doneSrc][value=gpx]").checked = true;
  } catch (e) { DONECTX.gpx = null; $("doneGpxInfo").textContent = e.message; }
};
$("donePhotos").onchange = ev => { const n = ev.target.files.length; $("donePhotoInfo").textContent = n ? `${n} bilde${n > 1 ? "r" : ""} valgt${jrnStore() === "fs" ? " · lagres komprimert" : ""}` : ""; };
$("doneRoute").onchange = () => { $("donePlan").disabled = !$("doneRoute").value; $("donePlanLbl").classList.toggle("mut", !$("doneRoute").value); };
if (FB.ok) jrnBoot();
