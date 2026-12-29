/* ---------- Mine data følger kontoen ----------
   Det som før bare lå på enheten (avkrysninger, koblinger, merker og egen liste i Topplista, ignorerte Garmin-aktiviteter
   og små valg) lagres i prefs/{uid} under tl, gm og ui, så det er likt på alle enheter og overlever «slett nettsteddata».
   Første gang en enhet kobles til, slås det lokale og det i skyen sammen. Etter det er skyen fasit. */
const AC = { uid: null, unsub: null, ready: false, t: null, applying: false, last: "" };
const acLS = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
const acLSraw = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
function acLocal() {
  const src = acLSraw("troms1000-listsrc") || "";
  return {
    tl: { links: LINKS, ignore: IGN, done: DONE, marks: [...MARKS], nosync: [...NOSYNC], listsrc: src,
      list: src === "egen" ? (acLSraw("troms1000-list") || "") : "", listP: acLSraw("troms1000-list-punkter") || "" },
    gm: { ign: acLS("troms1000-gmign", []), filt: acLS("troms1000-gmfilt", null) },
    ui: { theme: acLSraw("troms1000-theme") || "auto", pacemode: acLSraw("troms1000-pacemode") || "mine", topfilt: acLS("troms1000-topfilt", null) },
  };
}
function acWatch() {
  const uid = FB.user?.uid || null; if (AC.uid === uid) return;
  AC.unsub && AC.unsub(); AC.unsub = null; AC.uid = uid; AC.ready = false;
  if (!uid || !FB.m) return;
  const { doc, onSnapshot, db } = FB.m;
  AC.unsub = onSnapshot(doc(db, "prefs", uid), d => {
    const cloud = d.exists() ? d.data() : {}, first = !AC.ready, joined = acLSraw("troms1000-acct") === uid;
    AC.ready = true;
    if (first && !joined) {   // første gang på denne enheten: slå sammen
      const L = acLocal(), C0 = cloud.tl || {};
      const mg = { links: { ...(C0.links || {}), ...L.tl.links }, ignore: { ...(C0.ignore || {}), ...L.tl.ignore }, done: { ...(C0.done || {}), ...L.tl.done },
        marks: [...new Set([...(C0.marks || []), ...L.tl.marks])], nosync: [...new Set([...(C0.nosync || []), ...L.tl.nosync])],
        listsrc: L.tl.listsrc || C0.listsrc || "", list: L.tl.list || C0.list || "", listP: L.tl.listP || C0.listP || "" };
      acApply({ tl: mg, gm: { ign: [...new Set([...(cloud.gm?.ign || []), ...L.gm.ign])], filt: L.gm.filt || cloud.gm?.filt || null }, ui: cloud.ui ? { ...cloud.ui } : L.ui });
      try { localStorage.setItem("troms1000-acct", uid); } catch (e) {}
      acPush(true); return;
    }
    if (cloud.tl || cloud.gm || cloud.ui) acApply(cloud);
  }, e => console.warn("mine data:", e.message));
}
// Ta i bruk data fra skyen (uten å sende dem tilbake)
function acApply(c) {
  const sig = JSON.stringify({ tl: c.tl, gm: c.gm, ui: c.ui }); if (sig === AC.last) return;
  AC.applying = true;
  try {
    if (c.tl) {
      LINKS = c.tl.links || {}; IGN = c.tl.ignore || {}; DONE = c.tl.done || {}; MARKS = new Set(c.tl.marks || []); NOSYNC = new Set(c.tl.nosync || []);
      saveLinks(); saveDone(); saveMarks(); saveNoSync();
      try {
        if (c.tl.listsrc) localStorage.setItem("troms1000-listsrc", c.tl.listsrc);
        if (c.tl.list && c.tl.listsrc === "egen") { localStorage.setItem("troms1000-list", c.tl.list); if (scope() !== "points" && $("listIn").value !== c.tl.list) { $("listIn").value = c.tl.list; upd(); } }
        if (c.tl.listP) localStorage.setItem("troms1000-list-punkter", c.tl.listP);
      } catch (e) {}
      if (RAW.length && RESULT_SCOPE !== "points") { RESULT = applyLinks(); render(); } else if (RESULT.length) render();
    }
    if (c.gm) { try { localStorage.setItem("troms1000-gmign", JSON.stringify(c.gm.ign || [])); if (c.gm.filt) localStorage.setItem("troms1000-gmfilt", JSON.stringify(c.gm.filt)); } catch (e) {} }
    if (c.ui) {
      try { if (c.ui.theme) localStorage.setItem("troms1000-theme", c.ui.theme); if (c.ui.pacemode) { localStorage.setItem("troms1000-pacemode", c.ui.pacemode); PACEMODE = c.ui.pacemode; }
        if (c.ui.topfilt) { localStorage.setItem("troms1000-topfilt", JSON.stringify(c.ui.topfilt)); Object.assign(TF, c.ui.topfilt); } } catch (e) {}
      if (typeof applyTheme === "function") applyTheme();
      if (typeof tfRender === "function") tfRender();
    }
  } finally { AC.applying = false; }
  AC.last = sig;
}
// Send endringer (kalles fra lagringsfunksjonene; venter litt så mange endringer blir én skriving)
function acSync() { if (AC.applying || !AC.ready) return; clearTimeout(AC.t); AC.t = setTimeout(() => acPush(), 1500); }
function acPush(now) {
  if (!FB.user || !FB.m || !AC.ready) return;
  const L = acLocal(), sig = JSON.stringify(L); if (!now && sig === AC.last) return;
  AC.last = sig;
  const { doc, setDoc, db } = FB.m;
  setDoc(doc(db, "prefs", FB.user.uid), JSON.parse(JSON.stringify(L)), { mergeFields: ["tl", "gm", "ui"] })
    .catch(e => console.warn("mine data:", e.code === "permission-denied" ? "Firestore-reglene er ikke publisert ennå" : e.message));
}
