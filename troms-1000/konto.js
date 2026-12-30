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

/* ---------- Innlogging: velkomstark første gang, knapp øverst og vennlige påminnelser ---------- */
const WELCOME_KEY = "troms1000-welcome";
const LOGIN_PERKS = [["notebook", "Turdagbok med spor, bilder og hvem som var med"], ["devices", "Ruter og planer på telefon og PC"], ["users", "Turgrupper: del ruter og planlegg sammen"],
  ["target", "Mål og topplister med venner"], ["download", "Hent turene fra Garmin"]];
const PERK_SVG = {
  notebook: '<path d="M6 3h11a1 1 0 011 1v16a1 1 0 01-1 1H6zM9 3v18M12 8h4M12 12h4"/>', devices: '<rect x="3" y="5" width="13" height="10" rx="1"/><path d="M7 19h5M17 9h4v11h-4z"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3 3-5 6-5s6 2 6 5M16 5a3 3 0 010 6M18 15c2 .5 3 2 3 5"/>', target: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="1"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>' };
// Velkomst- og innloggingsark. why: egen tekst når innlogging trengs for noe bestemt (f.eks. en invitasjon)
function loginSheet(why) {
  if (FB.user) return;
  let d = $("loginDlg");
  if (!d) { d = document.createElement("dialog"); d.id = "loginDlg"; d.className = "loginDlg"; d.setAttribute("aria-labelledby", "lgT"); document.body.appendChild(d); }
  d.innerHTML = `<div class="lgGrab" aria-hidden="true"></div>
    <h2 id="lgT">${why?.title ? esc(why.title) : "Velkommen til Troms 1000+"}</h2>
    <p class="mut" style="margin:2px 0 12px">${why?.text ? esc(why.text) : "Planlegg turer, før dagbok og jakt på toppene i Troms."}</p>
    <ul class="lgPerks">${LOGIN_PERKS.map(([ic, t]) => `<li><svg class="gl" viewBox="0 0 24 24" aria-hidden="true">${PERK_SVG[ic]}</svg>${t}</li>`).join("")}</ul>
    <button id="lgGo" class="lgGo">Logg inn med Google</button>
    <button id="lgSkip" class="linkBtn lgSkip">${why ? "Ikke nå" : "Fortsett uten å logge inn"}</button>
    <p class="mut sm lgNote">Uten konto: planlegge ruter, Topplista, vær og skredvarsel. Du kan logge inn når som helst med knappen øverst til høyre.</p>
    <p class="mut sm" id="lgMsg" role="status"></p>${loginWhyHtml()}`;
  if (!d.open) d.showModal();
  try { localStorage.setItem(WELCOME_KEY, "1"); } catch (e) {}
  $("lgSkip").onclick = () => d.close();
  $("lgGo").onclick = async () => { $("lgMsg").textContent = "Åpner Google …"; try { await fbLogin(); if (FB.user) d.close(); else $("lgMsg").textContent = ""; } catch (e) { $("lgMsg").textContent = "Innloggingen feilet: " + e.message; } };
  d.onclick = ev => { if (ev.target === d) d.close(); };   // trykk utenfor lukker
}
// Første gang (eller når man kommer fra en invitasjon): vis arket
function welcomeMaybe() {
  if (FB.user || !FB.ok) return;
  let seen = false, jinv = null; try { seen = !!localStorage.getItem(WELCOME_KEY); jinv = localStorage.getItem("troms1000-jinv"); } catch (e) {}
  if (FB.invite) return;   // gruppeinvitasjoner har sitt eget ark
  if (jinv) { setTimeout(() => loginSheet({ title: "Du er invitert på en tur", text: "Logg inn for å bli med på turen og få den i dagboka di." }), 600); return; }
  if (/mal=|vis=/.test(location.hash)) return;   // offentlige mål og delte lenker kan ses uten innlogging
  if (!seen) setTimeout(() => { if (!FB.user && !document.querySelector("dialog[open]")) loginSheet(); }, 900);
}
// Knapp øverst til høyre: «Logg inn» eller initialene dine
function acctBtnRender() {
  let b = $("acctBtn");
  if (!b) { b = document.createElement("button"); b.id = "acctBtn"; b.className = "acctBtn"; document.body.appendChild(b);
    b.onclick = () => { if (FB.user) { showTab("more"); setTimeout(() => ($("acctBox") || $("acctCard") || $("rvCard"))?.scrollIntoView({ behavior: "smooth", block: "start" }), 150); } else loginSheet(); }; }
  if (FB.user) { const n = (FB.user.displayName || FB.user.email || "?").trim(), ini = n.split(/\s+/).map(w => w[0]).slice(0, 2).join("").toUpperCase();
    b.classList.add("in"); b.textContent = ini; b.setAttribute("aria-label", `Konto: ${n}`); b.title = n; }
  else { b.classList.remove("in"); b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/></svg><span>Logg inn</span>`; b.setAttribute("aria-label", "Logg inn"); b.title = "Logg inn for dagbok, turgrupper og mål"; }
  b.hidden = !FB.ok;
}
// Vennlig påminnelse én gang per type
function loginNudge(kind, txt) {
  if (FB.user) return;
  let seen = {}; try { seen = JSON.parse(localStorage.getItem("troms1000-nudge") || "{}"); } catch (e) {}
  if (seen[kind]) return; seen[kind] = 1; try { localStorage.setItem("troms1000-nudge", JSON.stringify(seen)); } catch (e) {}
  const t = document.createElement("div"); t.className = "goalToast"; t.setAttribute("role", "status");
  t.innerHTML = `<span>${esc(txt)}</span><button class="sec sm">Logg inn</button>`;
  t.querySelector("button").onclick = () => { t.remove(); loginSheet(); };
  document.body.appendChild(t); setTimeout(() => t.remove(), 10000);
}
// Brukes der noe krever innlogging, i stedet for en alert
function needAuth(title, text) { if (FB.user) return true; loginSheet({ title, text }); return false; }

// «Hvordan virker innlogging?» – kort og ærlig, brukes i velkomstarket og på turinvitasjoner
function loginWhyHtml() {
  return `<details class="lgWhy"><summary>Hvordan virker innlogging? Vis mer</summary><ul>
    <li>Du logger inn hos Google. Appen ser aldri passordet ditt – bare navn, e-post og profilbilde.</li>
    <li>Turene lagres hos Google (Firebase). Bare du og de du deler med kan lese dem – det sjekkes på serveren, ikke bare i appen.</li>
    <li>Ingen reklame, ingenting selges, og appen leser ikke e-post eller annet i Google-kontoen din.</li>
    <li>Du kan laste ned eller slette alt når som helst under Mer → Personvern.</li></ul></details>`;
}
