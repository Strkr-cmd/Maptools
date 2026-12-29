/* ---------- Mål: egne topplister med fremdrift ----------
   goals/{id}: { owner, name, tops: [{ n, h, lat, lon }], groups: [], pub, members: [uid], names: { uid: navn }, prog: { uid: { n, done: [i], at } } }
   Eieren bestemmer hvem som ser målet: bare seg selv, turgrupper (opptil 5) og/eller alle med lenken (offentlig).
   Hver deltaker skriver sin egen fremdrift (prog.<uid>) – den regnes ut fra dagboka og Topplista, så ingen trenger å krysse av. */
const GL = { uid: null, own: {}, mem: {}, gdoc: {}, gUnsub: {}, pub: {}, unsubs: [], open: null, pushT: null, booted: false };
const GOAL_MAX = 300;
const goalList = () => { const m = new Map(); for (const src of [GL.pub, GL.gdoc, GL.mem, GL.own]) for (const g of Object.values(src)) m.set(g.id, g); return [...m.values()].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "")); };
const goalGet = id => goalList().find(g => g.id === id) || null;
const goalUrl = id => `${location.origin}${location.pathname}#mal=${id}`;
const goalIsOwner = g => !!FB.user && g.owner === FB.user.uid;
const goalIsMember = g => !!FB.user && (g.members || []).includes(FB.user.uid);
function goalShareLabel(g) {
  const p = []; if (g.groups?.length) p.push("👥 " + groupsLabel(g.groups)); if (g.pub) p.push("🌍 Offentlig");
  return p.length ? p.join(" · ") : "🔒 Bare meg";
}

// Gått-punkter: topper fra dagboka og avkryssede Topplista-topper
let GPTS = { key: "", pts: [] };
function goalPts() {
  const vis = typeof jrnTopVisits === "function" ? jrnTopVisits().filter(v => v.lat != null) : [];
  const res = typeof RESULT !== "undefined" ? RESULT.filter(x => x.lat != null && isDone(x)) : [];
  const key = vis.length + "|" + res.length; if (GPTS.key !== key) GPTS = { key, pts: [...vis, ...res] };
  return GPTS.pts;
}
function goalDoneIdx(g) {
  const pts = goalPts();
  return (g.tops || []).map((t, i) => t.lat != null && pts.some(p => Math.abs(p.lat - t.lat) < .002 && C.distM(p, t) < 150) ? i : -1).filter(i => i >= 0);
}
function goalDate(t) {   // første gang du var på toppen (fra dagboka)
  const v = (typeof jrnTopVisits === "function" ? jrnTopVisits() : []).filter(p => p.lat != null && p.date && Math.abs(p.lat - t.lat) < .002 && C.distM(p, t) < 150).map(p => p.date).sort();
  return v[0] || "";
}

