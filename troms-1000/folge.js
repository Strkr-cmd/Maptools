/* Troms 1000+ – turfølge som ikke har logget på.
   Navn lagres på turen (entry.guests = ["Kari", …]). Når personen senere logger på og er med i en felles turgruppe,
   kan eieren koble navnet til kontoen: personen legges da til i members/names på turene, akkurat som om hun var krysset av. */
"use strict";
const gNorm = s => String(s || "").trim().replace(/\s+/g, " ");
const gKey = s => foldN(gNorm(s));
// Alle navn du har brukt på turer du eier, med antall turer
function guestStats() { return nameStats("guests"); }
// Personer du kan koble til: medlemmer i turgruppene dine
function folgePeople() {
  const p = new Map(); for (const g of FB.groups || []) for (const [u, n] of Object.entries(g.names || {})) if (u !== jrnUid()) p.set(u, n);
  return [...p].map(([uid, name]) => ({ uid, name }));
}

/* ---------- velger i «Før i dagboka» og ved redigering: navn uten innlogging (guests) og hunder (dogs) ---------- */
const NKIND = { guests: { p: "g", ph: "＋ Navn, uten innlogging", lbl: "" }, dogs: { p: "d", ph: "＋ Hundens navn", lbl: "Hund" } };
function nameStats(key) {
  const m = new Map();
  for (const e of JRN.list) if (e.owner === jrnUid()) for (const n of e[key] || []) { const k = gKey(n), c = m.get(k) || { n: gNorm(n), trips: [] }; c.trips.push(e); m.set(k, c); }
  return [...m.values()].sort((a, b) => b.trips.length - a.trips.length || a.n.localeCompare(b.n, "nb"));
}
function guestsUi(host, init = [], key = "guests") {
  const K = NKIND[key], P = K.p;
  let box = host.parentElement.querySelector(`.${P}Box`);
  if (!box) { box = document.createElement("div"); box.className = `${P}Box`; (key === "dogs" ? (host.parentElement.querySelector(".gBox") || host) : host).after(box); }
  box.dataset.g = JSON.stringify(init.map(gNorm).filter(Boolean));
  const draw = () => {
    const list = JSON.parse(box.dataset.g), sug = nameStats(key).map(x => x.n).filter(n => !list.some(l => gKey(l) === gKey(n)));
    box.innerHTML = `${K.lbl ? `<div class="nLbl">${dogSvg()} ${K.lbl}</div>` : ""}<div class="chips" style="margin-top:6px">${list.map((n, i) => `<span class="gChip">${esc(n)} <button type="button" data-${P}del="${i}" aria-label="Fjern ${esc(n)}">×</button></span>`).join("")}</div>
      <div class="gAdd"><input type="text" class="${P}In" placeholder="${K.ph}" list="${P}Sug" maxlength="40" autocomplete="off" aria-label="${key === "dogs" ? "Legg til hund" : "Legg til navn"}">
        <button type="button" class="sec ${P}AddBtn">Legg til</button></div>
      <datalist id="${P}Sug">${sug.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      ${sug.length ? `<div class="chips gSugs">${sug.slice(0, 6).map(n => `<button type="button" class="sec sm" data-${P}sug="${esc(n)}">＋ ${esc(n)}</button>`).join("")}</div>` : ""}`;
    const add = v => { v = gNorm(v); if (!v) return; const l = JSON.parse(box.dataset.g); if (!l.some(x => gKey(x) === gKey(v))) l.push(v); box.dataset.g = JSON.stringify(l); draw(); };
    box.querySelector(`.${P}AddBtn`).onclick = () => add(box.querySelector(`.${P}In`).value);
    box.querySelector(`.${P}In`).onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); add(ev.target.value); } };
    box.querySelectorAll(`[data-${P}sug]`).forEach(b => b.onclick = () => add(b.dataset[P + "sug"]));
    box.querySelectorAll(`[data-${P}del]`).forEach(b => b.onclick = () => { const l = JSON.parse(box.dataset.g); l.splice(+b.dataset[P + "del"], 1); box.dataset.g = JSON.stringify(l); draw(); });
  };
  draw();
}
const guestsGet = (host, key = "guests") => { const P = NKIND[key].p, box = host.parentElement.querySelector(`.${P}Box`); const pending = gNorm(box?.querySelector(`.${P}In`)?.value);
  const l = box ? JSON.parse(box.dataset.g) : []; if (pending && !l.some(x => gKey(x) === gKey(pending))) l.push(pending); return l; };
