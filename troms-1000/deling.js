/* ---------- Deling: ruter i skyen, delt med opptil 5 turgrupper ----------
   Alle ruter ligger i routes/{id} med en eier. «Mine ruter» = rutene du eier, like på alle enheter.
   En rute deles ved å sette groups: [gid, …]. Gruppa får en peker i groups/{gid}/shared/{kind}_{id},
   så medlemmene finner den (Firestore-reglene sjekker medlemskap i hver av de opptil 5 gruppene).
   Gamle grupperuter (groups/{gid}/routes) flyttes hit av seg selv første gang noen i gruppa åpner appen. */
const MAXG = 5;
const RT = { uid: null, own: null, first: true, doc: {}, sync: {}, groupsOf: {}, ptr: {}, ptrUnsub: {}, sdoc: {}, docUnsub: {}, legacy: {}, legUnsub: {}, moving: new Set() };
let RTKNOWN = new Set(); try { RTKNOWN = new Set(JSON.parse(localStorage.getItem("troms1000-routes-sky") || "[]")); } catch (e) {}
const rtKnownSave = () => { try { localStorage.setItem("troms1000-routes-sky", JSON.stringify([...RTKNOWN])); } catch (e) {} };
const rtLocalSave = () => { try { localStorage.setItem("troms1000-routes", JSON.stringify(ROUTES)); } catch (e) {} };
const myName = () => FB.user?.displayName || FB.user?.email || "";

function rtEncode(r) {
  const pts = r.pts || [], c = ctlInfo(pts);
  return { name: r.name || "Rute", season: r.season || "", akt: r.akt || aktOf(r), down: r.down ?? null, max: r.max ?? null,
    p: encPoly(pts), w: pts.map((p, i) => p.name ? { i, n: p.name } : null).filter(Boolean), ci: c.ci ?? null, sn: c.sn ?? null, rb: c.rb ?? -1,
    km: r.km ?? +(trackLen(pts) / 1000).toFixed(1), up: r.up ?? null, tops: r.tops || [], created: r.created || "", updated: r.updated || "",
    groups: (r.groups || []).slice(0, MAXG) };
}
const stamp = s => (s || "").slice(0, 16).replace("T", " ");
function rtDecode(d) {
  return { id: d.id, name: d.name || "Rute", season: d.season || "", akt: d.akt || null, pts: fbPts(d), km: d.km, up: d.up ?? null, down: d.down ?? null, max: d.max ?? null,
    tops: d.tops || [], created: d.created || stamp(d.createdAt), updated: d.updated || stamp(d.updatedAt), groups: d.groups || [] };
}
const rtHash = r => JSON.stringify(rtEncode(r));
const isMine = r => !!r && !!FB.user && r.owner === FB.user.uid;
const grpName = gid => FB.groups.find(g => g.id === gid)?.name || "gruppe";
const groupsLabel = gs => (gs || []).map(grpName).join(", ");

// Pekere i gruppene: legg til / fjern når delingen endres
function ptrSync(kind, id, prev, next) {
  if (!FB.user || !FB.m) return Promise.resolve();
  const { doc, setDoc, deleteDoc, db } = FB.m, ps = [];
  for (const g of next) if (!prev.includes(g)) ps.push(setDoc(doc(db, "groups", g, "shared", `${kind}_${id}`), { kind, id, by: FB.user.uid, byName: myName(), at: nowIso() }).catch(e => console.warn("peker:", e.message)));
  for (const g of prev) if (!next.includes(g)) ps.push(deleteDoc(doc(db, "groups", g, "shared", `${kind}_${id}`)).catch(() => {}));
  return Promise.all(ps);
}

// Skriv endrede «Mine ruter» til skyen (kalles fra saveRoutes)
function rtSync() {
  if (!FB.user || !FB.m || RT.uid !== FB.user.uid || RT.first) return;
  const { doc, setDoc, deleteDoc, db } = FB.m, me = FB.user.uid, ids = new Set();
  for (const r of ROUTES) {
    ids.add(r.id);
    const enc = rtEncode(r), h = JSON.stringify(enc); if (RT.sync[r.id] === h) continue;
    const prevG = RT.groupsOf[r.id] || [], fresh = !RTKNOWN.has(r.id);
    RT.sync[r.id] = h; RT.groupsOf[r.id] = enc.groups; RTKNOWN.add(r.id);
    const data = { ...enc, owner: me, ownerName: myName(), updatedAt: nowIso(), updatedBy: me, updatedByName: myName() };
    if (fresh) Object.assign(data, { createdAt: data.updatedAt, createdBy: me, createdByName: myName() });
    setDoc(doc(db, "routes", r.id), data, { merge: true }).then(() => ptrSync("route", r.id, prevG, enc.groups))
      .then(() => { if (enc.groups.some(g => !prevG.includes(g))) for (const g of enc.groups.filter(x => !prevG.includes(x))) ntfySend(g, `🧭 Delt rute: ${r.name}`, `${myName()} delte ${r.name} (${enc.km} km${enc.up ? `, ↑ ${enc.up} m` : ""}).`, frLink(g, r.id)); })
      .catch(e => { delete RT.sync[r.id]; RT.groupsOf[r.id] = prevG; console.warn("rute:", e.message); });
  }
  for (const id of Object.keys(RT.sync)) if (!ids.has(id)) {
    const g = RT.groupsOf[id] || []; delete RT.sync[id]; delete RT.groupsOf[id]; RTKNOWN.delete(id);
    deleteDoc(doc(db, "routes", id)).then(() => ptrSync("route", id, g, [])).catch(e => console.warn("slett rute:", e.message));
  }
  rtKnownSave();
}