/* ---------- lytting ---------- */
function goalsWatch() {
  const uid = FB.user?.uid || null;
  if (GL.uid !== uid) {
    GL.unsubs.forEach(f => f()); GL.unsubs = []; GL.own = {}; GL.mem = {}; GL.uid = uid;
    if (uid && FB.m) {
      const { collection, query, where, onSnapshot, db } = FB.m;
      GL.unsubs.push(onSnapshot(query(collection(db, "goals"), where("owner", "==", uid)), s => { GL.own = {}; s.docs.forEach(d => GL.own[d.id] = { id: d.id, ...d.data() }); goalsChanged(); }, e => console.warn("mål:", e.message)));
      GL.unsubs.push(onSnapshot(query(collection(db, "goals"), where("members", "array-contains", uid)), s => { GL.mem = {}; s.docs.forEach(d => GL.mem[d.id] = { id: d.id, ...d.data() }); goalsChanged(); }, e => console.warn("mål:", e.message)));
    }
  }
  sharedChanged();
  goalsBoot();
  goalsRender();
}
// Mål som er delt med gruppene (pekere fra deling.js)
function sharedChanged() {
  const want = typeof sharedIds === "function" ? sharedIds("goal") : new Set();
  for (const id of Object.keys(GL.gUnsub)) if (!want.has(id)) { GL.gUnsub[id](); delete GL.gUnsub[id]; delete GL.gdoc[id]; }
  if (want.size && FB.m) {
    const { doc, onSnapshot, db } = FB.m;
    for (const id of want) if (!GL.gUnsub[id]) GL.gUnsub[id] = onSnapshot(doc(db, "goals", id), d => { if (!GL.gUnsub[id]) return; if (d.exists()) GL.gdoc[id] = { id, ...d.data() }; else delete GL.gdoc[id]; goalsChanged(); }, () => { delete GL.gdoc[id]; goalsChanged(); });
  }
  if (typeof jrnSharedChanged === "function") jrnSharedChanged();
}
function goalsGroupsChanged() { goalsRender(); }
function goalsChanged() { goalsRender(); goalsPush(); if (typeof goalPassCheck === "function") goalPassCheck(); if (GL.open && $("goalDlg")?.open) goalOpen(GL.open); }
// Åpne et mål fra en lenke (#mal=id). Offentlige mål kan ses uten innlogging.
async function goalsBoot() {
  if (GL.booted || !FB.m) return; GL.booted = true;
  const m = location.hash.match(/mal=([\w-]+)/); if (!m) return;
  history.replaceState(null, "", location.pathname + location.search);
  await goalFetch(m[1]); goalOpen(m[1]);
}
async function goalFetch(id) {
  try { const { doc, getDoc, db } = FB.m, d = await getDoc(doc(db, "goals", id)); if (d.exists()) GL.pub[id] = { id, ...d.data() }; }
  catch (e) { console.warn("mål:", e.message); }
}
// Skriv min fremdrift i målene jeg er med i (når dagboka eller Topplista endres)
function goalsRefresh() { GPTS.key = ""; goalsRender(); goalsPush(); }
function goalsPush() {
  clearTimeout(GL.pushT);
  GL.pushT = setTimeout(() => {
    if (!FB.user || !FB.m) return;
    const me = FB.user.uid, { doc, updateDoc, db } = FB.m;
    for (const g of goalList()) {
      if (!goalIsMember(g)) continue;
      const done = goalDoneIdx(g), cur = g.prog?.[me];
      if (cur && cur.n === done.length && JSON.stringify(cur.done || []) === JSON.stringify(done)) continue;
      updateDoc(doc(db, "goals", g.id), { [`prog.${me}`]: { n: done.length, done, at: nowIso() }, [`names.${me}`]: myName() }).catch(e => console.warn("fremdrift:", e.message));
    }
  }, 800);
}