const dogSvg = () => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" style="width:16px;height:16px;vertical-align:-3px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round"><path d="M5 11l1-5 3 2h5l3-2 1 5"/><path d="M6 11c0 5 2.5 8 6 8s6-3 6-8"/><circle cx="10" cy="12" r=".6"/><circle cx="14" cy="12" r=".6"/><path d="M11.5 15h1"/></svg>`;

// Redigere turfølget på en tur du eier
async function guestsEdit(e) {
  let d = $("gDlg"); if (!d) { d = document.createElement("dialog"); d.id = "gDlg"; d.setAttribute("aria-label", "Turfølge"); document.body.appendChild(d); }
  const reg = Object.entries(e.names || {}).filter(([u]) => u !== e.owner).map(([, n]) => n);
  d.innerHTML = `<h2 style="margin-top:0">Hvem var med?</h2>
    ${reg.length ? `<p class="mut" style="margin:0 0 4px">Innlogget: ${esc(reg.join(", "))}</p>` : ""}
    <div class="mut" style="font-size:13px">Navn på dem som ikke har logget på. Du kan koble dem til kontoen deres senere under Statistikk → Turfølge.</div>
    <div id="gHost"></div>
    <div class="chips" style="margin-top:12px"><button id="gSave">Lagre</button><button class="sec" id="gCancel">Avbryt</button></div><p class="mut" id="gMsg" role="status"></p>`;
  d.showModal(); guestsUi($("gHost"), e.guests || []); guestsUi($("gHost"), e.dogs || [], "dogs");
  $("gCancel").onclick = () => d.close();
  $("gSave").onclick = async () => {
    const g = guestsGet($("gHost")), dg = guestsGet($("gHost"), "dogs");
    try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { guests: g, dogs: dg, updatedAt: new Date().toISOString() }); e.guests = g; e.dogs = dg; const x = JRN.list.find(y => y.id === e.id); if (x) { x.guests = g; x.dogs = dg; } d.close(); jrnRender(); }
    catch (err) { $("gMsg").textContent = "Kunne ikke lagre: " + err.message; }
  };
}