// Lytt på egne ruter og gruppenes pekere. Kalles når innlogging eller gruppelista endres.
function rtWatch() {
  const uid = FB.user?.uid || null;
  if (RT.uid !== uid) {
    RT.own && RT.own(); RT.own = null; RT.uid = uid; RT.first = true; RT.doc = {}; RT.sync = {}; RT.groupsOf = {};
    if (uid && FB.m) {
      const { collection, query, where, onSnapshot, db } = FB.m;
      RT.own = onSnapshot(query(collection(db, "routes"), where("owner", "==", uid)), snap => {
        const cloud = snap.docs.map(d => ({ id: d.id, ...d.data() })), ids = new Set(cloud.map(d => d.id));
        RT.doc = {}; cloud.forEach(d => RT.doc[d.id] = d);
        let local;
        if (RT.first) { RT.first = false; local = ROUTES.filter(r => !ids.has(r.id) && !RTKNOWN.has(r.id)); }   // bare her: nye lastes opp, slettet andre steder droppes
        else local = ROUTES.filter(r => !ids.has(r.id) && !RTKNOWN.has(r.id));
        const dec = cloud.map(rtDecode).sort((a, b) => (b.updated || "").localeCompare(a.updated || ""));
        RT.sync = {}; RT.groupsOf = {}; for (const r of dec) { RT.sync[r.id] = rtHash(r); RT.groupsOf[r.id] = r.groups; }
        RTKNOWN = new Set(ids); rtKnownSave();
        ROUTES = [...local, ...dec];
        rtLocalSave(); listRoutes(); drawRoutes(); rtShared();
        if (local.length) rtSync();
        if (DRAW.id && !ROUTES.some(r => r.id === DRAW.id)) DRAW.id = null;
        ctxRender();
      }, e => console.warn("ruter:", e.message));
    }
  }
  rtWatchGroups();
}
function rtWatchGroups() {
  const want = new Set(FB.user && FB.m ? FB.groups.map(g => g.id) : []);
  for (const gid of Object.keys(RT.ptrUnsub)) if (!want.has(gid)) {
    RT.ptrUnsub[gid](); delete RT.ptrUnsub[gid]; delete RT.ptr[gid];
    RT.legUnsub[gid]?.(); delete RT.legUnsub[gid]; delete RT.legacy[gid];
  }
  if (want.size) {
    const { collection, onSnapshot, db } = FB.m;
    for (const gid of want) if (!RT.ptrUnsub[gid]) {
      RT.ptrUnsub[gid] = onSnapshot(collection(db, "groups", gid, "shared"), snap => { RT.ptr[gid] = snap.docs.map(d => d.data()); rtDocsWatch(); if (typeof sharedChanged === "function") sharedChanged(); }, e => console.warn("delt:", e.message));
      RT.legUnsub[gid] = onSnapshot(collection(db, "groups", gid, "routes"), snap => { RT.legacy[gid] = snap.docs.map(d => ({ id: d.id, ...d.data(), _lg: gid })); rtMigrate(gid); rtShared(); }, e => console.warn("gamle ruter:", e.message));
    }
  }
  rtDocsWatch();
}
const sharedIds = kind => { const s = new Set(); for (const list of Object.values(RT.ptr)) for (const p of list) if (p.kind === kind) s.add(p.id); return s; };
function rtDocsWatch() {
  const want = sharedIds("route");
  for (const id of Object.keys(RT.docUnsub)) if (!want.has(id)) { RT.docUnsub[id](); delete RT.docUnsub[id]; delete RT.sdoc[id]; }
  if (want.size && FB.m) {
    const { doc, onSnapshot, db } = FB.m;
    for (const id of want) if (!RT.docUnsub[id]) RT.docUnsub[id] = onSnapshot(doc(db, "routes", id), d => { if (!RT.docUnsub[id]) return; if (d.exists()) RT.sdoc[id] = { id, ...d.data() }; else delete RT.sdoc[id]; rtShared(); }, () => { delete RT.sdoc[id]; rtShared(); });
  }
  rtShared();
}
// Flytt gamle grupperuter til routes/{samme id}. Eieren blir den som laget ruta.
function rtMigrate(gid) {
  if (!FB.user || !FB.m) return;
  const { doc, setDoc, updateDoc, db } = FB.m;
  for (const r of RT.legacy[gid] || []) {
    if (r.moved || RT.moving.has(r.id)) continue;
    RT.moving.add(r.id);
    const { _lg, id, ...data } = r, owner = r.createdBy || FB.user.uid;
    setDoc(doc(db, "routes", id), { ...data, owner, ownerName: r.createdByName || (owner === FB.user.uid ? myName() : ""), groups: [gid] }, { merge: true })
      .then(() => setDoc(doc(db, "groups", gid, "shared", `route_${id}`), { kind: "route", id, by: owner, byName: r.createdByName || "", at: nowIso() }))
      .then(() => updateDoc(doc(db, "groups", gid, "routes", id), { moved: true }))
      .catch(e => { console.warn("flytting:", e.message); });
  }
}
// Samle alle delte ruter (egne og andres) i FB.routes
function rtShared() {
  const m = new Map();
  for (const lg of Object.values(RT.legacy)) for (const r of lg) if (!r.moved) m.set(r.id, r);
  for (const r of Object.values(RT.sdoc)) m.set(r.id, r);
  for (const r of Object.values(RT.doc)) if ((r.groups || []).length) m.set(r.id, r);
  FB.routes = [...m.values()].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
  if (FB.openAfter && FB.routes.some(r => r.id === FB.openAfter.fid)) { const o = FB.openAfter; FB.openAfter = null; setTimeout(() => grpOpen(o.fid), 300); }
  if (DRAW.fid) { const r = FB.routes.find(x => x.id === DRAW.fid); if (r && r.updatedAt !== DRAW.fver && r.updatedBy !== FB.user?.uid) $("drawStat").textContent = `⚠️ ${r.updatedByName || "Noen"} har endret «${r.name}». Åpne den på nytt fra Felles ruter for å se endringen.`; }
  if (document.getElementById("tab-routes")?.classList.contains("on") && !SEENV) markSeen();
  grpRender(); drawRoutes(); renderTrips(); tripInfo(); updateBadge();
}
// Hvor ligger en delt rute (ny eller gammel plassering), og hvilke grupper ser den?
function rtRef(fid) { const r = FB.routes.find(x => x.id === fid) || RT.doc[fid], { doc, db } = FB.m; return r?._lg ? doc(db, "groups", r._lg, "routes", fid) : doc(db, "routes", fid); }
const rtGroups = fid => { const r = FB.routes.find(x => x.id === fid) || RT.doc[fid]; return r ? (r._lg ? [r._lg] : r.groups || []) : []; };
function ntfyRoute(fid, title, msg) { for (const g of rtGroups(fid)) ntfySend(g, title, msg, frLink(g, fid)); }

