/* ---------- Gjennomgang av turer uten bilder eller turbeskrivelse ----------
   Varsel øverst i Dagboka, en gjennomgang med ett kort per tur, og innstillinger under Mer.
   Valgene (av/på, pause og turer du har valgt bort) lagres i prefs/{uid}, så de er like på alle enheter. */
const RV_DEF = { off: false, pics: true, txt: false, pauseUntil: "", pauseN: 0, skip: [] };   // varsel: bilder på, beskrivelse av som standard
const RV = { prefs: { ...RV_DEF }, unsub: null, uid: null, queue: [], i: 0, order: "new", mode: "both", later: new Set() };
try { RV.order = localStorage.getItem("troms1000-rv-order") || "new"; RV.mode = localStorage.getItem("troms1000-rv-mode") || "both"; } catch (e) {}
const rvMissing = e => ({ pics: !(e.photos || []).length, txt: !String(e.text || "").trim() });
// Hva teller? mode: "both" | "pics" | "txt"
const rvNeeds = (m, mode) => mode === "pics" ? m.pics : mode === "txt" ? m.txt : (m.pics || m.txt);
const rvList = (mode = RV.mode) => (typeof JRN !== "undefined" ? JRN.list : []).filter(e => rvNeeds(rvMissing(e), mode) && !RV.prefs.skip.includes(e.id));
// Varselet følger bryterne i innstillingene
const rvWarnMode = () => { const p = RV.prefs; if (p.off) return null; const a = p.pics !== false, b = !!p.txt; return a && b ? "both" : a ? "pics" : b ? "txt" : null; };
const rvWhat = mode => mode === "pics" ? "bilder" : mode === "txt" ? "turbeskrivelse" : "bilder eller turbeskrivelse";
function rvWatch() {
  const uid = FB.user?.uid || null; if (RV.uid === uid) return;
  RV.unsub && RV.unsub(); RV.unsub = null; RV.uid = uid; RV.prefs = { ...RV_DEF };
  if (!uid || !FB.m) return;
  const { doc, onSnapshot, db } = FB.m;
  RV.unsub = onSnapshot(doc(db, "prefs", uid), d => { RV.prefs = { ...RV_DEF, ...(d.exists() ? d.data().rv || {} : {}) }; rvRefresh(); }, e => console.warn("innstillinger:", e.message));
}
function rvSave(ch) {
  RV.prefs = { ...RV.prefs, ...ch }; rvRefresh();
  if (!FB.user || !FB.m) return;
  const { doc, setDoc, db } = FB.m;
  setDoc(doc(db, "prefs", FB.user.uid), { rv: RV.prefs }, { merge: true }).catch(e => alert("Fikk ikke lagret innstillingen: " + (e.code === "permission-denied" ? "Firestore-reglene er ikke publisert ennå." : e.message)));
}
// Skal varselet vises? Ikke når det er skrudd av, og ikke i en pause – med mindre det har kommet nye turer uten innhold
function rvShow() {
  const wm = rvWarnMode(); if (!wm) return 0;
  const n = rvList(wm).length; if (!n) return 0;
  if (RV.prefs.pauseUntil && RV.prefs.pauseUntil > todayYmd() && n <= (RV.prefs.pauseN || 0)) return 0;
  return n;
}
function rvRefresh() {
  rvSettings();
  const cur = $("rvView") && RV.queue[RV.i] ? JRN.list.find(x => x.id === RV.queue[RV.i]) : null;
  if (cur && $("rvTags")) { const m = rvMissing(cur);
    $("rvTags").innerHTML = (m.pics ? `<span class="rvTag">Mangler bilder</span>` : `<span class="rvTag ok">✓ ${cur.photos.length} bilde${cur.photos.length === 1 ? "" : "r"}</span>`) + (m.txt ? `<span class="rvTag">Mangler beskrivelse</span>` : `<span class="rvTag ok">✓ Beskrivelse</span>`); }
  // Tegn dagboka på nytt bare når varselet faktisk endrer seg (andre felt i prefs, som «mine data», skal ikke gi ny tegning)
  const sig = rvShow() + "|" + (rvWarnMode() || ""); if (sig === RV.sig) return; RV.sig = sig;
  if (typeof JRN !== "undefined" && !JRN.open && document.getElementById("tab-log")?.classList.contains("on") && !$("rvView") && !document.body.classList.contains("tmOn")) jrnRender();
}
// Varselet øverst i Dagboka (kalles fra jrnRender)
function rvBanner() {
  const n = rvShow(); if (!n) return "";
  return `<section class="card rvBan"><svg class="gl" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-8 8"/></svg>
    <div class="rvTxt"><b>${n} tur${n === 1 ? "" : "er"}</b> mangler ${rvWhat(rvWarnMode())}</div>
    <button id="rvGo">Gå gjennom</button>
    <details class="menu"><summary class="btnlike sec" aria-label="Flere valg for varselet">⋯</summary><div class="menuBody">
      <button class="sec" data-rvp="7">Pause i 7 dager</button><button class="sec" data-rvp="30">Pause i 30 dager</button><button class="sec" data-rvp="off">Skru av</button></div></details></section>`;
}
function rvBind(el) {
  if ($("rvGo")) $("rvGo").onclick = () => { const wm = rvWarnMode(); if (wm && wm !== "both") rvMode(wm); rvStart(); };
  el.querySelectorAll("[data-rvp]").forEach(b => b.onclick = () => {
    const v = b.dataset.rvp;
    if (v === "off") { if (confirm("Skru av påminnelsen? Du kan slå den på igjen under Mer.")) rvSave({ pics: false, txt: false }); return; }
    rvSave({ pauseUntil: ymd(new Date(Date.now() + +v * 864e5)), pauseN: rvList(rvWarnMode() || "both").length });
  });
}

