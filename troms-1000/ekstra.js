/* ---------- Turvarsel for alenetur ----------
   shares/{tok} med kind "safety": turen, ruta, forventet hjemme (home) og status. Kontaktpersonen får lenken og ser
   om du har meldt deg hjemme. «Jeg er hjemme» – eller at turen føres i dagboka – setter status til hjemme. */
const SAFE_KEY = "troms1000-safe";
const safeList = () => { try { return JSON.parse(localStorage.getItem(SAFE_KEY) || "[]"); } catch (e) { return []; } };
const safeStore = l => { try { localStorage.setItem(SAFE_KEY, JSON.stringify(l)); } catch (e) {} safeBanner(); };
const hm = iso => new Date(iso).toLocaleTimeString("nb-NO", { hour: "2-digit", minute: "2-digit" });
const dayHm = iso => { const d = new Date(iso); return `${d.toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" })} kl. ${hm(iso)}`; };
function safeAsk(t) {
  if (!FB.user) { needAuth("Logg inn for turvarsel", "Turvarselet lagres på kontoen din, så kontaktpersonen kan følge med via lenken."); return; }
  let d = $("safeDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "safeDlg"; d.setAttribute("aria-labelledby", "safeT"); document.body.appendChild(d); }
  const start = new Date(`${t.date}T${t.time || "08:00"}`), home = new Date(start.getTime() + ((t.durH || 4) + 1) * 36e5);
  const pad = n => String(n).padStart(2, "0"), loc = x => `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
  let phone = ""; try { phone = localStorage.getItem("troms1000-phone") || ""; } catch (e) {}
  d.innerHTML = `<h2 id="safeT" style="margin:0 0 6px">🛟 Turvarsel</h2>
    <p class="mut sm" style="margin-top:0">Du sender en lenke til en kontaktperson. De ser ruta og når du regner med å være hjemme. Har du ikke meldt deg hjemme innen tiden, får de beskjed om å prøve å nå deg.</p>
    <label class="mut sm" for="safeHome">Forventet hjemme</label><input type="datetime-local" id="safeHome" value="${loc(home)}" style="width:100%">
    <label class="mut sm" for="safePhone" style="display:block;margin-top:8px">Telefonnummeret ditt (valgfritt, vises for kontakten)</label><input type="tel" id="safePhone" value="${esc(phone)}" placeholder="+47 …" style="width:100%">
    <label class="mut sm" for="safeNote" style="display:block;margin-top:8px">Melding (valgfritt)</label><input id="safeNote" maxlength="200" placeholder="Parkerer ved …, har med …" style="width:100%">
    <p class="mut sm" id="safeMsg" aria-live="polite"></p>
    <div class="chips"><button id="safeGo">Lag lenke</button><button class="sec" id="safeX">Avbryt</button></div>`;
  d.showModal();
  $("safeX").onclick = () => d.close();
  $("safeGo").onclick = async () => {
    const h = new Date($("safeHome").value);
    if (isNaN(h) || h < new Date()) { $("safeMsg").textContent = "Velg et tidspunkt fram i tid."; return; }
    const ph = $("safePhone").value.trim(); try { localStorage.setItem("troms1000-phone", ph); } catch (e) {}
    const { doc, setDoc, db, Timestamp } = FB.m, tok = randTok(24);
    try {
      await setDoc(doc(db, "shares", tok), { owner: FB.user.uid, ownerName: myName(), kind: "safety", title: t.name || "Tur", created: nowIso(),
        exp: Timestamp.fromMillis(Math.min(h.getTime() + 48 * 36e5, Date.now() + 30 * 864e5 - 6e4)), trip: tripShareData(t), home: h.toISOString(), start: start.toISOString(),
        phone: ph, note: $("safeNote").value.trim(), status: "ute", updatedAt: nowIso() });
    } catch (e) { $("safeMsg").textContent = "Fikk ikke laget lenken: " + e.message; return; }
    safeStore([...safeList().filter(x => x.exp > Date.now()), { tok, name: t.name, home: h.toISOString(), tk: tripKey(t), exp: h.getTime() + 48 * 36e5 }]);
    d.close();
    const url = shareUrl(tok);
    if (navigator.share && matchMedia("(pointer:coarse)").matches) { try { await navigator.share({ title: `Turvarsel: ${t.name}`, text: `Jeg går ${t.name}. Forventet hjemme ${dayHm(h.toISOString())}.`, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
    copyText(url, "Lenken er kopiert. Send den til kontaktpersonen din.");
  };
}
async function safeSet(tok, ch) {
  const { doc, updateDoc, db, Timestamp } = FB.m;
  if (ch.home) ch.exp = Timestamp.fromMillis(Math.min(Date.parse(ch.home) + 48 * 36e5, Date.now() + 30 * 864e5 - 6e4));
  await updateDoc(doc(db, "shares", tok), { ...ch, updatedAt: nowIso() });
}
async function safeHome(tok) {
  try { await safeSet(tok, { status: "hjemme", homeAt: nowIso() }); } catch (e) { alert("Fikk ikke meldt deg hjemme: " + e.message); return; }
  safeStore(safeList().filter(x => x.tok !== tok));
}
// Føres turen i dagboka, er du hjemme
function safeTripLogged(tk) { for (const s of safeList()) if (s.tk && s.tk === tk) safeHome(s.tok); }
function safeBanner() {
  let b = $("safeBar"); const act = safeList().filter(x => x.exp > Date.now());
  if (!act.length) { b && b.remove(); return; }
  if (!b) { b = document.createElement("div"); b.id = "safeBar"; b.className = "safeBar"; b.setAttribute("role", "status"); document.body.appendChild(b); }
  const s = act[0], late = Date.parse(s.home) < Date.now();
  b.classList.toggle("late", late);
  b.innerHTML = `<span>🛟 ${esc(s.name)} · ${late ? "over tiden – " : ""}hjemme ${hm(s.home)}</span><button id="safeOk">Jeg er hjemme</button><button class="sec" id="safeLater">+1 t</button>`;
  $("safeOk").onclick = () => safeHome(s.tok);
  $("safeLater").onclick = async () => { const h = new Date(Math.max(Date.parse(s.home), Date.now()) + 36e5).toISOString();
    try { await safeSet(s.tok, { home: h, status: "ute" }); safeStore(safeList().map(x => x.tok === s.tok ? { ...x, home: h, exp: Date.parse(h) + 48 * 36e5 } : x)); } catch (e) { alert(e.message); } };
}
setInterval(safeBanner, 60000); setTimeout(safeBanner, 1500);
// Visningen for kontaktpersonen
function safeViewHtml(d, tok) {
  const t = d.trip || {}, now = Date.now(), home = Date.parse(d.home), start = Date.parse(d.start || 0), name = esc((d.ownerName || "").split(" ")[0] || "Turgåeren");
  let st;
  if (d.status === "hjemme") st = `<div class="safeSt ok"><b>✓ ${name} er hjemme</b><br>Meldt ${d.homeAt ? dayHm(d.homeAt) : ""}.</div>`;
  else if (now > home) { const m = Math.round((now - home) / 6e4); st = `<div class="safeSt bad"><b>${name} har ikke meldt seg hjemme</b><br>${m < 90 ? `${m} min` : `${Math.round(m / 60)} timer`} over forventet tid (${dayHm(d.home)}).<br>Prøv å ringe${d.phone ? ` <a href="tel:${esc(d.phone)}">${esc(d.phone)}</a>` : ""}. Får du ikke svar og er bekymret, ring 112 og oppgi turen og ruta under.</div>`; }
  else if (now < start) st = `<div class="safeSt"><b>${name} har ikke startet ennå</b><br>Start ${dayHm(d.start)} · forventet hjemme ${dayHm(d.home)}.</div>`;
  else st = `<div class="safeSt"><b>${name} er på tur</b><br>Forventet hjemme ${dayHm(d.home)}.</div>`;
  return `<div class="visWrap"><header class="visHead"><div><div class="mut">Turvarsel</div><h1>${esc(t.name || d.title)}</h1></div></header>
    <section class="card">${st}
      ${d.note ? `<p>«${esc(d.note)}»</p>` : ""}${d.phone ? `<p>📞 <a href="tel:${esc(d.phone)}">${esc(d.phone)}</a></p>` : ""}
      <div class="mut">${t.km != null ? `${String(t.km).replace(".", ",")} km` : ""}${t.up ? ` · ↑ ${t.up} m` : ""}${t.top?.name ? ` · ${esc(t.top.name)}` : ""}${t.start ? ` · start ${t.start.lat.toFixed(4)}, ${t.start.lon.toFixed(4)}` : ""}</div>
      <div class="jMap" id="tvMap" style="margin-top:10px"></div>
      <p class="mut sm">Sida oppdateres av seg selv hvert minutt.</p></section></div>`;
}
function safeViewAfter(d, tok) {
  tripViewAfter({ ...d, trip: d.trip }, tok, true);
  clearInterval(window.__safeT);
  window.__safeT = setInterval(async () => { try { const s = await FB.m.getDoc(FB.m.doc(FB.m.db, "shares", tok)); if (s.exists()) { const v = $("visView"); v.innerHTML = safeViewHtml(s.data(), tok); safeViewAfter(s.data(), tok); } } catch (e) {} }, 60000);
}

/* ---------- søk i dagboka ---------- */
function jrnSearchHit(e, q) {
  if (!q) return true;
  const f = C.fold(q), txt = [e.name, e.text, ...(e.tops || []).map(t => t.n), ...Object.values(e.names || {}), ...(e.guests || []).map(g => g?.n || g?.name || g), ...(e.dogs || []).map(g => g?.n || g?.name || g)].filter(Boolean).map(s => C.fold(String(s))).join(" | ");
  return f.split(/\s+/).every(w => txt.includes(w));
}

/* ---------- mål: neste topper og varsel når noen går forbi deg ---------- */
let GPOS = null;
async function goalNearest(g, el) {
  const me = new Set(goalDoneIdx(g)), tops = (g.tops || []).map((t, i) => ({ ...t, i })).filter(t => !me.has(t.i) && t.lat != null);
  if (!tops.length) { el.innerHTML = `<p class="mut">Du har gått alle toppene med posisjon 🎉</p>`; return; }
  const mc = typeof MAP !== "undefined" && MAP && MAP.getCenter ? MAP.getCenter() : null, ref = GPOS || (mc ? { lat: mc.lat, lon: mc.lng } : null);
  tops.forEach(t => t.d = ref ? C.distM(ref, t) : null);
  tops.sort((a, b) => ref ? a.d - b.d : (b.h || 0) - (a.h || 0));
  el.innerHTML = `<div class="mut sm" style="margin-bottom:4px">${GPOS ? "Nærmest der du er" : ref ? "Nærmest midten av kartet" : "Høyeste først"} · <button class="linkBtn" id="glPos">📍 Fra der jeg er</button></div>`
    + tops.slice(0, 5).map(t => `<div class="glRow"><span class="hDot"></span><span class="hN">${esc(t.n)}</span><span class="hH">${t.h ? Math.round(t.h) : ""}${t.d != null ? ` · ${(t.d / 1000).toFixed(t.d < 1e4 ? 1 : 0).replace(".", ",")} km` : ""}</span><button class="sec sm" data-np="${t.i}">Planlegg hit</button></div>`).join("");
  $("glPos").onclick = () => { if (!navigator.geolocation) return; $("glPos").textContent = "Finner deg …";
    navigator.geolocation.getCurrentPosition(p => { GPOS = { lat: p.coords.latitude, lon: p.coords.longitude }; goalNearest(g, el); }, e => { $("glPos").textContent = "Fant ikke posisjonen"; }, { timeout: 10000, maximumAge: 300000 }); };
  el.querySelectorAll("[data-np]").forEach(b => b.onclick = () => goalPlanTo(g, g.tops[+b.dataset.np]));
}
// Ny rute med toppen som mål: start fra der du er (hvis kjent), og tegn videre
function goalPlanTo(g, t) {
  $("goalDlg")?.close();
  if (DRAW.pts.length && !confirm(DRAW.id || DRAW.fid ? "Lukke ruta som er åpen og starte en ny?" : "Forkaste ruta du tegner? Den er ikke lagret.")) return;
  DRAW.pts = []; DRAW.back = false; DRAW.akt = null; DRAW.id = null; DRAW.gid = DRAW.fid = null;
  $("drawName").value = DRAW.name = t.n; saveDraw(); drawRoutes();
  showTab("plan");
  setTimeout(() => {
    if (GPOS) addPt({ lat: GPOS.lat, lon: GPOS.lon });
    addPt({ lat: t.lat, lon: t.lon, name: `${t.n}${t.h ? " " + Math.round(t.h) : ""}`, ele: t.h || null });
    if (typeof MAP !== "undefined" && MAP) MAP.setView([t.lat, t.lon], 13);
    if (!DRAW.on) $("drawBtn").click();
    $("drawStat").textContent = GPOS ? `Ruta går fra der du er til ${t.n}. Flytt og legg til punkter for å justere.` : `${t.n} er lagt inn. Trykk i kartet der du vil starte, så tegnes ruta dit.`;
  }, 400);
}
const GPASS_KEY = "troms1000-goalpass";
function goalPassCheck() {
  if (!FB.user) return [];
  const me = FB.user.uid; let seen = {}; try { seen = JSON.parse(localStorage.getItem(GPASS_KEY) || "{}"); } catch (e) {}
  const msgs = [];
  for (const g of goalList()) {
    if (!goalIsMember(g)) continue;
    const mine = g.prog?.[me]?.n ?? goalDoneIdx(g).length, prev = seen[g.id] || {}, now = {};
    for (const [u, p] of Object.entries(g.prog || {})) { if (u === me || !(g.members || []).includes(u)) continue; now[u] = p.n || 0;
      if (prev[u] != null && prev.__me != null && prev[u] <= prev.__me && now[u] > mine) msgs.push({ g, u, name: (g.names?.[u] || "Noen").split(" ")[0], n: now[u], mine }); }
    now.__me = mine; seen[g.id] = now;
  }
  try { localStorage.setItem(GPASS_KEY, JSON.stringify(seen)); } catch (e) {}
  for (const m of msgs) {
    const txt = `${m.name} gikk forbi deg i «${m.g.name}»: ${m.n} mot dine ${m.mine}.`;
    goalToast(txt, m.g.id);
    try { if ("Notification" in window && Notification.permission === "granted" && document.hidden) new Notification("Troms 1000+", { body: txt, tag: "goal-" + m.g.id }); } catch (e) {}
  }
  return msgs;
}
function goalToast(txt, id) {
  const t = document.createElement("div"); t.className = "goalToast"; t.setAttribute("role", "status");
  t.innerHTML = `<span>🏁 ${esc(txt)}</span><button class="sec sm">Vis</button>`;
  t.querySelector("button").onclick = () => { t.remove(); goalOpen(id); };
  document.body.appendChild(t); setTimeout(() => t.remove(), 12000);
}

/* ---------- værvindu: beste dag de neste 7 dagene for en planlagt tur ---------- */
function wxWindow(series, day, t) {
  const s0 = new Date(`${day}T${t.time || "08:00"}`).getTime(), s1 = s0 + Math.max(2, t.durH || 4) * 36e5;
  const pts = series.filter(x => { const ms = Date.parse(x.time); return ms >= s0 - 36e5 && ms <= s1 + 36e5; });
  if (!pts.length) return null;
  let wind = 0, gust = 0, mm = 0, syms = [];
  for (const p of pts) { const i = p.data.instant.details; wind += i.wind_speed; gust = Math.max(gust, i.wind_speed_of_gust ?? i.wind_speed * 1.5);
    const n = p.data.next_1_hours || p.data.next_6_hours; if (n) { mm += (n.details?.precipitation_amount || 0) * (p.data.next_1_hours ? 1 : Math.min(1, (s1 - s0) / 6 / 36e5)); syms.push(n.summary?.symbol_code || ""); } }
  wind /= pts.length;
  const sym = syms.find(x => /thunder/.test(x)) || syms.find(x => /snow|sleet|rain/.test(x)) || syms[Math.floor(syms.length / 2)] || "";
  const score = wind + Math.max(0, gust - 12) * .5 + mm * 1.5 + (/thunder/.test(sym) ? 6 : 0) + (/fog/.test(sym) ? 2 : 0);
  return { wind: Math.round(wind), gust: Math.round(gust), mm: Math.round(mm * 10) / 10, sym, score };
}
async function wxWin(t, el) {
  el.innerHTML = `<span class="mut">Henter vær for de neste dagene …</span>`;
  try {
    const p = t.top?.lat != null ? t.top : t.start, series = await weather(p);
    const days = [...Array(7)].map((_, i) => ymd(new Date(Date.now() + i * 864e5)));
    const res = days.map(d => ({ d, w: wxWindow(series, d, t) })).filter(x => x.w);
    if (inAvSeason(t.date)) for (const x of res.slice(0, 3)) { try { const a = await avalanche(p, x.d); if (a) { x.av = +a.DangerLevel || 0; if (x.av >= 3) x.w.score += 6; } } catch (e) {} }
    if (!res.length) { el.innerHTML = `<span class="mut">Yr har ikke varsel for tidspunktet.</span>`; return; }
    const best = res.reduce((a, b) => b.w.score < a.w.score ? b : a);
    el.innerHTML = `<div class="wxWin">${res.map(x => { const c = x.w.score <= 6 ? "good" : x.w.score <= 12 ? "ok" : "bad";
      return `<div class="wxDay ${c}${x.d === t.date ? " plan" : ""}${x === best ? " best" : ""}" title="Vind ${x.w.wind} m/s, kast ${x.w.gust}, ${x.w.mm} mm"><b>${new Date(x.d + "T12:00").toLocaleDateString("nb-NO", { weekday: "short" })}</b><span>${WXICON(x.w.sym)}</span><small>${x.w.wind} m/s</small><small>${x.w.mm} mm</small>${x.av ? `<small class="av" style="background:${AVCOL[x.av]}">${x.av}</small>` : ""}</div>`; }).join("")}</div>
      <div class="mut sm">Beste dag kl. ${esc(t.time || "08:00")}–ca. ${Math.round((+((t.time || "08:00").slice(0, 2))) + (t.durH || 4))}: <b>${new Date(best.d + "T12:00").toLocaleDateString("nb-NO", { weekday: "long", day: "numeric", month: "short" })}</b>${best.d === t.date ? " – samme dag som planlagt 👍" : ""}. Vind, nedbør${inAvSeason(t.date) ? " og skredfare (3 dager fram)" : ""} på ${esc(t.top?.name || "toppen")}. Data fra Yr${inAvSeason(t.date) ? " og Varsom" : ""}.</div>`;
  } catch (e) { el.innerHTML = `<span class="mut">Fikk ikke hentet været: ${esc(e.message)}</span>`; }
}

/* ---------- Abonnert kalender ----------
   Appen lager en kalenderfil med de planlagte turene dine (private, i turgruppene og invitasjoner) og sender den
   til Cloudflare-workeren. Kalenderappen henter den fra en hemmelig adresse og oppdaterer seg selv. */
const CALK = { on: "troms1000-calon", url: "troms1000-calurl", hash: "troms1000-calhash" };
const calGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const calSet = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch (e) {} };
function calIcsAll(empty) {
  const from = ymd(new Date(Date.now() - 60 * 864e5)), stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15) + "Z";
  const trips = empty ? [] : allTrips().filter(t => t.date >= from && t.start && t.kind !== "jrn");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Troms 1000//Turplanlegger//NO", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "X-WR-CALNAME:Troms 1000+ turer", "X-WR-TIMEZONE:Europe/Oslo",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    "BEGIN:VTIMEZONE", "TZID:Europe/Oslo", "BEGIN:STANDARD", "DTSTART:19701025T030000", "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU", "TZOFFSETFROM:+0200", "TZOFFSETTO:+0100", "END:STANDARD",
    "BEGIN:DAYLIGHT", "DTSTART:19700329T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU", "TZOFFSETFROM:+0100", "TZOFFSETTO:+0200", "END:DAYLIGHT", "END:VTIMEZONE"];
  for (const t of trips) { let v; try { v = tripEvent(t); } catch (e) { continue; }
    lines.push("BEGIN:VEVENT", "UID:" + v.uid, "DTSTAMP:" + stamp, `DTSTART;TZID=Europe/Oslo:${icsDate(v.s)}`, `DTEND;TZID=Europe/Oslo:${icsDate(v.e)}`,
      "SUMMARY:" + icsEsc((t.kind === "grp" ? "👥 " : t.invited ? "✉️ " : "🥾 ") + v.title), "DESCRIPTION:" + icsEsc(v.desc + `\nÅpne Troms 1000+: ${location.origin}${location.pathname}`), "LOCATION:" + icsEsc(v.loc), `GEO:${t.start.lat};${t.start.lon}`, "END:VEVENT"); }
  lines.push("END:VCALENDAR");
  return lines.map(fold75).join("\r\n") + "\r\n";
}
let CALT = null;
function calSchedule() { if (calGet(CALK.on) !== "1") return; clearTimeout(CALT); CALT = setTimeout(() => calPush(), 3000); }
async function calCall(path, method, body) {
  const idt = await FB.user.getIdToken();
  const r = await fetch(window.GARMIN_RELAY.replace(/\/$/, "") + path, { method, headers: { Authorization: "Firebase " + idt, "Content-Type": "text/calendar; charset=utf-8" }, body });
  if (!r.ok) throw new Error(r.status === 503 ? "Kalenderen er ikke satt opp i Cloudflare ennå." : r.status === 401 ? "Innloggingen ble ikke godtatt – prøv å logge inn på nytt." : `Feil ${r.status}`);
  return r.json();
}
async function calPush(force, empty) {
  if (!FB.user || !window.GARMIN_RELAY || (!empty && calGet(CALK.on) !== "1")) return;
  const ics = calIcsAll(empty), h = String(ics.replace(/DTSTAMP:\S+/g, "").length) + ":" + [...ics.replace(/DTSTAMP:\S+/g, "")].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  if (!force && h === calGet(CALK.hash)) return;
  const j = await calCall("/cal", "PUT", ics);
  calSet(CALK.hash, empty ? null : h); if (j.url) calSet(CALK.url, j.url);
  return j;
}
function calCard() {
  let c = $("calCard");
  if (!c) { const after = $("rvCard") || $("privCard"); if (!after) return; after.insertAdjacentHTML("beforebegin", `<section class="card" id="calCard"></section>`); c = $("calCard"); }
  if (!FB.user || !window.GARMIN_RELAY) { c.hidden = true; return; } c.hidden = false;
  const on = calGet(CALK.on) === "1", url = calGet(CALK.url) || "", web = url.replace(/^https?:/, "webcal:");
  c.innerHTML = `<h2>Turene i kalenderen din</h2>` + (on && url ? `
    <p class="mut sm" style="margin-top:0">Abonner på denne lenken, så kommer de planlagte turene dine i kalenderen og oppdateres av seg selv. Hold lenken for deg selv.</p>
    <div class="linkRow"><input readonly value="${esc(url)}" style="flex:1" aria-label="Kalenderlenke"><button class="sec" id="calCopy">Kopier</button></div>
    <div class="chips"><a class="btnlike" href="${esc(web)}">📅 Legg til i Kalender (iPhone/Mac)</a></div>
    <details><summary class="mut">Google Kalender</summary><ol class="mut sm"><li>Åpne Google Kalender på PC.</li><li>Ved «Andre kalendere»: ＋ → Fra URL.</li><li>Lim inn lenken og trykk «Legg til kalender». Den vises da også i Google Kalender på telefonen.</li></ol>
      <p class="mut sm">Google oppdaterer abonnerte kalendere bare hver 8.–24. time. iPhone kan stilles til hvert 5. minutt under Innstillinger → Kalender → Kontoer → Hent nye data.</p></details>
    <div class="chips"><button class="sec" id="calNew">Lag ny lenke</button><button class="sec" id="calOff">Slå av</button></div>`
    : `<p class="mut sm" style="margin-top:0">Få de planlagte turene dine – private, i turgruppene og invitasjoner – inn i iPhone-kalenderen eller Google Kalender. De oppdateres av seg selv når turer endres.</p>
    <button id="calOn">Lag kalenderlenke</button>`) + `<p class="mut sm" id="calMsg" role="status"></p>`;
  const msg = t => { $("calMsg").textContent = t; };
  if ($("calOn")) $("calOn").onclick = async () => { msg("Lager lenken …"); calSet(CALK.on, "1"); try { await calPush(true); calCard(); } catch (e) { calSet(CALK.on, null); msg(e.message); } };
  if ($("calCopy")) $("calCopy").onclick = () => copyText(url, "Kalenderlenken er kopiert.");
  if ($("calNew")) $("calNew").onclick = async () => { if (!confirm("Lage ny lenke? Den gamle slutter å virke, og du må abonnere på nytt.")) return; try { const j = await calCall("/cal/ny", "POST"); if (j.url) calSet(CALK.url, j.url); calCard(); } catch (e) { msg(e.message); } };
  if ($("calOff")) $("calOff").onclick = async () => { if (!confirm("Slå av kalenderen? Turene forsvinner fra kalenderen ved neste oppdatering.")) return; try { await calPush(true, true); } catch (e) {} calSet(CALK.on, null); calSet(CALK.url, null); calCard(); };
}