/* ---------- velg grupper å dele med ---------- */
function shareGroupsAsk(cur, title, onSave, note) {
  if (!FB.user) { needAuth("Logg inn for å dele", "Med en konto kan du dele ruter, turer og mål med turgruppene dine."); return; }
  if (!FB.groups.length) { alert("Du er ikke med i noen turgruppe ennå. Lag en under Ruter → Felles ruter."); return; }
  const d = $("delDlg");
  $("delT").textContent = title;
  $("delBody").innerHTML = `<label class="chk delRow"><input type="radio" name="delMode" value="me" ${cur.length ? "" : "checked"}> 🔒 Bare meg</label>
    <label class="chk delRow"><input type="radio" name="delMode" value="grp" ${cur.length ? "checked" : ""}> 👥 Turgrupper</label>
    <div class="delGrps">${FB.groups.map(g => `<label class="chk"><input type="checkbox" value="${g.id}" ${cur.includes(g.id) ? "checked" : ""}> ${esc(g.name)} <span class="mut">(${(g.members || []).length})</span></label>`).join("")}</div>
    <p class="mut sm" id="delMsg">${note || "Alle i gruppene ser og kan endre den."} Høyst ${MAXG} grupper.</p>`;
  const sync = () => { const grp = d.querySelector("input[name=delMode][value=grp]").checked; d.querySelectorAll(".delGrps input").forEach(c => c.disabled = !grp); };
  d.querySelectorAll("input[name=delMode]").forEach(r => r.onchange = sync);
  d.querySelectorAll(".delGrps input").forEach(c => c.onchange = () => { d.querySelector("input[name=delMode][value=grp]").checked = true; sync(); });
  sync();
  $("delSave").onclick = () => {
    const grp = d.querySelector("input[name=delMode][value=grp]").checked, sel = grp ? [...d.querySelectorAll(".delGrps input:checked")].map(c => c.value) : [];
    if (sel.length > MAXG) { $("delMsg").textContent = `Velg høyst ${MAXG} grupper.`; $("delMsg").style.color = "var(--bad)"; return; }
    d.close(); onSave(sel);
  };
  $("delCancel").onclick = () => d.close();
  d.showModal();
}
function routeShareAsk(id) {
  const r = ROUTES.find(x => x.id === id); if (!r) return;
  shareGroupsAsk(r.groups || [], `Del «${r.name}»`, sel => {
    const was = (r.groups || []).length; r.groups = sel; saveRoutes(); ctxRender(); shareBtnRender();
    // Private planlagte turer på ruta blir med til gruppa
    const pt = sel.length && !was ? TRIPS.filter(t => t.routeId === id && t.date >= todayYmd()) : [];
    if (pt.length && confirm(`Du har ${pt.length} planlagt${pt.length === 1 ? "" : "e"} tur${pt.length === 1 ? "" : "er"} på denne ruta. Skal ${pt.length === 1 ? "den" : "de"} også vises for ${groupsLabel(sel)}?`)) tripsToGroup(id, pt);
  });
}
function shareBtnRender() {
  const b = $("shareBtn"); if (!b) return;
  if (DRAW.fid && !DRAW.id) { const r = FB.routes.find(x => x.id === DRAW.fid); b.textContent = `👥 ${groupsLabel(rtGroups(DRAW.fid)) || "gruppe"}`; b.title = `Delt av ${r?.ownerName || r?.createdByName || "noen andre"}`; return; }
  const r = DRAW.id ? ROUTES.find(x => x.id === DRAW.id) : null;
  b.textContent = r?.groups?.length ? `👥 ${groupsLabel(r.groups)}` : "🔒 Bare meg"; b.title = "Hvem ser ruta?";
}
function shareBtnClick() {
  if (DRAW.fid && !DRAW.id) { const r = FB.routes.find(x => x.id === DRAW.fid); alert(`«${r?.name || "Ruta"}» eies av ${r?.ownerName || r?.createdByName || "noen andre"} og er delt med ${groupsLabel(rtGroups(DRAW.fid))}. Endringer du lagrer, ser alle der.\n\n«Lagre som ny» gir deg en egen kopi i Mine ruter.`); return; }
  if (!DRAW.id) { alert("Lagre ruta først, så kan du dele den."); return; }
  routeShareAsk(DRAW.id);
}

