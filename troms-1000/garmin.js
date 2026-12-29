/* Troms 1000+ – Garmin-innboks
   Henter aktiviteter fra Garmin Personal API via en egen Cloudflare Worker (window.GARMIN_RELAY),
   filtrerer bort det som ikke er toppturer, og legger valgte turer i dagboka.
   Nøkkelen lagres bare i denne nettleseren og sendes bare til Workeren når et nytt token trengs. */
"use strict";
const GM = { tok: null, exp: 0, list: null, err: "", busy: "", per: "30", checking: false, stop: false, prog: "" };
const GMK = { key: "troms1000-garmin-key", ign: "troms1000-gmign", tops: "troms1000-gmtops", filt: "troms1000-gmfilt", dup: "troms1000-gmdup" };
const gmLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const gmSave = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} if (typeof acSync === "function") acSync(); };
const gmKey = () => { try { return localStorage.getItem(GMK.key) || ""; } catch (e) { return ""; } };
const gmRelay = () => String(window.GARMIN_RELAY || "").replace(/\/+$/, "");
const GM_GROUPS = { hike: "Fottur", trail: "Løping", ski: "Topptur på ski", fjell: "Fjellski", xc: "Langrenn", bike: "Sykkel", multi: "Multisport", other: "Annet" };
function gmFilt() {
  const f = { types: ["hike", "trail", "ski", "fjell"], minUp: 300, onlyTops: false, hideDup: true, ...gmLS(GMK.filt, {}) };
  if (!f.v2) { if (f.types.includes("ski") && !f.types.includes("fjell")) f.types.push("fjell"); f.v2 = true; }   // fjellski er ny: med når topptur var valgt
  if (!f.v3) { if (!f.types.includes("multi")) f.types.push("multi"); f.v3 = true; }                                // multisport er ny
  return f;
}
// Periode: "30"/"90" dager eller et årstall
const gmRange = per => per.length === 4 ? [`${per}-01-01`, `${per}-12-31`] : [ymd(new Date(Date.now() - +per * 864e5)), ymd(new Date())];
const gmPerLbl = per => per.length === 4 ? per : `siste ${per} dager`;

// Garmins typeKey → aktivitet i appen
function gmGroup(typeKey, km, up) {
  const t = String(typeKey || "").toLowerCase();
  if (/multi_?sport|triathlon|duathlon|swimrun/.test(t)) return "multi";
  if (/backcountry|ski_tour|splitboard|skimo/.test(t)) return up != null && km && up / km < 45 ? "fjell" : "ski";   // lite stigning per km = fjellski
  if (/cross_country|skate_ski|nordic/.test(t)) return "xc";
  if (/resort|snowboard|ski/.test(t)) return "other";
  if (/hik|walk|mountaineer|trek|climb/.test(t)) return "hike";
  if (/run/.test(t)) return "trail";
  if (/cycl|bik|gravel|ride/.test(t)) return "bike";
  return "other";
}