/* ---------- kortet «Turfølge» i statistikken: koble navn til konto ---------- */
function folgeCard(wrap) {
  const st = guestStats(); if (!st.length) return;
  const people = folgePeople(), grid = wrap.querySelector(".tsGrid"); if (!grid) return;
  const guess = n => { const f = gKey(n).split(" ")[0]; return people.find(p => gKey(p.name) === gKey(n)) || people.find(p => gKey(p.name).split(" ")[0] === f); };
  const html = `<section class="card" id="folgeCard"><h2>Turfølge</h2>
    <p class="mut" style="margin-top:0;font-size:13px">Navn du har lagt til på turer uten at de var innlogget. «Send lenke» lager en lenke som legger dem til på turene når de åpner den og logger inn – uten felles turgruppe. Er de allerede med i en av turgruppene dine, kan du koble navnet direkte.</p>
    ${st.map((x, i) => { const g = guess(x.n); return `<div class="jRow gRow"><div><b>${esc(x.n)}</b><div class="mut" style="font-size:13px">${x.trips.length} tur${x.trips.length > 1 ? "er" : ""} · ikke koblet${g ? ` · kanskje ${esc(g.name)}?` : ""}</div></div>
      <div class="chips" style="margin:0;flex:none"><button class="sec sm" data-ginv="${i}">Send lenke</button><button class="sec sm" data-glink="${i}">Koble til konto</button></div></div>`; }).join("")}</section>`;
  const after = wrap.querySelector("#tmMap")?.closest(".card") || grid; after.insertAdjacentHTML("afterend", html);
  wrap.querySelectorAll("[data-ginv]").forEach(b => b.onclick = async () => { const x = st[+b.dataset.ginv]; b.disabled = true; try { await tripInvite(x.trips, x.n); } catch (err) { alert("Kunne ikke lage lenken: " + (err.code === "permission-denied" ? "de nye Firestore-reglene er ikke publisert." : err.message)); } b.disabled = false; });
  wrap.querySelectorAll("[data-glink]").forEach(b => b.onclick = () => folgeLink(st[+b.dataset.glink], people, guess(st[+b.dataset.glink].n)));
}
function folgeLink(x, people, g) {
  let d = $("gDlg"); if (!d) { d = document.createElement("dialog"); d.id = "gDlg"; document.body.appendChild(d); }
  d.innerHTML = `<h2 style="margin-top:0">Koble «${esc(x.n)}» til en konto</h2>
    ${people.length ? `<p class="mut" style="margin-top:0">Velg personen. Hun eller han må ha logget på og være med i en av turgruppene dine.</p>
      <div class="gPick">${people.map(p => `<label class="chk"><input type="radio" name="gp" value="${p.uid}" data-n="${esc(p.name)}" ${g && g.uid === p.uid ? "checked" : ""}> ${esc(p.name)}</label>`).join("")}</div>
      <p class="warnBox">${esc(x.n)} blir lagt til på ${x.trips.length} tur${x.trips.length > 1 ? "er" : ""} og får se dem, med spor og bilder: ${esc(x.trips.slice(0, 5).map(e => e.name).join(", "))}${x.trips.length > 5 ? " …" : ""}</p>`
      : `<p>Ingen andre i turgruppene dine ennå. Inviter ${esc(x.n)} til en gruppe først (Planlegg → 🔗 Inviter).</p>`}
    <div class="chips"><button id="gGo" ${people.length ? "" : "hidden"}>Koble</button><button class="sec" id="gCancel">Avbryt</button></div><p class="mut" id="gMsg" role="status"></p>`;
  d.showModal(); $("gCancel").onclick = () => d.close();
  if (!people.length) return;
  $("gGo").onclick = async () => {
    const r = d.querySelector("input[name=gp]:checked"); if (!r) { $("gMsg").textContent = "Velg en person."; return; }
    const uid = r.value, name = r.dataset.n; $("gGo").disabled = true; let ok = 0, fail = 0;
    for (const e of x.trips) {
      try {
        const guests = (e.guests || []).filter(n => gKey(n) !== gKey(x.n)), members = e.members.includes(uid) ? e.members : [...e.members, uid], names = { ...(e.names || {}), [uid]: name };
        await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { guests, members, names, updatedAt: new Date().toISOString() });
        Object.assign(e, { guests, members, names }); ok++; $("gMsg").textContent = `Kobler … ${ok} av ${x.trips.length}`;
      } catch (err) { fail++; }
    }
    $("gMsg").textContent = `${name} er lagt til på ${ok} tur${ok === 1 ? "" : "er"}${fail ? `, ${fail} feilet` : ""}.`;
    setTimeout(() => { d.close(); jrnRender(); }, 1200);
  };
}