/* ---------- gjennomgangen ---------- */
function rvSort(list) { const s = list.slice().sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || ""))); return RV.order === "new" ? s.reverse() : s; }
function rvMode(m) { RV.mode = m; try { localStorage.setItem("troms1000-rv-mode", m); } catch (e) {} }
function rvStart() {
  RV.later = new Set(); RV.queue = rvSort(rvList()).map(e => e.id);
  let last = ""; try { last = localStorage.getItem("troms1000-rv-last") || ""; } catch (e) {}
  RV.i = Math.max(0, RV.queue.indexOf(last));   // fortsett der du slapp
  rvRender();
}
function rvClose() {
  $("rvView")?.remove(); document.body.classList.remove("rvOn");
  if (typeof JRN !== "undefined") { JRN.open = null; jrnRender(); }
}
function rvCur() {   // hopp over turer som er ferdige (fått innhold andre steder) eller er valgt bort
  while (RV.i < RV.queue.length) { const e = JRN.list.find(x => x.id === RV.queue[RV.i]); if (e && !RV.prefs.skip.includes(e.id) && rvNeeds(rvMissing(e), RV.mode)) return e; RV.queue.splice(RV.i, 1); }
  return null;
}
function rvRender() {
  let v = $("rvView");
  if (!v) { v = document.createElement("div"); v.id = "rvView"; v.className = "rvView"; v.setAttribute("role", "dialog"); v.setAttribute("aria-label", "Gjennomgang av turer"); document.body.appendChild(v); document.body.classList.add("rvOn"); }
  const e = rvCur(), tot = RV.queue.length;
  if (!e) {
    try { localStorage.removeItem("troms1000-rv-last"); } catch (er) {}
    v.innerHTML = `<div class="rvWrap"><div class="rvDone"><h2>Ferdig 🎉</h2><p class="mut">${rvList().length ? `${rvList().length} tur${rvList().length === 1 ? "" : "er"} mangler fortsatt ${rvWhat(RV.mode)} – de du hoppet over kommer igjen neste gang.` : `Alle turene har ${RV.mode === "pics" ? "bilder" : RV.mode === "txt" ? "beskrivelse" : "bilder og beskrivelse"}.`}</p><button id="rvEnd">Tilbake til dagboka</button></div></div>`;
    $("rvEnd").onclick = rvClose; return;
  }
  try { localStorage.setItem("troms1000-rv-last", e.id); } catch (er) {}
  const m = rvMissing(e), a = e.act || {};
  v.innerHTML = `<div class="rvWrap">
    <div class="rvTop"><b>${RV.i + 1} av ${tot}</b>
      <div class="seg pill" role="group" aria-label="Rekkefølge"><button data-ro="new" class="${RV.order === "new" ? "on" : ""}" aria-pressed="${RV.order === "new"}">Nyest først</button><button data-ro="old" class="${RV.order === "old" ? "on" : ""}" aria-pressed="${RV.order === "old"}">Eldst først</button></div>
      <button class="sec" id="rvX">✕ Avslutt</button></div>
    <div class="seg pill rvModes" role="group" aria-label="Hva vil du gå gjennom?">${[["both", "Bilder og beskrivelse"], ["pics", "Bare bilder"], ["txt", "Bare beskrivelse"]].map(([k, l]) => `<button data-rm="${k}" class="${RV.mode === k ? "on" : ""}" aria-pressed="${RV.mode === k}">${l}</button>`).join("")}</div>
    <div class="rvProg" role="img" aria-label="${RV.i + 1} av ${tot}"><i style="width:${Math.round(100 * RV.i / Math.max(1, tot))}%"></i></div>
    <article class="card rvCard">
      <div class="rvPic">${e.thumb ? `<img src="${e.thumb}" alt="">` : typeof coverMap === "function" ? coverMap(e) : ""}</div>
      <h2 style="margin:10px 0 2px">${esc(e.name)}</h2>
      <div class="mut">${fmtDate(e.date)} ${e.date.slice(0, 4)} · ${fmtKm(a.km)} km · ↑ ${fmtInt(a.up)} m${(e.tops || []).length ? ` · ${esc(e.tops.map(t => t.n).join(", "))}` : ""}</div>
      <div class="rvTags" id="rvTags">${m.pics ? `<span class="rvTag">Mangler bilder</span>` : `<span class="rvTag ok">✓ ${e.photos.length} bilde${e.photos.length === 1 ? "" : "r"}</span>`}${m.txt ? `<span class="rvTag">Mangler beskrivelse</span>` : `<span class="rvTag ok">✓ Beskrivelse</span>`}</div>
      ${RV.mode !== "pics" ? `<label class="mut sm" for="rvTxt">Turbeskrivelse</label>
      <textarea id="rvTxt" placeholder="Skriv noen ord om turen – forhold, utsikt, hvem dere møtte …">${esc(e.text || "")}</textarea>` : ""}
      ${e.owner === FB.user?.uid && typeof guestsUi === "function" ? `<div class="mut sm" style="margin-top:10px">Hvem var med</div>${Object.entries(e.names || {}).filter(([u]) => u !== e.owner).length ? `<div class="mut sm">Innlogget: ${esc(Object.entries(e.names || {}).filter(([u]) => u !== e.owner).map(([, n]) => n).join(", "))}</div>` : ""}<div id="rvPeople"></div>`
        : `<div class="mut sm" style="margin-top:8px">${esc([...Object.values(e.names || {}), ...(e.guests || []).map(g => g?.n || g), ...(e.dogs || []).map(g => (g?.n || g) + " (hund)")].join(", "))}</div>`}
      <p class="mut sm" id="rvMsg" aria-live="polite"></p>
      <div class="chips"><label class="btnlike sec">📷 Bilder<input type="file" id="rvFiles" accept="image/*" multiple hidden></label><button class="sec" id="rvLater">Hopp over</button><button id="rvNext" style="margin-left:auto">Neste →</button></div>
      <button class="linkBtn rvSkip" id="rvSkip">Ikke spør om denne turen igjen</button>
    </article></div>`;
  if ($("rvPeople")) { guestsUi($("rvPeople"), e.guests || []); guestsUi($("rvPeople"), e.dogs || [], "dogs"); }
  // Lagre beskrivelse og turfølge når du går videre
  const saveTxt = async () => {
    const ch = {};
    if ($("rvTxt")) { const t = $("rvTxt").value.trim(); if (t !== String(e.text || "").trim()) ch.text = t; }
    if ($("rvPeople")) { const g = guestsGet($("rvPeople")), dg = guestsGet($("rvPeople"), "dogs");
      if (JSON.stringify(g) !== JSON.stringify(e.guests || [])) ch.guests = g; if (JSON.stringify(dg) !== JSON.stringify(e.dogs || [])) ch.dogs = dg; }
    if (!Object.keys(ch).length) return;
    try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { ...ch, updatedAt: new Date().toISOString() }); Object.assign(e, ch); }
    catch (er) { $("rvMsg").textContent = "Fikk ikke lagret: " + er.message; throw er; } };
  const go = async later => { try { await saveTxt(); } catch (er) { return; } if (later) { RV.queue.push(RV.queue.splice(RV.i, 1)[0]); RV.later.add(e.id); } else RV.i++; rvRender(); scrollTo(0, 0); };
  $("rvX").onclick = async () => { try { await saveTxt(); } catch (er) { if (!confirm("Beskrivelsen ble ikke lagret. Avslutte likevel?")) return; } rvClose(); };
  $("rvNext").onclick = () => go(false);
  $("rvLater").onclick = () => { if (RV.later.has(e.id) && RV.queue.length - RV.i <= RV.later.size) { RV.i++; rvRender(); return; } go(true); };
  $("rvSkip").onclick = async () => { try { await saveTxt(); } catch (er) {} rvSave({ skip: [...new Set([...RV.prefs.skip, e.id])] }); rvRender(); };
  $("rvFiles").onchange = async ev => { const raw = [...ev.target.files]; ev.target.value = ""; if (!raw.length) return;
    $("rvMsg").textContent = `Laster opp ${raw.length} bilde${raw.length === 1 ? "" : "r"} – du kan gå videre mens det skjer. Fremdriften vises nederst.`; const files = await sortFiles(raw); jrnUpload(e.id, files, e.name); };
  v.querySelectorAll("[data-rm]").forEach(b => b.onclick = async () => { if (RV.mode === b.dataset.rm) return; try { await saveTxt(); } catch (er) {}
    rvMode(b.dataset.rm); RV.queue = rvSort(rvList()).map(x => x.id); RV.i = Math.max(0, RV.queue.indexOf(e.id)); rvRender(); });
  v.querySelectorAll("[data-ro]").forEach(b => b.onclick = async () => { if (RV.order === b.dataset.ro) return; try { await saveTxt(); } catch (er) {}
    RV.order = b.dataset.ro; try { localStorage.setItem("troms1000-rv-order", RV.order); } catch (er) {} RV.queue = rvSort(rvList()).map(x => x.id); RV.i = Math.max(0, RV.queue.indexOf(e.id)); rvRender(); });
}
document.addEventListener("keydown", ev => { if (ev.key === "Escape" && $("rvView")) $("rvX")?.click(); });