/* ---------- token og kall ---------- */
function gmJwtExp(tok) {
  try { const p = tok.split(".")[1]; return JSON.parse(atob(p.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(-p.length & 3))).exp * 1000; }
  catch (e) { return Date.now() + 23 * 36e5; }
}
async function gmToken(force) {
  if (!force && GM.tok && GM.exp - Date.now() > 5 * 6e4) return GM.tok;
  if (!force) { try { const s = JSON.parse(sessionStorage.getItem("troms1000-gmtok") || "null"); if (s && s.exp - Date.now() > 5 * 6e4) { GM.tok = s.tok; GM.exp = s.exp; return s.tok; } } catch (e) {} }
  const key = gmKey(); if (!key) throw new Error("Mangler Garmin-nøkkel.");
  const r = await fetch(gmRelay() + "/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key }) });
  const txt = (await r.text()).trim();
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? "Garmin godtok ikke nøkkelen. Den kan være utløpt eller feil limt inn." : `Garmin svarte ${r.status}: ${txt.slice(0, 140)}`);
  GM.tok = txt; GM.exp = gmJwtExp(txt);
  try { sessionStorage.setItem("troms1000-gmtok", JSON.stringify({ tok: GM.tok, exp: GM.exp })); } catch (e) {}
  return GM.tok;
}
async function gmGet(path, type = "json", retry = true) {
  const tok = await gmToken();
  const r = await fetch(gmRelay() + path, { headers: { Authorization: "Bearer " + tok } });
  if (r.status === 401 && retry) { GM.tok = null; try { sessionStorage.removeItem("troms1000-gmtok"); } catch (e) {} await gmToken(true); return gmGet(path, type, false); }
  if (r.status === 429) throw new Error("Garmin sier at vi har spurt for ofte. Prøv igjen om litt.");
  if (!r.ok) throw new Error(`Garmin svarte ${r.status}`);
  return type === "json" ? r.json() : r.arrayBuffer();
}
async function gmActivities(per) {
  const [from, to] = gmRange(per), out = [];
  for (let s = 0; s < 1000; s += 100) {
    if (s) GM.busy = `Henter aktiviteter fra Garmin … ${out.length}`, gmRender();
    const page = await gmGet(`/activities?start=${s}&limit=100&startDate=${from}&endDate=${to}`);
    const arr = Array.isArray(page) ? page : (page?.activityList || page?.activities || []);
    out.push(...arr); if (arr.length < 100) break;
  }
  return out.map(a => ({
    id: String(a.activityId), name: a.activityName || "Aktivitet", type: a.activityType?.typeKey || a.activityTypeDTO?.typeKey || "",
    local: a.startTimeLocal || a.startTimeGMT || "", gmt: a.startTimeGMT || "", km: a.distance != null ? a.distance / 1000 : null, up: a.elevationGain != null ? Math.round(a.elevationGain) : null,
    max: a.maxElevation != null ? Math.round(a.maxElevation) : null, dur: a.movingDuration || a.duration || null,
    lat: a.startLatitude ?? null, lon: a.startLongitude ?? null, elat: a.endLatitude ?? null, elon: a.endLongitude ?? null, el: a.elapsedDuration || a.duration || null
  })).map(a => ({ ...a, date: a.local.slice(0, 10), time: a.local.slice(11, 16), g: gmGroup(a.type, a.km, a.up),
    t0: a.gmt ? Date.parse(a.gmt.replace(" ", "T") + "Z") : Date.parse(a.local.replace(" ", "T")) || null }));
}
// Mulige duplikater uten å laste ned noe: mot dagboka (samme dato, start innen 15 min, eller lik lengde når tid mangler)
// og innad i Garmin (samme tur registrert to ganger). Overlapp i sporene sjekkes når sporet lastes ned (GMK.dup).
function gmMarkDups() {
  const list = GM.list || [], cache = gmLS(GMK.dup, {});
  const jr = JRN.list.filter(e => !e.garmin || !list.some(a => a.id === String(e.garmin)));
  for (const a of list) {
    a.dupJ = null; a.dupG = null;
    for (const e of jr) {
      if (e.date !== a.date) continue;
      const st = startOf(e), dt = st != null && a.t0 ? Math.abs(st - a.t0) / 6e4 : null;
      const km = e.act?.km, sim = km && a.km ? Math.abs(km - a.km) / Math.max(km, a.km) <= .15 : false;
      if ((dt != null && dt <= 15) || (!e.time && !e.act?.t0 && sim)) { a.dupJ = e.name; break; }
    }
    if (!a.dupJ && cache[a.id]) a.dupJ = cache[a.id];
  }
  const by = list.slice().sort((x, y) => (x.t0 || 0) - (y.t0 || 0));
  // Del 1 og del 2: neste aktivitet starter innen 3 timer etter at denne slutter, nær der den sluttet
  for (const a of list) a.part = a.partOf = null;
  for (let i = 1; i < by.length; i++) { const x = by[i - 1], y = by[i];
    if (x.date !== y.date || !x.t0 || !y.t0 || !x.el) continue;
    const gap = y.t0 - (x.t0 + x.el * 1000), near = x.elat != null && y.lat != null ? C.distM({ lat: x.elat, lon: x.elon }, { lat: y.lat, lon: y.lon }) <= 500 : false;
    if (gap >= -6e5 && gap <= 3 * 36e5 && near && !x.part) { x.part = y.id; y.partOf = x.id; } }
  for (let i = 1; i < by.length; i++) { const x = by[i - 1], y = by[i];
    if (x.date === y.date && x.t0 && y.t0 && Math.abs(y.t0 - x.t0) <= 15 * 6e4) { const lo = (y.km || 0) < (x.km || 0) ? y : x, hi = lo === y ? x : y; lo.dupG = hi.name; } }
}