/* ---------- planlagt tur: invitasjon til folk uten konto ----------
   shares/{tok} med kind "trip": turen, ruta og en liste over påmeldte (rsvp). Den som får lenken,
   ser turen og kan skrive navnet sitt under «Jeg blir med» – uten å logge inn. Lenken virker til to dager etter turen (høyst 30 dager). */
const TINV = {};   // tok -> { rsvp, at }
function tripRoutePts(t) {
  if (t.kind === "grp") { const r = FB.routes.find(x => x.id === t.fid) || RT.doc[t.fid]; return r ? fbPts(r) : []; }
  return ROUTES.find(r => r.id === t.routeId)?.pts || (t.rp ? decPoly(t.rp) : []);
}
const tripShareData = t => ({ name: t.name || "Tur", date: t.date, time: t.time || "", meet: t.meet || "", note: t.note || "", km: t.km ?? null, up: t.up ?? null, durH: t.durH ?? null,
  start: t.start || null, top: t.top || null, p: encPoly(tripRoutePts(t)), joins: Object.values(t.joins || {}).map(n => String(n).split(" ")[0]) });
async function tripInviteLink(t) {
  if (!FB.user) { needAuth("Logg inn for å invitere", "Med en konto kan du sende invitasjoner som virker uten innlogging for mottakeren."); return; }
  const { doc, setDoc, updateDoc, db, Timestamp } = FB.m;
  if (t.invited && t.share) { copyText(shareUrl(t.share), `Lenken til invitasjonen fra ${t.fromName || "turlederen"} er kopiert.`); return; }   // jeg er invitert: del samme lenke
  const exp = Math.min(Date.parse(t.date + "T23:59") + 2 * 864e5, Date.now() + 30 * 864e5 - 6e4);
  if (exp <= Date.now()) { alert("Turen har allerede vært."); return; }
  let tok = t.share;
  try {
    if (!tok) {
      tok = randTok(24);
      await setDoc(doc(db, "shares", tok), { owner: FB.user.uid, ownerName: myName().split(" ")[0], kind: "trip", title: t.name || "Tur", exp: Timestamp.fromMillis(exp), created: nowIso(), trip: tripShareData(t), rsvp: {} });
      if (t.kind === "grp") await updateDoc(rtRef(t.fid), { [`trips.${t.id}.share`]: tok });
      else { const x = TRIPS.find(y => y.id === t.id); if (x) { x.share = tok; ptPut(x); saveTrips(); } }
    } else await tripShareSync(t);
  } catch (e) { alert("Kunne ikke lage lenken: " + (e.code === "permission-denied" ? "Firestore-reglene er ikke publisert ennå." : e.message)); return; }
  const url = shareUrl(tok);
  if (navigator.share && matchMedia("(pointer:coarse)").matches) { try { await navigator.share({ title: t.name, text: `Bli med på ${t.name} ${fmtDate(t.date)}`, url }); return; } catch (e) { if (e.name === "AbortError") return; } }
  copyText(url, "Lenken er kopiert. Mottakeren ser turen og kan trykke «Jeg blir med» uten å logge inn.");
}
// Oppdater invitasjonen når turen endres
async function tripShareSync(t) {
  if (!t?.share || !FB.user) return;
  const { doc, updateDoc, db, Timestamp } = FB.m, exp = Math.min(Date.parse(t.date + "T23:59") + 2 * 864e5, Date.now() + 30 * 864e5 - 6e4);
  if (exp > Date.now()) await updateDoc(doc(db, "shares", t.share), { trip: tripShareData(t), title: t.name || "Tur", exp: Timestamp.fromMillis(exp) }).catch(() => {});
}
// Hvem har meldt seg på via lenken (vises på turkortet og foreslås i dagboka)
function tinvNames(tok) { return Object.values(TINV[tok]?.rsvp || {}).filter(x => !x.uid).map(x => x.n).filter(Boolean); }   // uten konto
function tinvUsers(tok) { return Object.values(TINV[tok]?.rsvp || {}).filter(x => x.uid).map(x => [x.uid, x.n]); }        // med konto
async function tinvFetch(tok) {
  if (!FB.m || (TINV[tok] && Date.now() - TINV[tok].at < 60000)) return;
  TINV[tok] = { ...(TINV[tok] || {}), at: Date.now() };
  try { const d = await FB.m.getDoc(FB.m.doc(FB.m.db, "shares", tok)); TINV[tok] = { rsvp: d.exists() ? d.data().rsvp || {} : {}, at: Date.now() };
    // turen jeg er invitert til: hold kopien i kalenderen min oppdatert når den som inviterte endrer tid eller oppmøte
    const mine = TRIPS.find(t => t.invited && t.share === tok), tr = d.exists() ? d.data().trip : null;
    if (mine && tr && (mine.date !== tr.date || mine.time !== tr.time || (mine.meet || "") !== (tr.meet || "") || mine.name !== tr.name)) { Object.assign(mine, { date: tr.date, time: tr.time, meet: tr.meet || "", name: tr.name, note: tr.note || "" }); ptPut(mine); saveTrips(); }
  } catch (e) { return; }
  document.querySelectorAll(`[data-rsvp="${tok}"]`).forEach(el => { const n = tinvNames(tok); el.textContent = n.length ? `Påmeldt via lenke: ${n.join(", ")}` : "Ingen har meldt seg på via lenken ennå."; });
}
// Visningen for den som får lenken
function tripViewHtml(d, tok) {
  const t = d.trip || {}, mine = (() => { try { return localStorage.getItem("troms1000-rsvp-" + tok) || ""; } catch (e) { return ""; } })();
  const who = [...(t.joins || []), ...Object.values(d.rsvp || {}).map(x => x.n)];
  return `<div class="visWrap"><header class="visHead"><div><div class="mut">${esc(d.ownerName || "")} inviterer deg</div><h1>${esc(t.name || d.title)}</h1></div><a class="btnlike sec" href="${location.pathname}">Åpne Troms 1000+</a></header>
    <section class="card"><div class="tvWhen"><b>${d.poll?.dates?.length > 1 && !d.poll.chosen ? "Dato bestemmes – se under" : `${fmtDate(d.poll?.chosen || t.date)} ${(d.poll?.chosen || t.date)?.slice(0, 4) || ""}`}${t.time ? ` kl. ${esc(t.time)}` : ""}</b></div>
      <div class="mut">${t.km != null ? `${String(t.km).replace(".", ",")} km` : ""}${t.up ? ` · ↑ ${t.up} m` : ""}${t.durH ? ` · ca. ${hhmm(t.durH)}` : ""}</div>
      ${t.meet ? `<div style="margin-top:6px">📍 Oppmøte: ${esc(t.meet)}</div>` : ""}${t.note ? `<div style="margin-top:6px">${esc(t.note)}</div>` : ""}
      <div class="jMap" id="tvMap" style="margin-top:10px"></div>
      ${d.poll?.dates?.length ? `<div class="pollBox" data-poll="${tok}" data-lead="0" style="margin-top:12px"></div>` : ""}
      <div class="chips"><button class="sec" id="tvIcs">📅 Legg i kalenderen</button>${t.start ? `<a class="btnlike sec" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${t.start.lat},${t.start.lon}">🚗 Kjørerute</a>` : ""}</div></section>
    <section class="card"><h2 style="margin-top:0">Blir med</h2><p id="tvWho">${who.length ? esc(who.join(", ")) : `<span class="mut">Ingen ennå</span>`}</p>
      ${mine ? `<p class="ok">✓ Du er påmeldt som ${esc(mine)}. Gi beskjed til ${esc(d.ownerName || "den som inviterte")} hvis du ikke kan likevel.</p>${FB.user && Object.values(d.rsvp || {}).some(x => x.uid === FB.user.uid) ? `<p class="mut sm">Turen ligger i kalenderen din i appen.</p>` : ""}`
        : `<button id="tvGoogle" class="tvGoogle">${FB.user ? `Bli med som ${esc((FB.user.displayName || FB.user.email || "").split(" ")[0])}` : "Bli med med Google"}</button>
          <ul class="tvPerks"><li>📅 Turen legges i kalenderen din i appen</li><li>🔔 Du ser endringer i tid og oppmøte</li><li>📔 Turen kommer i dagboka di når den føres</li></ul>
          <div class="tvOr"><span>eller</span></div>
          <label class="mut sm" for="tvName">Bli med uten konto</label><div class="linkRow"><input id="tvName" maxlength="40" placeholder="Fornavn" style="flex:1"><button class="sec" id="tvJoin">Bli med uten konto</button></div>
          <p class="mut sm" id="tvMsg" aria-live="polite"></p>${typeof loginWhyHtml === "function" && !FB.user ? loginWhyHtml() : ""}`}</section></div>`;
}
function tripViewAfter(d, tok) {
  const t = d.trip || {}, pts = t.p ? decPoly(t.p) : [];
  try { const m = L.map("tvMap", { zoomControl: true, attributionControl: false });
    L.tileLayer("https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png", { maxZoom: 17 }).addTo(m);
    if (pts.length > 1) { const pl = L.polyline(pts.map(p => [p.lat, p.lon]), { color: "#E4572E", weight: 4 }).addTo(m); m.fitBounds(pl.getBounds(), { padding: [20, 20] }); }
    else if (t.start) m.setView([t.start.lat, t.start.lon], 12);
  } catch (e) {}
  if ($("tvIcs")) $("tvIcs").onclick = () => tripIcs({ ...t, kind: "share", id: tok });
  if (d.poll && typeof pollRender === "function") { POLL[tok] = { ...d, __at: Date.now() }; document.querySelectorAll(`[data-poll="${tok}"]`).forEach(el => pollRender(el)); }
  if ($("tvGoogle")) $("tvGoogle").onclick = async () => {
    try {
      if (!FB.user) { $("tvMsg").textContent = "Åpner Google …"; await fbLogin(); if (!FB.user) { $("tvMsg").textContent = ""; return; } }
      $("tvGoogle").disabled = true;
      const { doc, getDoc, updateDoc, db } = FB.m, me = FB.user.uid, n = myName().split(" ")[0] || myName();
      const cur = await getDoc(doc(db, "shares", tok)), dd = cur.data() || d;
      if (!Object.values(dd.rsvp || {}).some(x => x.uid === me)) await updateDoc(doc(db, "shares", tok), { [`rsvp.u${me}`]: { n, uid: me, at: nowIso() } });
      // legg turen i min kalender (som privat tur som peker på invitasjonen)
      const t = dd.trip || {};
      if (!TRIPS.some(x => x.share === tok)) { const nt = { id: "s" + tok.slice(0, 12), date: t.date, time: t.time || "", name: t.name || dd.title, km: t.km ?? null, up: t.up ?? null, durH: t.durH ?? null, start: t.start || null, top: t.top || null,
        meet: t.meet || "", note: t.note || "", rp: t.p || "", routeId: "ri" + tok.slice(0, 10), share: tok, invited: true, fromName: dd.ownerName || "" }; TRIPS.push(nt); ptPut(nt); saveTrips(); }
      try { localStorage.setItem("troms1000-rsvp-" + tok, n); } catch (e) {}
      const s = await getDoc(doc(db, "shares", tok)), v = $("visView"); v.innerHTML = tripViewHtml(s.data(), tok); tripViewAfter(s.data(), tok);
    } catch (e) { if ($("tvGoogle")) $("tvGoogle").disabled = false; if ($("tvMsg")) { $("tvMsg").textContent = "Fikk ikke meldt deg på: " + e.message; $("tvMsg").style.color = "var(--bad)"; } }
  };
  if ($("tvJoin")) $("tvJoin").onclick = async () => {
    const n = $("tvName").value.trim();
    if (!n) { $("tvMsg").textContent = "Skriv navnet ditt først."; $("tvMsg").style.color = "var(--bad)"; return; }
    $("tvJoin").disabled = true;
    try { const { doc, updateDoc, db } = FB.m; await updateDoc(doc(db, "shares", tok), { [`rsvp.r${randTok(10)}`]: { n, at: nowIso() } });
      try { localStorage.setItem("troms1000-rsvp-" + tok, n); } catch (e) {}
      const s = await FB.m.getDoc(doc(db, "shares", tok)); const v = $("visView"); v.innerHTML = tripViewHtml(s.data(), tok); tripViewAfter(s.data(), tok);
    } catch (e) { $("tvJoin").disabled = false; $("tvMsg").textContent = "Fikk ikke meldt deg på: " + e.message; $("tvMsg").style.color = "var(--bad)"; }
  };
}

/* ---------- dagbokturer delt med turgrupper ----------
   Eieren av en dagboktur kan dele den med opptil 5 grupper (journal.groups + peker i gruppa).
   De andre i gruppene ser turen under «Fra turgruppene» i dagboka, men kan ikke endre den. */
const JG = { doc: {}, unsub: {}, open: null };
function jrnSharedChanged() {
  const want = typeof sharedIds === "function" ? sharedIds("journal") : new Set();
  for (const id of Object.keys(JG.unsub)) if (!want.has(id)) { JG.unsub[id](); delete JG.unsub[id]; delete JG.doc[id]; }
  if (want.size && FB.m) {
    const { doc, onSnapshot, db } = FB.m;
    for (const id of want) if (!JG.unsub[id]) JG.unsub[id] = onSnapshot(doc(db, "journal", id), d => { if (!JG.unsub[id]) return; if (d.exists()) JG.doc[id] = { id, ...d.data() }; else delete JG.doc[id]; jgRerender(); }, () => { delete JG.doc[id]; jgRerender(); });
  }
  jgRerender();
}
let JGT = null;
function jgRerender() { clearTimeout(JGT); JGT = setTimeout(() => { if (typeof JRN !== "undefined" && !JRN.open && document.getElementById("tab-log")?.classList.contains("on") && !document.body.classList.contains("tmOn") && !$("rvView")) jrnRender(); }, 300); }
const jgList = () => Object.values(JG.doc).filter(e => !(e.members || []).includes(FB.user?.uid)).sort((a, b) => (b.date + (b.time || "")).localeCompare(a.date + (a.time || "")));
function jgSection() {
  const list = jgList(); if (!list.length) return "";
  return `<section class="jGrpFeed"><h2>Fra turgruppene</h2><div class="jGrid">${list.slice(0, 30).map(e => jrnCard(e).replace(/data-j="/, 'data-gj="')).join("")}</div></section>`;
}
function jgBind(el) {
  el.querySelectorAll("[data-gj]").forEach(c => c.onclick = () => jgOpen(c.dataset.gj));
}
async function jgOpen(id) {
  const e = JG.doc[id]; if (!e) return;
  const el = $("jrnBody"); JG.open = id;
  el.innerHTML = `<div class="chips"><button class="sec" id="jgBack">← Tilbake til dagboka</button><span class="mut">Delt av ${esc(e.ownerName || "")} med ${esc(groupsLabel(e.groups))}</span></div><div id="jgDet"></div>`;
  $("jgBack").onclick = () => { JG.open = null; jrnRender(); };
  scrollTo(0, 0);
  const photos = await jrnPhotos(id).catch(() => []);
  const ph = [];
  for (const p of photos) ph.push(p.d || p.t ? p : { ...p, d: await photoUrl(p).catch(() => p.t) });
  await jrnDetail($("jgDet"), { ...e, photos: ph.map(p => p.id) }, true, ph);
}
function jrnGroupsAsk(e) {
  const prev = e.groups || [];
  shareGroupsAsk(prev, `Del «${e.name}» med turgrupper`, async sel => {
    const { doc, updateDoc, db } = FB.m;
    try { await updateDoc(doc(db, "journal", e.id), { groups: sel, updatedAt: nowIso() }); await ptrSync("journal", e.id, prev, sel); }
    catch (err) { alert("Fikk ikke delt turen: " + (err.code === "permission-denied" ? "Firestore-reglene er ikke publisert ennå." : err.message)); }
  }, "Alle i gruppene kan se turen, sporet og bildene, men ikke endre noe.");
}

// Flytt private planlagte turer inn i den delte ruta (routes/{id}.trips), så gruppa ser dem
async function tripsToGroup(rid, list) {
  const { doc, setDoc, db } = FB.m, me = FB.user.uid, nm = myName(), trips = {};
  for (const t of list) { const { id, routeId, rp, rtops, kind, share, safe, ...base } = t; trips[t.id] = { ...JSON.parse(JSON.stringify(base)), ...(share ? { share } : {}), by: me, byName: nm, joins: { [me]: nm } }; }
  try {
    await setDoc(doc(db, "routes", rid), { trips }, { merge: true });
    TRIPS = TRIPS.filter(t => !trips[t.id]); for (const tid of Object.keys(trips)) ptDel(tid); saveTrips();
    for (const t of list) ntfyRoute(rid, `📅 Ny tur: ${t.name}`, `${nm} planlegger ${t.name} ${fmtDate(t.date)} kl. ${t.time}${t.meet ? ". Oppmøte: " + t.meet : ""}`);
  } catch (e) { alert("Fikk ikke flyttet turene til gruppa: " + e.message); }
}

/* ---------- Siden sist: det som har skjedd i alle gruppene de siste 14 dagene ---------- */
let SINCE_ALL = false;
function sinceEvents() {
  if (!FB.user) return [];
  const me = FB.user.uid, lim = new Date(Date.now() - 14 * 864e5).toISOString(), ev = [], first = s => String(s || "Noen").split(" ")[0];
  for (const r of FB.routes) {
    if (r.createdBy && r.createdBy !== me && (r.createdAt || "") > lim) ev.push({ at: r.createdAt, ic: "🧭", txt: `${esc(first(r.createdByName || r.ownerName))} delte ruta <b>${esc(r.name)}</b>`, fid: r.id });
    else if (r.updatedBy && r.updatedBy !== me && (r.updatedAt || "") > lim) ev.push({ at: r.updatedAt, ic: "✏️", txt: `${esc(first(r.updatedByName))} endret <b>${esc(r.name)}</b>`, fid: r.id });
    for (const [tid, t] of Object.entries(r.trips || {})) if (t.by !== me && (t.at || "") > lim && t.date >= todayYmd()) ev.push({ at: t.at, ic: "📅", txt: `${esc(first(t.byName))} planlegger <b>${esc(r.name)}</b> ${fmtDate(t.date)}${t.time ? " kl. " + esc(t.time) : ""}`, fid: r.id });
  }
  for (const e of typeof jgList === "function" ? jgList() : []) { const at = e.updatedAt || e.createdAt || e.date; if (at > lim) ev.push({ at, ic: "📔", txt: `${esc(first(e.ownerName))} delte turen <b>${esc(e.name)}</b> (${fmtDate(e.date)})`, jid: e.id }); }
  for (const g of typeof goalList === "function" ? goalList() : []) for (const [u, p] of Object.entries(g.prog || {})) if (u !== me && (g.members || []).includes(u) && (p.at || "") > lim && p.n)
    ev.push({ at: p.at, ic: "🎯", txt: `${esc(first(g.names?.[u]))} har ${p.n} av ${(g.tops || []).length} i <b>${esc(g.name)}</b>`, goal: g.id });
  return ev.sort((a, b) => b.at.localeCompare(a.at));
}
function sinceSection() {
  const ev = sinceEvents(); if (!ev.length) return "";
  const seen = typeof seenFor === "function" ? seenFor("*") || "" : "", list = SINCE_ALL ? ev : ev.slice(0, 6);
  return `<div class="since"><h3>Siden sist <span class="mut sm">· alle grupper, 14 dager</span></h3>${list.map((e, i) => `<button class="sinceRow" data-si="${i}"><span>${e.ic}</span><span class="sTxt">${e.txt}${e.at > seen ? ` <span class="newDot">ny</span>` : ""}</span><span class="mut sm">${esc(stamp(e.at).slice(5, 10).split("-").reverse().join("."))}</span></button>`).join("")}
    ${ev.length > 6 ? `<button class="linkBtn" id="sinceMore">${SINCE_ALL ? "Vis færre" : `Vis alle (${ev.length})`}</button>` : ""}</div>`;
}
function sinceBind(el) {
  const ev = sinceEvents(), list = SINCE_ALL ? ev : ev.slice(0, 6);
  el.querySelectorAll("[data-si]").forEach(b => b.onclick = () => { const e = list[+b.dataset.si]; if (!e) return;
    if (e.fid) grpOpen(e.fid); else if (e.jid) { showTab("log"); setTimeout(() => jgOpen(e.jid), 200); } else if (e.goal) goalOpen(e.goal); });
  if ($("sinceMore")) $("sinceMore").onclick = () => { SINCE_ALL = !SINCE_ALL; grpRender(); };
}
