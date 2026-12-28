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
function shareGroupsAsk(cur, title, onSave) {
  if (!FB.user) { alert("Logg inn under Ruter → Felles ruter for å dele med en turgruppe."); return; }
  if (!FB.groups.length) { alert("Du er ikke med i noen turgruppe ennå. Lag en under Ruter → Felles ruter."); return; }
  const d = $("delDlg");
  $("delT").textContent = title;
  $("delBody").innerHTML = `<label class="chk delRow"><input type="radio" name="delMode" value="me" ${cur.length ? "" : "checked"}> 🔒 Bare meg</label>
    <label class="chk delRow"><input type="radio" name="delMode" value="grp" ${cur.length ? "checked" : ""}> 👥 Turgrupper</label>
    <div class="delGrps">${FB.groups.map(g => `<label class="chk"><input type="checkbox" value="${g.id}" ${cur.includes(g.id) ? "checked" : ""}> ${esc(g.name)} <span class="mut">(${(g.members || []).length})</span></label>`).join("")}</div>
    <p class="mut sm" id="delMsg">Alle i gruppene ser og kan endre den. Høyst ${MAXG} grupper.</p>`;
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
  shareGroupsAsk(r.groups || [], `Del «${r.name}»`, sel => { r.groups = sel; saveRoutes(); ctxRender(); shareBtnRender(); });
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