/* ---------- fil: zip → FIT / GPX / TCX → punkter ---------- */
async function gmInflate(raw) {
  if (typeof DecompressionStream !== "function") throw new Error("Nettleseren kan ikke pakke ut filer. Oppdater iOS/nettleseren.");
  return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer());
}
async function gmUnzip(buf) {
  const u = new Uint8Array(buf), dv = new DataView(u.buffer, u.byteOffset, u.byteLength);
  if (u[0] !== 0x50 || u[1] !== 0x4b) return [{ name: "aktivitet", data: u }];
  let e = -1;
  for (let i = u.length - 22; i >= Math.max(0, u.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error("Ødelagt zip-fil fra Garmin.");
  const n = dv.getUint16(e + 10, true), files = []; let p = dv.getUint32(e + 16, true);
  for (let k = 0; k < n; k++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true), raw = u.subarray(start, start + csize);
    files.push({ name, data: method === 0 ? raw : method === 8 ? await gmInflate(raw) : null });
  }
  return files.filter(f => f.data);
}
// Minimal FIT-leser: henter bare record-meldinger (tid, posisjon, høyde)
function parseFit(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), hs = u8[0];
  if (String.fromCharCode(u8[8], u8[9], u8[10], u8[11]) !== ".FIT") throw new Error("Ikke en FIT-fil.");
  const end = Math.min(hs + dv.getUint32(4, true), u8.length), defs = {}, pts = [], sessions = [];
  let p = hs, lastTs = 0;
  const rd = (f, le) => {
    const b = f.type & 0x1f, s = f.size;
    if (s === 1) return b === 1 ? dv.getInt8(p) : u8[p];
    if (s === 2) return b === 3 ? dv.getInt16(p, le) : dv.getUint16(p, le);
    if (s === 4) return b === 5 ? dv.getInt32(p, le) : b === 8 ? dv.getFloat32(p, le) : dv.getUint32(p, le);
    return null;
  };
  const data = (d, cts) => {
    const v = {};
    for (const f of d.fields) { v[f.num] = rd(f, d.le); p += f.size; }
    p += d.devSize;
    let ts = v[253]; if (ts != null && ts !== 0xFFFFFFFF) lastTs = ts; else if (cts != null) ts = cts;
    // Økter (session): én per aktivitet i en multisport-aktivitet
    if (d.gnum === 18) { const s0 = v[2]; if (s0 != null && s0 !== 0xFFFFFFFF) sessions.push({ start: (s0 + 631065600) * 1000, sport: v[5], sub: v[6] }); return; }
    if (d.gnum !== 20) return;
    const la = v[0], lo = v[1]; if (la == null || lo == null || la === 0x7FFFFFFF || lo === 0x7FFFFFFF) return;
    let alt = v[78] != null && v[78] !== 0xFFFFFFFF ? v[78] / 5 - 500 : v[2] != null && v[2] !== 0xFFFF ? v[2] / 5 - 500 : null;
    pts.push({ lat: la * 180 / 2147483648, lon: lo * 180 / 2147483648, ele: alt, t: ts != null ? (ts + 631065600) * 1000 : null });
  };
  while (p < end) {
    const h = u8[p++];
    if (h & 0x80) { // komprimert tidsstempel
      const d = defs[(h >> 5) & 3]; if (!d) throw new Error("Ugyldig FIT-fil.");
      const off = h & 0x1f; let ts = (lastTs & ~0x1f) + off; if (off < (lastTs & 0x1f)) ts += 0x20; lastTs = ts; data(d, ts);
    } else if (h & 0x40) { // definisjon
      const lt = h & 0x0f, dev = h & 0x20; p++; const le = u8[p++] === 0, gnum = le ? dv.getUint16(p, true) : dv.getUint16(p, false); p += 2;
      const nf = u8[p++], fields = []; for (let i = 0; i < nf; i++, p += 3) fields.push({ num: u8[p], size: u8[p + 1], type: u8[p + 2] });
      let devSize = 0; if (dev) { const nd = u8[p++]; for (let i = 0; i < nd; i++, p += 3) devSize += u8[p + 1]; }
      defs[lt] = { le, gnum, fields, devSize };
    } else { const d = defs[h & 0x0f]; if (!d) throw new Error("Ugyldig FIT-fil."); data(d, null); }
  }
  pts.sessions = sessions.sort((a, b) => a.start - b.start);
  return pts;
}
function parseTcx(text) {
  const x = new DOMParser().parseFromString(text, "application/xml");
  return [...x.getElementsByTagName("Trackpoint")].map(tp => {
    const g = n => tp.getElementsByTagName(n)[0]?.textContent; const la = g("LatitudeDegrees"), lo = g("LongitudeDegrees"), al = g("AltitudeMeters"), t = g("Time");
    return { lat: +la, lon: +lo, ele: al != null ? +al : null, t: t ? Date.parse(t) : null };
  }).filter(p => isFinite(p.lat) && isFinite(p.lon) && p.lat);
}
// FIT-sport → aktivitet i appen (3 = bytte/transition gir ingen egen etappe)
const FIT_SPORT = s => s.sport === 2 ? "bike" : s.sport === 1 ? "trail" : s.sport === 12 ? "xc" : s.sport === 13 || s.sport === 14 ? "ski" : s.sport === 3 ? null : "hike";
async function gmTrack(id) {
  const files = await gmUnzip(await gmGet(`/download/${id}`, "buf"));
  const f = files.find(x => /\.fit$/i.test(x.name)) || files.find(x => /\.(gpx|tcx)$/i.test(x.name)) || files[0];
  if (!f) throw new Error("Fant ingen fil i nedlastingen.");
  let pts;
  if (/\.gpx$/i.test(f.name)) pts = parseGpx(new TextDecoder().decode(f.data)).pts;
  else if (/\.tcx$/i.test(f.name)) pts = parseTcx(new TextDecoder().decode(f.data));
  else pts = parseFit(f.data);
  if (pts.length < 2) throw new Error("Aktiviteten har ikke GPS-spor (f.eks. tredemølle eller innendørs).");
  return pts;
}

