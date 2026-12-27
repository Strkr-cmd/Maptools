/* Troms 1000+ – turfølge som ikke har logget på.
   Navn lagres på turen (entry.guests = ["Kari", …]). Når personen senere logger på og er med i en felles turgruppe,
   kan eieren koble navnet til kontoen: personen legges da til i members/names på turene, akkurat som om hun var krysset av. */
"use strict";
const gNorm = s => String(s || "").trim().replace(/\s+/g, " ");
const gKey = s => foldN(gNorm(s));
// Alle navn du har brukt på turer du eier, med antall turer
function guestStats() {
  const m = new Map();
  for (const e of JRN.list) if (e.owner === jrnUid()) for (const n of e.guests || []) { const k = gKey(n), c = m.get(k) || { n: gNorm(n), trips: [] }; c.trips.push(e); m.set(k, c); }
  return [...m.values()].sort((a, b) => b.trips.length - a.trips.length || a.n.localeCompare(b.n, "nb"));
}
// Personer du kan koble til: medlemmer i turgruppene dine
function folgePeople() {
  const p = new Map(); for (const g of FB.groups || []) for (const [u, n] of Object.entries(g.names || {})) if (u !== jrnUid()) p.set(u, n);
  return [...p].map(([uid, name]) => ({ uid, name }));
}

/* ---------- velger i «Før i dagboka» og ved redigering ---------- */
function guestsUi(host, init = []) {
  let box = host.parentElement.querySelector(".gBox");
  if (!box) { box = document.createElement("div"); box.className = "gBox"; host.after(box); }
  box.dataset.g = JSON.stringify(init.map(gNorm).filter(Boolean));
  const draw = () => {
    const list = JSON.parse(box.dataset.g), sug = guestStats().map(x => x.n).filter(n => !list.some(l => gKey(l) === gKey(n)));
    box.innerHTML = `<div class="chips" style="margin-top:6px">${list.map((n, i) => `<span class="gChip">${esc(n)} <button type="button" data-gdel="${i}" aria-label="Fjern ${esc(n)}">×</button></span>`).join("")}</div>
      <div class="gAdd"><input type="text" class="gIn" placeholder="＋ Navn, uten innlogging" list="gSug" maxlength="40" autocomplete="off" aria-label="Legg til navn">
        <button type="button" class="sec gAddBtn">Legg til</button></div>
      <datalist id="gSug">${sug.map(n => `<option value="${esc(n)}">`).join("")}</datalist>
      ${sug.length ? `<div class="chips gSugs">${sug.slice(0, 6).map(n => `<button type="button" class="sec sm" data-gsug="${esc(n)}">＋ ${esc(n)}</button>`).join("")}</div>` : ""}`;
    const add = v => { v = gNorm(v); if (!v) return; const l = JSON.parse(box.dataset.g); if (!l.some(x => gKey(x) === gKey(v))) l.push(v); box.dataset.g = JSON.stringify(l); draw(); };
    box.querySelector(".gAddBtn").onclick = () => add(box.querySelector(".gIn").value);
    box.querySelector(".gIn").onkeydown = ev => { if (ev.key === "Enter") { ev.preventDefault(); add(ev.target.value); } };
    box.querySelectorAll("[data-gsug]").forEach(b => b.onclick = () => add(b.dataset.gsug));
    box.querySelectorAll("[data-gdel]").forEach(b => b.onclick = () => { const l = JSON.parse(box.dataset.g); l.splice(+b.dataset.gdel, 1); box.dataset.g = JSON.stringify(l); draw(); });
  };
  draw();
}
const guestsGet = host => { const box = host.parentElement.querySelector(".gBox"); const pending = gNorm(box?.querySelector(".gIn")?.value);
  const l = box ? JSON.parse(box.dataset.g) : []; if (pending && !l.some(x => gKey(x) === gKey(pending))) l.push(pending); return l; };

// Redigere turfølget på en tur du eier
async function guestsEdit(e) {
  let d = $("gDlg"); if (!d) { d = document.createElement("dialog"); d.id = "gDlg"; d.setAttribute("aria-label", "Turfølge"); document.body.appendChild(d); }
  const reg = Object.entries(e.names || {}).filter(([u]) => u !== e.owner).map(([, n]) => n);
  d.innerHTML = `<h2 style="margin-top:0">Hvem var med?</h2>
    ${reg.length ? `<p class="mut" style="margin:0 0 4px">Innlogget: ${esc(reg.join(", "))}</p>` : ""}
    <div class="mut" style="font-size:13px">Navn på dem som ikke har logget på. Du kan koble dem til kontoen deres senere under Statistikk → Turfølge.</div>
    <div id="gHost"></div>
    <div class="chips" style="margin-top:12px"><button id="gSave">Lagre</button><button class="sec" id="gCancel">Avbryt</button></div><p class="mut" id="gMsg" role="status"></p>`;
  d.showModal(); guestsUi($("gHost"), e.guests || []);
  $("gCancel").onclick = () => d.close();
  $("gSave").onclick = async () => {
    const g = guestsGet($("gHost"));
    try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "journal", e.id), { guests: g, updatedAt: new Date().toISOString() }); e.guests = g; const x = JRN.list.find(y => y.id === e.id); if (x) x.guests = g; d.close(); jrnRender(); }
    catch (err) { $("gMsg").textContent = "Kunne ikke lagre: " + err.message; }
  };
}

/* ---------- kortet «Turfølge» i statistikken: koble navn til konto ---------- */
function folgeCard(wrap) {
  const st = guestStats(); if (!st.length) return;
  const people = folgePeople(), grid = wrap.querySelector(".tsGrid"); if (!grid) return;
  const guess = n => { const f = gKey(n).split(" ")[0]; return people.find(p => gKey(p.name) === gKey(n)) || people.find(p => gKey(p.name).split(" ")[0] === f); };
  const html = `<section class="card" id="folgeCard"><h2>Turfølge</h2>
    <p class="mut" style="margin-top:0;font-size:13px">Navn du har lagt til på turer uten at de var innlogget. Når de har logget på og er med i en av turgruppene dine, kan du koble navnet til kontoen. Da får de se turene, med bilder.</p>
    ${st.map((x, i) => { const g = guess(x.n); return `<div class="jRow gRow"><div><b>${esc(x.n)}</b><div class="mut" style="font-size:13px">${x.trips.length} tur${x.trips.length > 1 ? "er" : ""} · ikke koblet${g ? ` · kanskje ${esc(g.name)}?` : ""}</div></div>
      <button class="sec sm" data-glink="${i}">Koble til konto</button></div>`; }).join("")}</section>`;
  const after = wrap.querySelector("#tmMap")?.closest(".card") || grid; after.insertAdjacentHTML("afterend", html);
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