/* ---------- liste ---------- */
function goalBar(n, tot) { const p = tot ? Math.round(100 * n / tot) : 0; return `<div class="glBar" role="img" aria-label="${n} av ${tot}"><i style="width:${p}%"></i></div>`; }
function goalBoard(g) {
  return Object.entries(g.prog || {}).filter(([u]) => (g.members || []).includes(u)).map(([u, p]) => ({ u, n: p.n || 0, name: g.names?.[u] || "Ukjent" })).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
function goalsRender() {
  const el = $("goalBody"); if (!el) return;
  if (!FB.user) { el.innerHTML = `<p class="mut">Mål er topplister du lager selv, som «De store toppene i Signaldalen». Fremdriften regnes ut fra dagboka. </p><button id="goalLogin">Logg inn for å lage mål</button>`; $("goalLogin").onclick = () => loginSheet({ title: "Logg inn for å lage mål", text: "Mål er topplister du lager selv – alene, med turgruppa eller offentlig med toppliste." }); return; }
  const list = goalList();
  $("goalN").textContent = list.length;
  el.innerHTML = (list.length ? `<div class="glList">${list.map(g => { const n = goalDoneIdx(g).length, tot = (g.tops || []).length, b = goalBoard(g);
      return `<button class="glItem" data-goal="${g.id}"><div class="glTop"><b>${esc(g.name)}</b><span>${n} av ${tot}</span></div>${goalBar(n, tot)}
        <div class="mut sm">${goalIsOwner(g) ? esc(goalShareLabel(g)) : `av ${esc((g.ownerName || "").split(" ")[0])} · ${goalIsMember(g) ? "du er med" : "ikke med ennå"}`}${b.length > 1 ? ` · ${b.slice(0, 3).map(x => `${esc(x.name.split(" ")[0])} ${x.n}`).join(" · ")}` : ""}</div></button>`; }).join("")}</div>`
    : `<p class="mut">Ingen mål ennå. Et mål er en liste med topper du vil gå, for eksempel «Kvaløya-toppene». Du kan holde det for deg selv, dele det med en turgruppe eller gjøre det offentlig med toppliste.</p>`)
    + `<div class="chips"><button id="goalNew">＋ Nytt mål</button>${TGTTXT && !Object.keys(GL.own).length ? `<button class="sec" id="goalFromTgt">Lag mål av «Mine mål»-lista</button>` : ""}</div>`;
  el.querySelectorAll("[data-goal]").forEach(b => b.onclick = () => goalOpen(b.dataset.goal));
  $("goalNew").onclick = () => goalEdit(null);
  if ($("goalFromTgt")) $("goalFromTgt").onclick = () => goalEdit(null, TGTTXT, "Mine mål");
}

/* ---------- ett mål ---------- */
function goalDlg() {
  let d = $("goalDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "goalDlg"; d.className = "goalDlg"; d.setAttribute("aria-label", "Mål"); document.body.appendChild(d); d.addEventListener("close", () => { GL.open = null; }); }
  return d;
}
function goalOpen(id) {
  const g = goalGet(id), d = goalDlg();
  if (!g) { d.innerHTML = `<h2>Fant ikke målet</h2><p class="mut">Det kan være slettet, eller så har du ikke tilgang. Logg inn hvis målet er delt med en turgruppe du er med i.</p><div class="chips"><button class="sec" id="glX">Lukk</button></div>`; if (!d.open) d.showModal(); $("glX").onclick = () => d.close(); return; }
  GL.open = id;
  const me = FB.user?.uid, own = goalIsOwner(g), mem = goalIsMember(g), tops = g.tops || [], mine = new Set(goalDoneIdx(g)), board = goalBoard(g);
  const all = new Set(); board.forEach(b => (g.prog?.[b.u]?.done || []).forEach(i => all.add(i))); if (mem) mine.forEach(i => all.add(i));
  const who = i => board.filter(b => b.u !== me && (g.prog?.[b.u]?.done || []).includes(i)).map(b => esc(b.name.split(" ")[0]));
  const order = tops.map((t, i) => i).sort((a, b) => (mine.has(b) - mine.has(a)) || ((tops[b].h || 0) - (tops[a].h || 0)));
  d.innerHTML = `<div class="glHead"><div><h2 style="margin:0">${esc(g.name)}</h2><div class="mut sm">${own ? "Ditt mål" : `Av ${esc(g.ownerName || "")}`} · ${esc(goalShareLabel(g))}</div></div>
      <button class="sec" id="glX" aria-label="Lukk" style="width:40px;padding:0"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
    <div class="glProg"><div class="glTop"><span>${mem || !FB.user ? "Du" : "Du (ikke med)"}</span><b>${mine.size} av ${tops.length}</b></div>${goalBar(mine.size, tops.length)}
      ${board.length > 1 ? `<div class="glTop" style="margin-top:8px"><span>Sammen</span><b>${all.size} av ${tops.length}</b></div>${goalBar(all.size, tops.length)}` : ""}</div>
    ${board.length > 1 || g.pub ? `<h3>Toppliste</h3><ol class="glBoard">${board.map(b => `<li class="${b.u === me ? "me" : ""}"><span>${esc(b.name)}</span><b>${b.n}</b></li>`).join("") || `<li class="mut">Ingen deltakere ennå</li>`}</ol>` : ""}
    <div class="chips">
      <button id="glMap">Vis i kartet</button>
      ${own ? `<button class="sec" id="glShare">Del …</button><button class="sec" id="glEdit">Endre</button>` : ""}
      ${!own && FB.user && !mem ? `<button id="glJoin">Bli med</button>` : ""}${!own && mem ? `<button class="sec" id="glLeave">Forlat</button>` : ""}
      ${!FB.user ? `<button id="glLogin">Logg inn for å bli med</button>` : ""}
      ${g.pub || own ? `<button class="sec" id="glLink">🔗 Kopier lenke</button>` : ""}
    </div>
    ${FB.user && mine.size < tops.length ? `<h3>Neste topper</h3><div id="glNext" class="glTops"></div>` : ""}
    <h3>Topper</h3>
    <div class="glTops">${order.map(i => { const t = tops[i], ok = mine.has(i), dt = ok && t.lat != null ? goalDate(t) : "", w = who(i);
      return `<div class="glRow"><span class="hDot${ok ? " ok" : ""}"></span><span class="hN">${esc(t.n)}${t.lat == null ? ` <span class="mut">(uten posisjon)</span>` : ""}</span><span class="hH">${t.h ? Math.round(t.h) : ""}${ok ? ` · gått${dt ? " " + dt.slice(8, 10) + "." + dt.slice(5, 7) + "." + dt.slice(2, 4) : ""}` : ""}${w.length ? ` · ${w.join(", ")}` : ""}</span></div>`; }).join("")}</div>
    ${own ? `<div class="chips" style="margin-top:12px"><button class="sec" id="glDel">Slett målet</button></div>` : ""}`;
  if (!d.open) d.showModal();
  $("glX").onclick = () => d.close();
  if ($("glNext") && typeof goalNearest === "function") goalNearest(g, $("glNext"));
  $("glMap").onclick = () => { d.close(); goalShowMap(g); };
  if ($("glShare")) $("glShare").onclick = () => goalShareAsk(g);
  if ($("glEdit")) $("glEdit").onclick = () => { d.close(); goalEdit(g); };
  if ($("glJoin")) $("glJoin").onclick = () => goalJoin(g, true);
  if ($("glLeave")) $("glLeave").onclick = () => { if (confirm(`Forlate «${g.name}»? Du forsvinner fra topplista.`)) goalJoin(g, false); };
  if ($("glLogin")) $("glLogin").onclick = () => fbLogin().catch(e => alert(e.message));
  if ($("glLink")) $("glLink").onclick = () => copyText(goalUrl(g.id), g.pub ? "Lenken er kopiert. Alle med lenken kan se målet og topplista." : "Lenken er kopiert. Den virker for deg og dem du har delt målet med.");
  if ($("glDel")) $("glDel").onclick = async () => { if (!confirm(`Slette «${g.name}» for alle?`)) return; const { doc, deleteDoc, db } = FB.m;
    try { await ptrSync("goal", g.id, g.groups || [], []); await deleteDoc(doc(db, "goals", g.id)); delete GL.pub[g.id]; d.close(); } catch (e) { alert(e.message); } };
}
function goalShowMap(g) {
  const txt = (g.tops || []).map(t => `${t.n};${t.h ? Math.round(t.h) : ""}${t.lat != null ? `;${(+t.lat).toFixed(5)}, ${(+t.lon).toFixed(5)}` : ""}`).join("\n");
  $("tgtIn").value = txt; setTargets(txt);
  showTab("plan");
  const pts = (g.tops || []).filter(t => t.lat != null);
  if (pts.length) setTimeout(() => { if (typeof MAP !== "undefined" && MAP) MAP.fitBounds(pts.map(t => [t.lat, t.lon]), { padding: [40, 40] }); }, 400);
}
async function goalJoin(g, on) {
  if (!FB.user) return;
  const me = FB.user.uid, { doc, updateDoc, arrayUnion, arrayRemove, deleteField, db } = FB.m;
  try {
    if (on) { const done = goalDoneIdx(g); await updateDoc(doc(db, "goals", g.id), { members: arrayUnion(me), [`names.${me}`]: myName(), [`prog.${me}`]: { n: done.length, done, at: nowIso() } }); }
    else await updateDoc(doc(db, "goals", g.id), { members: arrayRemove(me), [`names.${me}`]: deleteField(), [`prog.${me}`]: deleteField() });
    if (g.pub) await goalFetch(g.id);
  } catch (e) { alert("Fikk ikke til: " + e.message); }
}
function goalShareAsk(g) {
  const d = $("delDlg");
  $("delT").textContent = `Hvem ser «${g.name}»?`;
  $("delBody").innerHTML = `<p class="mut sm" style="margin-top:0">Alle som ser målet, kan bli med og havne på topplista. Fremdriften deres regnes ut fra deres egen dagbok.</p>
    <div class="delGrps" style="margin-left:0">${FB.groups.map(x => `<label class="chk"><input type="checkbox" value="${x.id}" ${(g.groups || []).includes(x.id) ? "checked" : ""}> 👥 ${esc(x.name)}</label>`).join("") || `<span class="mut">Du er ikke med i noen turgrupper.</span>`}
    <label class="chk"><input type="checkbox" id="glPub" ${g.pub ? "checked" : ""}> 🌍 Offentlig – alle med lenken kan se målet og topplista</label></div>
    <p class="mut sm" id="delMsg">Ingen avkrysning = bare deg.</p>`;
  $("delSave").onclick = async () => {
    const sel = [...d.querySelectorAll(".delGrps input[value]:checked")].map(c => c.value), pub = $("glPub").checked;
    if (sel.length > MAXG) { $("delMsg").textContent = `Velg høyst ${MAXG} grupper.`; return; }
    d.close();
    const { doc, updateDoc, db } = FB.m;
    try { await updateDoc(doc(db, "goals", g.id), { groups: sel, pub, updatedAt: nowIso() }); await ptrSync("goal", g.id, g.groups || [], sel);
      for (const x of sel.filter(v => !(g.groups || []).includes(v))) ntfySend(x, `🎯 Nytt mål: ${g.name}`, `${myName()} delte målet ${g.name} (${(g.tops || []).length} topper).`, goalUrl(g.id));
      if (pub && !g.pub) copyText(goalUrl(g.id), "Målet er offentlig, og lenken er kopiert.");
    } catch (e) { alert("Fikk ikke lagret: " + e.message); }
  };
  $("delCancel").onclick = () => d.close();
  d.showModal();
}

/* ---------- lage og endre ---------- */
function goalMatch(txt) {   // samme format som Topplista: «Navn», «Navn;høyde» eller «Navn;høyde;lat, lon»
  const out = [];
  for (const e of C.parseList(txt)) {
    const t = { n: e.navn, h: e.hoyde || null, lat: e.pos?.lat ?? null, lon: e.pos?.lon ?? null };
    let best = null, bd = 250;
    const all = LOWTOPS.length ? [...BASETOPS, ...LOWTOPS] : BASETOPS;
    if (t.lat != null) for (const r of all) { const dd = C.distM(r, t); if (dd < bd) { bd = dd; best = r; } }
    if (!best && t.lat == null) { const f = C.fold(e.navn); best = all.filter(r => String(r.sNavn).split(" / ").some(n => C.fold(n) === f)).sort((a, b) => Math.abs(a.estH - (e.hoyde || a.estH)) - Math.abs(b.estH - (e.hoyde || b.estH)))[0] || null; }
    if (best) { t.lat = best.lat; t.lon = best.lon; t.h = t.h || Math.round(best.estH); }
    out.push(t);
  }
  return out;
}
function goalEdit(g, txt0, name0) {
  let d = $("goalEdDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "goalEdDlg"; d.className = "goalDlg"; d.setAttribute("aria-label", "Lag mål"); document.body.appendChild(d); }
  const txt = txt0 ?? (g ? (g.tops || []).map(t => `${t.n};${t.h ? Math.round(t.h) : ""}${t.lat != null ? `;${(+t.lat).toFixed(5)}, ${(+t.lon).toFixed(5)}` : ""}`).join("\n") : "");
  d.innerHTML = `<h2 style="margin:0 0 8px">${g ? "Endre mål" : "Nytt mål"}</h2>
    <label class="mut sm" for="glName">Navn</label><input id="glName" value="${esc(g?.name || name0 || "")}" placeholder="De store toppene i Signaldalen" style="width:100%">
    <label class="mut sm" for="glTxt" style="display:block;margin-top:10px">Topper – én per linje: «Navn», «Navn;høyde» eller «Navn;høyde;lat, lon»</label>
    <textarea id="glTxt" style="width:100%;min-height:160px" placeholder="Otertinden;1360&#10;Rihpovárri">${esc(txt)}</textarea>
    <div class="chips"><button class="sec" id="glHere">＋ Toppene i kartutsnittet</button>${TGTTXT ? `<button class="sec" id="glTgt">＋ Fra «Mine mål»</button>` : ""}</div>
    <p class="mut sm" id="glInfo">Toppene kobles til Kartverkets topper på navn eller posisjon.</p>
    <div class="chips"><button id="glSave">${g ? "Lagre" : "Lag målet"}</button><button class="sec" id="glCancel">Avbryt</button></div>`;
  if (!d.open) d.showModal();
  const add = lines => { const ta = $("glTxt"), have = new Set(ta.value.split("\n").map(s => C.fold(s.split(";")[0].trim())));
    const nw = lines.filter(l => !have.has(C.fold(l.split(";")[0].trim()))); ta.value = (ta.value.trim() ? ta.value.trim() + "\n" : "") + nw.join("\n"); $("glInfo").textContent = `${nw.length} topper lagt til.`; };
  $("glHere").onclick = () => { const rows = typeof hereRows === "function" ? hereRows() : [];
    if (!rows.length) { $("glInfo").textContent = "Åpne Planlegg, flytt og zoom kartet til området, og prøv igjen."; return; }
    add(rows.map(r => `${topName(r)};${Math.round(r.estH)};${r.lat.toFixed(5)}, ${r.lon.toFixed(5)}`)); };
  if ($("glTgt")) $("glTgt").onclick = () => add(TGTTXT.split("\n").filter(s => s.trim()));
  $("glCancel").onclick = () => d.close();
  $("glSave").onclick = async () => {
    const name = $("glName").value.trim(), tops = goalMatch($("glTxt").value);
    if (!name) { $("glInfo").textContent = "Gi målet et navn."; return; }
    if (!tops.length) { $("glInfo").textContent = "Legg inn minst én topp."; return; }
    if (tops.length > GOAL_MAX) { $("glInfo").textContent = `Høyst ${GOAL_MAX} topper per mål.`; return; }
    const { doc, setDoc, updateDoc, collection, db } = FB.m, me = FB.user.uid;
    try {
      if (g) await updateDoc(doc(db, "goals", g.id), { name, tops, updatedAt: nowIso() });
      else { const ref = doc(collection(db, "goals")), done = [];
        await setDoc(ref, { owner: me, ownerName: myName(), name, tops, groups: [], pub: false, members: [me], names: { [me]: myName() }, prog: {}, createdAt: nowIso(), updatedAt: nowIso() });
        g = { id: ref.id }; }
      d.close(); setTimeout(() => goalOpen(g.id), 300);
    } catch (e) { $("glInfo").textContent = "Fikk ikke lagret: " + e.message; }
  };
}