/* ---------- planlagte turer og dagboka ---------- */
const gmDone = () => new Set(JRN.list.flatMap(e => [e.garmin, ...(e.merged || []).map(m => m.garmin)]).filter(Boolean).map(String));
function gmTrip(a) {
  const same = allTrips().filter(t => t.date === a.date); if (!same.length) return null;
  if (a.lat == null) return same.length === 1 ? same[0] : null;
  let best = null, bd = 1e9;
  for (const t of same) { const pp = planPts(t); const s = pp?.[0] || t.start; if (!s) continue; const d = C.distM({ lat: a.lat, lon: a.lon }, s); if (d < bd) { bd = d; best = t; } }
  return bd < 3000 ? best : null;
}
function gmVisible() {
  const f = gmFilt(), ign = new Set(gmLS(GMK.ign, [])), done = gmDone(), tops = gmLS(GMK.tops, {});
  gmMarkDups();
  return (GM.list || []).filter(a => !ign.has(a.id) && !done.has(a.id) && f.types.includes(a.g) && (a.up == null || a.up >= f.minUp)
    && (!f.onlyTops || (tops[a.id] && tops[a.id].length) || (a.part && tops[a.part]?.length) || (a.partOf && tops[a.partOf]?.length)) && (!f.hideDup || (!a.dupJ && !a.dupG)));
}