/* ---------- turlenke: legg til noen som var med, uten felles turgruppe ---------- */
// Lager en lenke som virker i 7 dager. Den som åpner den og logger inn, legges til på turene (og navnet fjernes fra turfølget).
async function tripInvite(trips, guest) {
  const { doc, setDoc, updateDoc, db, Timestamp } = FB.m, code = randTok(16), exp = Timestamp.fromMillis(Date.now() + 7 * 864e5);
  await setDoc(doc(db, "jinv", code), { owner: jrnUid(), ownerName: (FB.user.displayName || "").split(" ")[0], guest: guest || null,
    trips: trips.map(e => ({ id: e.id, name: e.name, date: e.date })), exp, created: new Date().toISOString() });
  for (const e of trips) { await updateDoc(doc(db, "journal", e.id), { inv: { code, exp }, updatedAt: new Date().toISOString() }); e.inv = { code, exp }; }
  const url = `${location.origin}${location.pathname}#ji=${code}`, txt = `${guest ? guest + ", du" : "Du"} er med på ${trips.length === 1 ? `«${trips[0].name}»` : `${trips.length} turer`} i Troms 1000+. Åpne lenken og logg inn, så kommer ${trips.length === 1 ? "turen" : "turene"} i dagboka di:`;
  if (navigator.share) { try { await navigator.share({ title: "Troms 1000+", text: txt, url }); return; } catch (err) { if (err.name === "AbortError") return; } }
  copyText(url, "Lenken er kopiert. Send den til den som var med – den virker i 7 dager.");
}
function tripInviteAsk(e) {
  let d = $("gDlg"); if (!d) { d = document.createElement("dialog"); d.id = "gDlg"; document.body.appendChild(d); }
  const gs = e.guests || [];
  d.innerHTML = `<h2 style="margin-top:0">Legg til en som var med</h2>
    <p class="mut" style="margin-top:0">Lag en lenke du sender til den som var med. Når hun eller han åpner den og logger inn, kommer turen i dagboka deres, med spor og bilder. Dere trenger ikke være i samme turgruppe. Lenken virker i 7 dager.</p>
    ${gs.length ? `<div class="gPick">${gs.map((g, i) => `<label class="chk"><input type="radio" name="ig" value="${esc(g)}" ${i === 0 ? "checked" : ""}> ${esc(g)}</label>`).join("")}<label class="chk"><input type="radio" name="ig" value=""> Noen andre</label></div>` : ""}
    <div class="chips" style="margin-top:12px"><button id="igGo">Lag lenke</button><button class="sec" id="igX">Avbryt</button></div><p class="mut" id="igMsg" role="status"></p>`;
  d.showModal(); $("igX").onclick = () => d.close();
  $("igGo").onclick = async () => { const g = d.querySelector("input[name=ig]:checked")?.value || null; $("igGo").disabled = true;
    try { await tripInvite([e], g); d.close(); } catch (err) { $("igMsg").textContent = "Kunne ikke lage lenken: " + (err.code === "permission-denied" ? "de nye Firestore-reglene er ikke publisert." : err.message); $("igGo").disabled = false; } };
}
// Den som får lenken: vis hvilke turer det gjelder, og legg til seg selv
async function jinvJoin() {
  const code = (() => { try { return localStorage.getItem("troms1000-jinv"); } catch (e) { return null; } })(); if (!code || !FB.user) return;
  const forget = () => { try { localStorage.removeItem("troms1000-jinv"); } catch (e) {} };
  const { doc, getDoc, updateDoc, arrayUnion, arrayRemove, db } = FB.m;
  let inv; try { const s = await getDoc(doc(db, "jinv", code)); inv = s.exists() ? s.data() : null; } catch (e) { inv = null; }
  if (!inv) { forget(); alert("Lenken er utløpt eller ugyldig. Be om en ny."); return; }
  if (inv.owner === jrnUid()) { forget(); return; }
  const list = inv.trips || [];
  if (!confirm(`${inv.ownerName || "Noen"} har lagt deg til på ${list.length === 1 ? "turen" : `${list.length} turer`}:\n\n${list.map(t => `• ${t.name} (${fmtDate(t.date)} ${String(t.date).slice(0, 4)})`).join("\n")}\n\nBli med? Du får se ${list.length === 1 ? "turen" : "turene"} med spor og bilder i dagboka di, og de andre som var med ser navnet ditt.`)) { forget(); return; }
  const me = jrnUid(), name = FB.user.displayName || FB.user.email || "Turvenn"; let ok = 0;
  for (const t of list) {
    const upd = { members: arrayUnion(me), [`names.${me}`]: name, joinCode: code, updatedAt: new Date().toISOString() };
    if (inv.guest) upd.guests = arrayRemove(inv.guest);
    try { await updateDoc(doc(db, "journal", t.id), upd); ok++; } catch (e) {}
  }
  forget();
  alert(ok ? `Du er lagt til på ${ok === 1 ? "turen" : `${ok} turer`}. ${ok === 1 ? "Den" : "De"} ligger i dagboka di.` : "Kunne ikke legge deg til. Lenken kan være utløpt – be om en ny.");
  if (ok && typeof showTab === "function") showTab("log");
}
(function jinvBoot() {
  const m = location.hash.match(/ji=([\w-]+)/); if (!m) return;
  try { localStorage.setItem("troms1000-jinv", m[1]); } catch (e) {}
  history.replaceState(null, "", location.pathname + location.search);
  if (typeof showTab === "function") showTab("log");
  // Ikke logget inn: be om innlogging, så fullføres koblingen når innloggingen er klar
  setTimeout(() => { if (FB.ok && !FB.user && typeof needLogin === "function") needLogin(); }, 2500);
})();