/* ---------- innstillinger under Mer ---------- */
function rvSettings() {
  if (typeof calCard === "function") calCard();
  let c = $("rvCard");
  if (!c) { const after = $("privCard"); if (!after) return; after.insertAdjacentHTML("beforebegin", `<section class="card" id="rvCard"></section>`); c = $("rvCard"); }
  if (!FB.user) { c.hidden = true; return; } c.hidden = false;
  const p = RV.prefs, paused = p.pauseUntil && p.pauseUntil > todayYmd(), skipped = (typeof JRN !== "undefined" ? JRN.list : []).filter(e => p.skip.includes(e.id));
  c.innerHTML = `<h2>Turer uten bilder eller beskrivelse</h2>
    <label class="chk rvSw"><input type="checkbox" id="rvPics" ${!p.off && p.pics !== false ? "checked" : ""}> Varsle om turer uten bilder</label>
    <label class="chk rvSw"><input type="checkbox" id="rvTxtOn" ${!p.off && p.txt ? "checked" : ""}> Varsle om turer uten beskrivelse</label>
    <p class="mut sm" style="margin:6px 0">${!rvWarnMode() ? "Varselet er skrudd av." : paused ? `På pause til ${fmtDate(p.pauseUntil)}. <button class="linkBtn" id="rvUnpause">Avslutt pausen</button>` : `Varselet: ${rvList(rvWarnMode()).length} tur${rvList(rvWarnMode()).length === 1 ? "" : "er"} mangler ${rvWhat(rvWarnMode())}.`} ${rvList("both").length ? `<button class="linkBtn" id="rvGo2">Gå gjennom nå</button>` : ""}</p>
    ${skipped.length ? `<details><summary class="mut">Turer du har valgt bort (${skipped.length})</summary>${skipped.map(e => `<div class="linkRow" style="margin:6px 0">${esc(e.name)} <span class="mut">${fmtDate(e.date)} ${e.date.slice(0, 4)}</span> <button class="sec sm" data-rvun="${e.id}">Angre</button></div>`).join("")}</details>` : ""}`;
  $("rvPics").onchange = () => rvSave({ off: false, pics: $("rvPics").checked, txt: $("rvTxtOn").checked });
  $("rvTxtOn").onchange = () => rvSave({ off: false, pics: $("rvPics").checked, txt: $("rvTxtOn").checked });
  if ($("rvUnpause")) $("rvUnpause").onclick = () => rvSave({ pauseUntil: "", pauseN: 0 });
  if ($("rvGo2")) $("rvGo2").onclick = () => { showTab("log"); rvStart(); };
  c.querySelectorAll("[data-rvun]").forEach(b => b.onclick = () => rvSave({ skip: p.skip.filter(x => x !== b.dataset.rvun) }));
}
