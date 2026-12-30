/* ---------- Datoforslag og alternative turer ----------
   En planlagt tur kan ha flere mulige datoer. Avstemningen ligger i invitasjonen (shares/{tok}.poll), så både gruppa i appen
   og de som har fått lenken (også uten konto) kan svare:
   poll = { dates: [ymd…], votes: { nøkkel: { n, uid?, d: { ymd: "y" | "m" | "n" } } }, alts: { id: { n, text, rname?, likes: { nøkkel: 1 } } }, chosen? } */
const POLL = {};   // tok -> share-dokument
const pollKey = () => { if (FB.user) return "u" + FB.user.uid; let k = null; try { k = localStorage.getItem("troms1000-pollkey"); if (!k) { k = "r" + randTok(10); localStorage.setItem("troms1000-pollkey", k); } } catch (e) { k = "r" + randTok(10); } return k; };
function pollName(ask) {
  if (FB.user) return (myName().split(" ")[0] || myName());
  let n = ""; try { n = localStorage.getItem("troms1000-pollname") || ""; } catch (e) {}
  if (!n && ask) { n = (prompt("Navnet ditt (vises for de andre):") || "").trim().slice(0, 40); if (n) try { localStorage.setItem("troms1000-pollname", n); } catch (e) {} }
  return n;
}
const pollDay = d => new Date(d + "T12:00").toLocaleDateString("nb-NO", { weekday: "short", day: "numeric", month: "short" }).replace(".", "");
function pollBest(p) {
  const score = d => Object.values(p.votes || {}).reduce((s, v) => s + (v.d?.[d] === "y" ? 2 : v.d?.[d] === "m" ? 1 : 0), 0);
  return (p.dates || []).slice().sort((a, b) => score(b) - score(a) || a.localeCompare(b))[0] || null;
}
async function pollFetch(tok, force) {
  if (!FB.m) return null;
  if (!force && POLL[tok] && Date.now() - POLL[tok].__at < 30000) return POLL[tok];
  try { const d = await FB.m.getDoc(FB.m.doc(FB.m.db, "shares", tok)); POLL[tok] = d.exists() ? { ...d.data(), __at: Date.now() } : null; } catch (e) { return POLL[tok] || null; }
  document.querySelectorAll(`[data-poll="${tok}"]`).forEach(el => pollRender(el));
  return POLL[tok];
}
// Tegn avstemningen i en boks (på turkortet eller på invitasjonen)
function pollRender(el) {
  const tok = el.dataset.poll, d = POLL[tok], p = d?.poll; if (!p?.dates?.length) { el.innerHTML = ""; return; }
  const me = pollKey(), mine = p.votes?.[me]?.d || {}, best = pollBest(p), lead = el.dataset.lead === "1";
  const rows = Object.entries(p.votes || {}).sort((a, b) => (a[0] === me) - (b[0] === me) || String(a[1].n).localeCompare(String(b[1].n)));
  const can = dd => Object.values(p.votes || {}).filter(v => v.d?.[dd] === "y").length;
  const ic = v => v === "y" ? "✓" : v === "m" ? "?" : v === "n" ? "✗" : "·";
  el.innerHTML = `<div class="pollHead">${p.chosen ? `<b>Valgt: ${pollDay(p.chosen)}</b>` : `<b>Hvilken dag passer?</b><span class="mut sm"> Trykk på din rad for å svare</span>`}</div>
    <div class="pollWrap"><table class="pollTbl"><tr><td></td>${p.dates.map(dd => `<th class="${dd === (p.chosen || best) ? "best" : ""}">${pollDay(dd)}</th>`).join("")}</tr>
    ${rows.filter(([k]) => k !== me).map(([k, v]) => `<tr><td>${esc(v.n || "?")}</td>${p.dates.map(dd => `<td class="${dd === (p.chosen || best) ? "best" : ""} v${v.d?.[dd] || ""}">${ic(v.d?.[dd])}</td>`).join("")}</tr>`).join("")}
    <tr class="pollMe"><td>${esc(pollName() || "Du")}</td>${p.dates.map(dd => `<td class="${dd === (p.chosen || best) ? "best" : ""}"><button class="pv v${mine[dd] || ""}" data-pv="${dd}" aria-label="Ditt svar for ${pollDay(dd)}: ${mine[dd] === "y" ? "passer" : mine[dd] === "m" ? "kanskje" : mine[dd] === "n" ? "passer ikke" : "ikke svart"}">${ic(mine[dd])}</button></td>`).join("")}</tr>
    <tr class="pollSum"><td>Kan</td>${p.dates.map(dd => `<td class="${dd === (p.chosen || best) ? "best" : ""}">${can(dd)}</td>`).join("")}</tr></table></div>
    <div class="chips">${lead && best && !p.chosen ? `<button data-pchoose="${best}">Velg ${pollDay(best)}</button>` : ""}${!p.chosen && p.dates.length < 10 ? `<button class="sec" data-padd="1">＋ Foreslå annen dato</button>` : ""}${lead && p.chosen ? `<button class="sec" data-preopen="1">Åpne avstemningen igjen</button>` : ""}</div>
    <div class="pollAlts"><div class="mut sm">Forslag til annen tur</div>${Object.entries(p.alts || {}).map(([id, a]) => `<div class="pollAlt"><span>${esc(a.rname || a.text)}${a.rname && a.text ? ` <span class="mut">– ${esc(a.text)}</span>` : ""} <span class="mut sm">(${esc(a.n || "")})</span></span><button class="sec sm ${a.likes?.[me] ? "on" : ""}" data-plike="${id}">👍 ${Object.keys(a.likes || {}).length}</button></div>`).join("")}
      <button class="linkBtn" data-palt="1">＋ Foreslå annen tur</button></div>`;
  el.querySelectorAll("[data-pv]").forEach(b => b.onclick = () => { const cur = mine[b.dataset.pv]; pollVote(tok, b.dataset.pv, cur === "y" ? "m" : cur === "m" ? "n" : cur === "n" ? null : "y"); });
  el.querySelectorAll("[data-padd]").forEach(b => b.onclick = () => pollAddDate(tok));
  el.querySelectorAll("[data-palt]").forEach(b => b.onclick = () => pollAltAsk(tok));
  el.querySelectorAll("[data-plike]").forEach(b => b.onclick = () => pollLike(tok, b.dataset.plike));
  el.querySelectorAll("[data-pchoose]").forEach(b => b.onclick = () => pollChoose(tok, b.dataset.pchoose));
  el.querySelectorAll("[data-preopen]").forEach(b => b.onclick = () => pollUpd(tok, { "poll.chosen": FB.m.deleteField() }));
}
async function pollUpd(tok, ch) {
  try { await FB.m.updateDoc(FB.m.doc(FB.m.db, "shares", tok), ch); }
  catch (e) { alert("Fikk ikke lagret: " + (e.code === "permission-denied" ? "invitasjonen er utløpt, eller Firestore-reglene er ikke publisert ennå." : e.message)); }
  await pollFetch(tok, true);
}
function pollVote(tok, date, val) {
  const n = pollName(true); if (!n) return;
  const k = pollKey(), cur = POLL[tok]?.poll?.votes?.[k]?.d || {}, d = { ...cur }; if (val) d[date] = val; else delete d[date];
  pollUpd(tok, { [`poll.votes.${k}`]: { n, ...(FB.user ? { uid: FB.user.uid } : {}), d, at: nowIso() } });
}
function pollAddDate(tok) {
  let dd = $("pollDateDlg");
  if (!dd) { dd = document.createElement("dialog"); dd.id = "pollDateDlg"; dd.setAttribute("aria-labelledby", "pdT"); document.body.appendChild(dd); }
  dd.innerHTML = `<h2 id="pdT" style="margin:0 0 8px">Foreslå annen dato</h2><input type="date" id="pdIn" min="${todayYmd()}" style="width:100%"><p class="mut sm" id="pdMsg"></p>
    <div class="chips"><button id="pdOk">Legg til</button><button class="sec" id="pdX">Avbryt</button></div>`;
  dd.showModal(); $("pdX").onclick = () => dd.close();
  $("pdOk").onclick = () => { const v = $("pdIn").value, p = POLL[tok]?.poll || {};
    if (!v) { $("pdMsg").textContent = "Velg en dato."; return; } if ((p.dates || []).includes(v)) { $("pdMsg").textContent = "Den datoen er allerede med."; return; }
    const n = pollName(true); if (!n) return; dd.close();
    const k = pollKey(), mine = { ...(p.votes?.[k]?.d || {}), [v]: "y" };
    pollUpd(tok, { "poll.dates": [...(p.dates || []), v].sort(), [`poll.votes.${k}`]: { n, ...(FB.user ? { uid: FB.user.uid } : {}), d: mine, at: nowIso() } }); };
}
function pollAltAsk(tok) {
  let dd = $("pollAltDlg");
  if (!dd) { dd = document.createElement("dialog"); dd.id = "pollAltDlg"; dd.setAttribute("aria-labelledby", "paT"); document.body.appendChild(dd); }
  const opts = [...(typeof ROUTES !== "undefined" ? ROUTES : []), ...(FB.routes || []).filter(r => !ROUTES.some(x => x.id === r.id))].slice(0, 60);
  dd.innerHTML = `<h2 id="paT" style="margin:0 0 8px">Foreslå annen tur</h2>
    ${opts.length ? `<label class="mut sm" for="paR">Fra rutene dine</label><select id="paR" style="width:100%"><option value="">– Velg rute –</option>${opts.map(r => `<option value="${esc(r.id)}">${esc(r.name)}${r.km ? ` (${r.km} km)` : ""}</option>`).join("")}</select>` : ""}
    <label class="mut sm" for="paT2" style="display:block;margin-top:8px">${opts.length ? "Eller skriv" : "Skriv forslaget"}</label><input id="paT2" maxlength="120" placeholder="F.eks. Rihpovárri fra Skibotndalen" style="width:100%">
    <p class="mut sm" id="paMsg"></p><div class="chips"><button id="paOk">Foreslå</button><button class="sec" id="paX">Avbryt</button></div>`;
  dd.showModal(); $("paX").onclick = () => dd.close();
  $("paOk").onclick = () => { const rid = $("paR")?.value || "", r = opts.find(x => x.id === rid), text = $("paT2").value.trim();
    if (!r && !text) { $("paMsg").textContent = "Velg en rute eller skriv et forslag."; return; }
    const n = pollName(true); if (!n) return; dd.close();
    pollUpd(tok, { [`poll.alts.a${randTok(8)}`]: { n, text, ...(r ? { rname: r.name, km: r.km ?? null } : {}), likes: { [pollKey()]: 1 }, at: nowIso() } }); };
}
function pollLike(tok, id) {
  const k = pollKey(), on = !!POLL[tok]?.poll?.alts?.[id]?.likes?.[k];
  pollUpd(tok, { [`poll.alts.${id}.likes.${k}`]: on ? FB.m.deleteField() : 1 });
}
// Turlederen velger dato: turen flyttes, invitasjonen og kalenderen oppdateres, gruppa får varsel
async function pollChoose(tok, date) {
  const t = allTrips().find(x => x.share === tok && !x.invited);
  if (!confirm(`Velge ${pollDay(date)} for turen?`)) return;
  await pollUpd(tok, { "poll.chosen": date });
  if (t) {
    if (t.kind === "grp") { try { await FB.m.updateDoc(rtRef(t.fid), { [`trips.${t.id}.date`]: date }); ntfyRoute(t.fid, `📅 Dato valgt: ${t.name}`, `${t.name} blir ${fmtDate(date)} kl. ${t.time}.`); } catch (e) { alert(e.message); } }
    else { const x = TRIPS.find(y => y.id === t.id); if (x) { x.date = date; ptPut(x); saveTrips(); } }
    if (typeof tripShareSync === "function") tripShareSync({ ...t, date });
  }
  renderTrips();
}
// Start en avstemning på en planlagt tur (eller foreslå en annen dag på en tur med fast dato)
async function pollStart(t) {
  if (!FB.user) { needAuth("Logg inn for å foreslå datoer", "Med en konto kan du lage datoavstemninger som også virker for dem uten konto."); return; }
  let tok = t.share;
  try {
    if (!tok) {
      const { doc, setDoc, updateDoc, db, Timestamp } = FB.m; tok = randTok(24);
      await setDoc(doc(db, "shares", tok), { owner: FB.user.uid, ownerName: myName().split(" ")[0], kind: "trip", title: t.name || "Tur", created: nowIso(),
        exp: Timestamp.fromMillis(Math.min(Date.parse(t.date + "T23:59") + 21 * 864e5, Date.now() + 30 * 864e5 - 6e4)), trip: tripShareData(t), rsvp: {}, poll: { dates: [t.date], votes: {}, alts: {} } });
      if (t.kind === "grp") await updateDoc(rtRef(t.fid), { [`trips.${t.id}.share`]: tok });
      else { const x = TRIPS.find(y => y.id === t.id); if (x) { x.share = tok; ptPut(x); saveTrips(); } }
    } else {
      const d = await pollFetch(tok, true);
      if (!d?.poll) await pollUpd(tok, { poll: { dates: [d?.trip?.date || t.date], votes: {}, alts: {} } });
    }
  } catch (e) { alert("Fikk ikke startet avstemningen: " + (e.code === "permission-denied" ? "Firestore-reglene er ikke publisert ennå." : e.message)); return; }
  await pollFetch(tok, true);
  pollAddDate(tok);
}