/* ---------- visning ---------- */
function gmDlg() {
  let d = $("gmDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "gmDlg"; d.setAttribute("aria-label", "Garmin"); d.innerHTML = `<div id="gmBody"></div>`; document.body.appendChild(d); }
  return d;
}
async function gmOpen() {
  if (typeof needLogin === "function" && !(await needLogin())) return;
  gmDlg().showModal(); gmRender();
  if (gmRelay() && gmKey() && !GM.list && !GM.busy) gmLoad();
}
async function gmLoad() {
  GM.busy = "Henter aktiviteter fra Garmin …"; GM.err = ""; gmRender();
  try { GM.list = await gmActivities(GM.per); }
  catch (e) { GM.err = /Failed to fetch|NetworkError|Load failed/.test(e.message) ? "Fikk ikke kontakt med Garmin-videresenderen. Sjekk at Workeren er publisert og at adressen i firebase-config.js stemmer." : e.message; }
  GM.busy = ""; gmRender();
}
const gmClose = `<button class="sec" id="gmX" aria-label="Lukk" style="width:40px;padding:0"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
function gmRender() {
  const el = $("gmBody"); if (!el) return;
  const head = (sub, t) => `<div class="impHead" style="display:flex;justify-content:space-between;gap:8px"><div><div class="mut">${sub}</div><h2 style="margin:0">${t}</h2></div>${gmClose}</div>`;
  const bind = () => { const x = $("gmX"); if (x) x.onclick = () => gmDlg().close(); };
  if (!gmRelay()) {
    el.innerHTML = head("Garmin", "Videresenderen mangler") + `<p>For å hente turer fra Garmin trengs en liten Cloudflare Worker, slik som for varslene. Koden ligger i <code>troms-1000/garmin-worker.js</code>, og adressen settes som <code>window.GARMIN_RELAY</code> i <code>firebase-config.js</code>. Se README, avsnittet «Garmin: hent turer automatisk».</p>`;
    return bind();
  }
  if (!gmKey()) {
    el.innerHTML = head("Garmin", "Koble til Garmin") + `<ol class="pvList" style="padding-left:20px">
        <li>Gå til <a href="https://connect.garmin.com/modern/settings" target="_blank" rel="noopener">Garmin Connect på nett</a> → Innstillinger → <b>Personal API Key</b> → <b>Create Key</b>.</li>
        <li>Kopier nøkkelen (den vises bare én gang) og lim den inn her.</li></ol>
      <form id="gmKeyForm" autocomplete="on">
        <input type="text" name="username" autocomplete="username" value="Troms 1000+ Garmin" readonly aria-label="Navn i passord-appen" class="gmUser">
        <input type="password" id="gmKeyIn" name="password" placeholder="Lim inn Garmin-nøkkelen, eller velg den fra passord-appen" autocomplete="current-password" style="width:100%">
      </form>
      <p class="mut" style="font-size:13px">Tips: når du lagrer, tilbyr iPhone (eller passord-appen din) å huske nøkkelen som «Troms 1000+ Garmin». Neste gang trykker du i feltet og velger den. Nøkkelen lagres bare i denne nettleseren og sendes kun til videresenderen når appen trenger et nytt token (én gang i døgnet). Den lagres ikke i Firebase eller i Workeren. Du kan slette den her eller i Garmin Connect når som helst.</p>
      <div class="chips"><button id="gmKeySave" type="submit" form="gmKeyForm">Lagre og hent turer</button></div><p class="mut" id="gmMsg" role="status"></p>`;
    $("gmKeyForm").onsubmit = async ev => { ev.preventDefault();   // et ekte skjema, så passord-appen tilbyr å lagre nøkkelen
      const v = $("gmKeyIn").value.trim(); if (v.length < 20) { $("gmMsg").textContent = "Nøkkelen ser for kort ut."; return; }
      try { localStorage.setItem(GMK.key, v); } catch (e) {}
      GM.tok = null; $("gmMsg").textContent = "Sjekker nøkkelen …";
      try { await gmToken(true); gmLoad(); } catch (e) { localStorage.removeItem(GMK.key); $("gmMsg").textContent = e.message; }
    };
    return bind();
  }
  if (GM.busy) { el.innerHTML = head("Garmin", "Innboks") + `<p class="mut">${esc(GM.busy)}</p>`; return bind(); }
  const f = gmFilt(), vis = gmVisible(), tops = gmLS(GMK.tops, {}), all = GM.list || [], ign = new Set(gmLS(GMK.ign, [])), done = gmDone();
  const hidden = all.length - vis.length;
  el.innerHTML = head("Garmin", "Innboks") + (GM.err ? `<p style="color:${/^Stoppet/.test(GM.err) ? "var(--mut)" : "var(--bad)"}">${esc(GM.err)}</p>` : "") + `
    <div class="chips" style="margin:8px 0 4px">${[["30", "30 dager"], ["90", "90 dager"]].map(([d, l]) => `<button data-gd="${d}" class="${GM.per === d ? "" : "sec"}">${l}</button>`).join("")}
      <select id="gmYear" aria-label="År" class="${GM.per.length === 4 ? "on" : ""}"><option value="">År …</option>${Array.from({ length: new Date().getFullYear() - 2009 }, (_, i) => String(new Date().getFullYear() - i)).map(y => `<option ${GM.per === y ? "selected" : ""}>${y}</option>`).join("")}</select></div>
    <div class="chips" role="group" aria-label="Aktiviteter">${Object.entries(GM_GROUPS).map(([k, l]) => `<label class="chk"><input type="checkbox" data-gt="${k}" ${f.types.includes(k) ? "checked" : ""}> ${l}</label>`).join("")}</div>
    <div class="chips"><label class="chk">Minst <select id="gmUp">${[0, 100, 300, 500, 800].map(v => `<option value="${v}" ${f.minUp === v ? "selected" : ""}>${v} hm</option>`).join("")}</select></label>
      <label class="chk"><input type="checkbox" id="gmOnlyTops" ${f.onlyTops ? "checked" : ""}> Bare med topper</label>
      <label class="chk"><input type="checkbox" id="gmHideDup" ${f.hideDup ? "checked" : ""}> Skjul mulige duplikater</label></div>
    <div class="chips">${GM.checking ? `<span class="mut" id="gmProg">${esc(GM.prog || "Sjekker …")}</span><button class="sec" id="gmStop">Stopp</button>` : `<button class="sec" id="gmCheck">Finn topper på sporene</button>`}</div>
    <p class="mut" style="font-size:12px;margin:4px 0 8px">${all.length} aktiviteter hentet (${gmPerLbl(GM.per)})${all.length >= 1000 ? " – viser de første 1000" : ""} · ${vis.length} vises · ${hidden} skjult av filter, ignorert eller allerede i dagboka${ign.size ? ` · <button class="linkBtn" id="gmUnign">vis ${ign.size} ignorerte igjen</button>` : ""}</p>
    <div class="impList">${vis.length ? vis.map(a => { const t = gmTrip(a), tp = tops[a.id];
      return `<div class="impRow" data-ga="${a.id}"><span class="impNo" aria-hidden="true"></span><div class="impTxt">
        <div class="jRow"><b>${esc(a.name)}</b><span class="iP ${a.g === "other" ? "" : "ok"}">${esc(GM_GROUPS[a.g])}</span></div>
        <div class="mut">${a.date ? fmtDate(a.date) + " " + a.date.slice(0, 4) : ""}${a.time ? " kl. " + a.time : ""}${a.km != null ? ` · ${fmtKm(a.km)} km` : ""}${a.up != null ? ` · ↑ ${fmtInt(a.up)} m` : ""}${a.max != null ? ` · høyest ${fmtInt(a.max)} moh` : ""}</div>
        ${t ? `<div class="impWhy">Matcher planlagt tur «${esc(t.name)}»</div>` : ""}
        ${a.part ? `<div class="impWhy">Del 1 – fortsetter i «${esc((GM.list || []).find(x => x.id === a.part)?.name || "")}»</div>` : ""}${a.partOf ? `<div class="impWhy">Del 2 av «${esc((GM.list || []).find(x => x.id === a.partOf)?.name || "")}»</div>` : ""}
        ${a.dupJ ? `<div class="iP warn" style="display:inline-block;margin-top:4px">Mulig duplikat av «${esc(a.dupJ)}» i dagboka</div>` : ""}${a.dupG ? `<div class="iP warn" style="display:inline-block;margin-top:4px">Dobbel i Garmin – samme tur som «${esc(a.dupG)}»</div>` : ""}
        ${tp ? `<div class="mut" style="font-size:13px">${tp.length ? "Topper: " + tp.map(esc).join(", ") : "Ingen topper på sporet"}</div>` : ""}
        <div class="chips" style="margin:6px 0 0">${a.part ? `<button data-gadd="${a.id}" data-gpart="${a.part}">Legg inn som én tur</button><button class="sec" data-gadd="${a.id}">Bare del 1</button>` : `<button data-gadd="${a.id}">Legg i dagboka</button>`}<button class="sec" data-gign="${a.id}">Ignorer</button></div>
        <div class="mut" data-gmsg="${a.id}" role="status" style="font-size:13px"></div></div></div>`; }).join("")
      : `<p class="mut">${all.length ? "Ingen aktiviteter passer filteret." : "Ingen aktiviteter i perioden."}</p>`}</div>
    <p class="mut" style="font-size:12px;margin-top:10px">Turene legges i dagboka med topper, vær og skredvarsel, akkurat som GPX-import. Garmin-nøkkelen ligger bare på denne enheten. <button class="linkBtn" id="gmForget">Fjern nøkkelen</button></p>`;
  bind();
  el.querySelectorAll("[data-gd]").forEach(b => b.onclick = () => { if (GM.checking) return; GM.per = b.dataset.gd; GM.list = null; gmLoad(); });
  $("gmYear").onchange = ev => { if (!ev.target.value || GM.checking) return; GM.per = ev.target.value; GM.list = null; gmLoad(); };
  el.querySelectorAll("[data-gt]").forEach(c => c.onchange = () => { const ff = gmFilt(); ff.types = [...el.querySelectorAll("[data-gt]:checked")].map(x => x.dataset.gt); gmSave(GMK.filt, ff); gmRender(); });
  $("gmUp").onchange = ev => { const ff = gmFilt(); ff.minUp = +ev.target.value; gmSave(GMK.filt, ff); gmRender(); };
  $("gmOnlyTops").onchange = ev => { const ff = gmFilt(); ff.onlyTops = ev.target.checked; gmSave(GMK.filt, ff); gmRender(); };
  $("gmHideDup").onchange = ev => { const ff = gmFilt(); ff.hideDup = ev.target.checked; gmSave(GMK.filt, ff); gmRender(); };
  if ($("gmCheck")) $("gmCheck").onclick = gmCheckTops;
  if ($("gmStop")) $("gmStop").onclick = () => { GM.stop = true; $("gmStop").disabled = true; };
  if ($("gmUnign")) $("gmUnign").onclick = () => { gmSave(GMK.ign, []); gmRender(); };
  $("gmForget").onclick = () => { if (!confirm("Fjerne Garmin-nøkkelen fra denne enheten?")) return; localStorage.removeItem(GMK.key); try { sessionStorage.removeItem("troms1000-gmtok"); } catch (e) {} GM.tok = null; GM.list = null; gmRender(); };
  el.querySelectorAll("[data-gign]").forEach(b => b.onclick = () => { const s = new Set(gmLS(GMK.ign, [])); s.add(b.dataset.gign); gmSave(GMK.ign, [...s]); gmRender(); });
  el.querySelectorAll("[data-gadd]").forEach(b => b.onclick = () => gmAdd(b.dataset.gadd, b, b.dataset.gpart));
}
// Laster ned sporene til aktivitetene som vises og finner topper. Rolig tempo (1,5 s mellom hver), kan stoppes,
// og det som er sjekket huskes på enheten, så neste trykk fortsetter der den slapp.
async function gmCheckTops() {
  if (GM.checking) return; GM.checking = true; GM.stop = false; GM.err = "";
  const cache = gmLS(GMK.tops, {}), dups = gmLS(GMK.dup, {}), todo = gmVisible().filter(a => !(a.id in cache));
  if (!BASETOPS.length) await loadBaseTops();
  const jr = () => JRN.list.map(e => ({ kind: "jrn", date: e.date, start: startOf(e), pts: e.act?.p ? decPoly(e.act.p) : null, label: e.name, ref: e }));
  let i = 0, why = "";
  for (const a of todo) {
    if (GM.stop) { why = `Stoppet. ${todo.length - i} gjenstår – trykk «Finn topper» for å fortsette.`; break; }
    i++; GM.prog = `Sjekker ${i} av ${todo.length} …`; const pe = $("gmProg"); if (pe) pe.textContent = GM.prog;
    try {
      const st = trackStats(await gmTrack(a.id)), tp = await findTops(st.thin, a.date);
      cache[a.id] = tp.map(t => t.n);
      const d = dupCheck({ date: a.date, start: st.start ? st.start.getTime() : a.t0, st }, jr().filter(o => String(o.ref.garmin || "") !== a.id));
      if (d) dups[a.id] = d.o.label;
      gmSave(GMK.tops, cache); gmSave(GMK.dup, dups);
    } catch (e) {
      if (/for ofte|429/.test(e.message)) { why = `Garmin ba oss vente. ${todo.length - i + 1} gjenstår – prøv igjen om noen minutter, så fortsetter den der den slapp.`; break; }
      if (/GPS-spor|Ingen fil|Ikke en FIT/.test(e.message)) { cache[a.id] = []; gmSave(GMK.tops, cache); } // aktivitet uten spor
    }
    if (i < todo.length) await new Promise(r => setTimeout(r, GM.pause ?? 1500));
  }
  GM.checking = false; GM.prog = ""; GM.err = why; gmRender();
}
async function gmAdd(id, btn, partId) {
  const a = (GM.list || []).find(x => x.id === id); if (!a) return;
  const msg = s => { const m = document.querySelector(`[data-gmsg="${id}"]`); if (m) m.textContent = s; };
  btn.disabled = true;
  try {
    msg("Laster ned sporet …");
    let raw = await gmTrack(id), legBounds = null;
    // Multisport fra klokka: én etappe per økt
    if (raw.sessions?.length > 1) { legBounds = raw.sessions.map(x => ({ akt: FIT_SPORT(x), t: x.start })).filter(x => x.akt); }
    if (partId) { msg("Laster ned del 2 …"); const r2 = await gmTrack(partId), p2 = (GM.list || []).find(x => x.id === partId);
      legBounds = [{ akt: a.g !== "other" && a.g !== "multi" ? a.g : "hike", t: raw[0]?.t }, { akt: p2 && p2.g !== "other" && p2.g !== "multi" ? p2.g : "hike", t: r2[0]?.t }];
      raw = [...raw, ...r2]; }
    const st = trackStats(raw);
    const it = { date: a.date || (st.start ? ymd(st.start) : todayYmd()), start: st.start ? st.start.getTime() : null, st };
    const dup = dupCheck(it, JRN.list.map(e => ({ kind: "jrn", date: e.date, start: startOf(e), pts: e.act?.p ? decPoly(e.act.p) : null, label: e.name, ref: e })));
    if (dup && !confirm(`Ser ut som «${dup.o.label}» som allerede ligger i dagboka.\n${dup.reason}\n\nLegge inn likevel?`)) { msg("Ikke lagt inn (duplikat)."); btn.disabled = false; return; }
    const trip = gmTrip(a), plan = trip ? planPts(trip) : null, me = jrnUid();
    const people = trip?.kind === "grp" ? Object.entries(trip.joins || {}).filter(([u]) => u !== me).map(([uid, name]) => ({ uid, name })) : [];
    const akt = a.g !== "other" && a.g !== "multi" ? a.g : (legBounds?.[0]?.akt || null);
    const { entry } = await buildEntry({ rawPts: raw, plan, src: "gpx", trip, name: trip?.name || a.name, date: it.date, time: a.time, people, akt, gtype: a.type, msg });
    if (!entry.tops.length && !confirm(`«${entry.name}» har ingen topper på sporet. Legge den i dagboka likevel?`)) { msg("Ikke lagt inn (ingen topper)."); btn.disabled = false; return; }
    entry.garmin = id;
    if (legBounds && typeof makeLegs === "function") { const er = entryRaw(entry), legs = makeLegs(er, legBounds.map(x => ({ akt: x.akt, i0: x.t ? idxAt(er, x.t) : 0 }))); if (legs) { entry.legs = legs; entry.akt = legMain(legs); } }
    if (partId) { const p2 = (GM.list || []).find(x => x.id === partId); entry.merged = [{ name: p2?.name || "Del 2", time: p2?.time || null, src: "gpx", garmin: partId }]; }
    msg("Lagrer …");
    const { doc, setDoc, collection, db } = FB.m;
    let ref = trip?.kind === "grp" ? doc(db, "journal", `g_${trip.fid}_${trip.id}`) : doc(collection(db, "journal"));
    try { await setDoc(ref, entry); } catch (e) { if (trip?.kind !== "grp") throw e; ref = doc(collection(db, "journal")); await setDoc(ref, entry); }
    if (!JRN.list.some(x => x.id === ref.id)) JRN.list.push({ id: ref.id, ...entry });
    if (entry.gid && entry.members.length > 1 && typeof ntfySend === "function") ntfySend(entry.gid, `📔 ${entry.name} er ført i dagboka`, `${entry.ownerName} førte turen fra Garmin ${fmtDate(entry.date)}.`, location.origin + location.pathname);
    if (typeof mileCheck === "function") mileCheck();
    msg(`Lagt i dagboka${entry.tops.length ? ` med ${entry.tops.length} topp${entry.tops.length > 1 ? "er" : ""}` : ""}.`);
    setTimeout(gmRender, 900);
    if (!JRN.open) jrnRender();
  } catch (e) { msg("Feilet: " + e.message); btn.disabled = false; }
}
