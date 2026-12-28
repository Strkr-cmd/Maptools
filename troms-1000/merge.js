/* Troms 1000+ – slå sammen en tur som er delt i to (klokka stoppet på toppen eller i en pause).
   Den første turen beholdes og får spor, bilder, tekst og turfølge fra den andre. Den andre slettes. */
"use strict";
const MERGE_GAP = 3 * 36e5, MERGE_DIST = 500;

// Sporet som punkter med høyde og tid
function entryRaw(e) {
  const p = decPoly(e.act?.p || ""), t0 = e.act?.t0;
  return p.map((q, i) => ({ lat: q.lat, lon: q.lon, ele: e.act.e?.[i] > -9000 ? e.act.e[i] : null, t: t0 && e.act.ts?.[i] >= 0 ? t0 + e.act.ts[i] * 1000 : null }));
}
const endOf = e => { const s = startOf(e); return s != null && e.act?.elapsed ? s + e.act.elapsed * 1000 : null; };
const lastPt = e => { const p = decPoly(e.act?.p || ""); return p[p.length - 1] || null; };
const firstPt = e => decPoly(e.act?.p || "")[0] || null;
// Ser B ut som fortsettelsen av A? Samme dag, starter innen 3 timer etter at A slutter, og innen 500 m fra der A sluttet
function isContinuation(a, b) {
  if (a.id === b.id || a.date !== b.date || a.owner !== jrnUid() || b.owner !== jrnUid()) return false;
  const ea = endOf(a), sb = startOf(b); if (ea == null || sb == null) return false;
  const gap = sb - ea; if (gap < -10 * 6e4 || gap > MERGE_GAP) return false;
  const pa = lastPt(a), pb = firstPt(b); return !!(pa && pb && C.distM(pa, pb) <= MERGE_DIST);
}
const mergeNext = a => JRN.list.find(b => isContinuation(a, b)) || null;

// Merker i lista: «Ser ut som fortsettelse av …» med knapp
function mergeMark(el) {
  el.querySelectorAll(".jGrid > [data-j]").forEach(c => {
    const a = JRN.list.find(x => x.id === c.dataset.j); if (!a) return; const b = mergeNext(a); if (!b) return;
    const bar = document.createElement("div"); bar.className = "mergeBar";
    bar.innerHTML = `<span>Ser ut til å fortsette i «${esc(b.name)}» kl. ${esc(b.time || "")}</span><button class="sec sm" type="button">Slå sammen</button>`;
    bar.querySelector("button").onclick = ev => { ev.stopPropagation(); mergeAsk(a, b); };
    bar.onclick = ev => ev.stopPropagation(); bar.onkeydown = ev => ev.stopPropagation();
    c.querySelector(".jTxt")?.appendChild(bar);
  });
}
// Fra turen: velg hvilken tur samme dag den skal slås sammen med
function mergePick(e) {
  const same = JRN.list.filter(x => x.id !== e.id && x.date === e.date && x.owner === jrnUid());
  let d = $("mergeDlg"); if (!d) { d = document.createElement("dialog"); d.id = "mergeDlg"; d.setAttribute("aria-label", "Slå sammen"); document.body.appendChild(d); }
  d.innerHTML = `<h2 style="margin-top:0">Slå sammen med …</h2>
    ${same.length ? `<p class="mut" style="margin-top:0">Turer du har ført samme dag. Den som startet først beholdes.</p><div class="gPick">${same.map(x => `<label class="chk"><input type="radio" name="mg" value="${x.id}" ${isContinuation(e, x) || isContinuation(x, e) ? "checked" : ""}> <span><b>${esc(x.name)}</b> <span class="mut">kl. ${esc(x.time || "?")} · ${fmtKm(x.act?.km)} km · ↑ ${fmtInt(x.act?.up)} m</span></span></label>`).join("")}</div>`
      : `<p>Ingen andre turer i dagboka ${fmtDate(e.date)}.</p>`}
    <div class="chips"><button id="mgGo" ${same.length ? "" : "hidden"}>Videre</button><button class="sec" id="mgX">Avbryt</button></div>`;
  d.showModal(); $("mgX").onclick = () => d.close();
  if (same.length) $("mgGo").onclick = () => { const r = d.querySelector("input[name=mg]:checked"); if (!r) return; d.close(); const o = JRN.list.find(x => x.id === r.value); mergeAsk(e, o); };
}
// Oppsummering før sammenslåing
async function mergeAsk(x, y) {
  const [a, b] = (startOf(x) ?? 0) <= (startOf(y) ?? 0) ? [x, y] : [y, x];
  const st = trackStats([...entryRaw(a), ...entryRaw(b)]);
  const phB = await jrnPhotos(b.id).catch(() => []), others = phB.filter(p => p.by && p.by !== jrnUid());
  const names = [...new Set(others.map(p => b.names?.[p.by] || "andre"))].join(", ");
  const msg = `Slå sammen «${a.name}» (kl. ${a.time || "?"}) og «${b.name}» (kl. ${b.time || "?"})?\n\n→ ${fmtKm(st.km)} km · ↑ ${fmtInt(st.up)} m${st.moving ? ` · ${fmtDur(st.moving)} i bevegelse` : ""}\n\n«${a.name}» beholdes og får sporet, bildene, teksten og turfølget fra «${b.name}». Topper, tid og høydeprofil regnes ut på nytt. «${b.name}» slettes. Dette kan ikke angres.`
    + (others.length ? `\n\nOBS: ${others.length} bilde${others.length > 1 ? "r" : ""} lastet opp av ${names} kan ikke flyttes og forsvinner med «${b.name}».` : "");
  if (!confirm(msg)) return;
  await mergeDo(a, b, phB);
}
async function mergeDo(a, b, phB) {
  const { doc, setDoc, updateDoc, deleteDoc, db } = FB.m, me = jrnUid();
  const toast = t => { let el = $("mergeToast"); if (!el) { el = document.createElement("div"); el.id = "mergeToast"; el.className = "mlToast"; el.setAttribute("role", "status"); document.body.appendChild(el); } el.innerHTML = t; if (!t) el.remove(); };
  try {
    toast("<b>Slår sammen …</b><span>Regner ut sporet og toppene</span>");
    if (!BASETOPS.length) await loadBaseTops();
    const rawA = entryRaw(a), rawB = entryRaw(b), st = trackStats([...rawA, ...rawB]), pts = st.thin, t0 = pts[0].t || null;
    // Etapper: hver del beholder sin aktivitet (og sine egne etapper hvis den hadde det)
    // Skjøten: første punkt fra del 2 (etter tid, ellers nærmeste punkt i siste halvdel)
    let cut = rawB[0]?.t ? idxAt(pts, rawB[0].t) : -1;
    if (cut < 0 || !rawB[0]?.t) { let bd = 1e12; for (let i = Math.floor(pts.length * (rawA.length / (rawA.length + rawB.length))) - 2; i < pts.length; i++) { if (i < 1) continue; const dd = C.distM(pts[i], rawB[0]); if (dd < bd) { bd = dd; cut = i; } } }
    const bA = a.legs?.length > 1 ? a.legs.map(l => ({ akt: l.akt, i0: idxAt(pts, rawA[l.i0]?.t ?? 0) })) : [{ akt: aktE(a), i0: 0 }];
    const bB = b.legs?.length > 1 ? b.legs.map(l => ({ akt: l.akt, i0: rawB[l.i0]?.t ? idxAt(pts, rawB[l.i0].t) : cut })) : [{ akt: aktE(b), i0: cut }];
    const legs = makeLegs(pts, [...bA.filter(x => x.i0 < cut), ...bB]);
    const tops = await findTops(pts, a.date);
    const plan = a.plan?.p ? decPoly(a.plan.p) : null;
    const act = { t0, p: encPoly(pts), e: pts.map(p => p.ele != null ? Math.round(p.ele) : -9999), ts: t0 ? pts.map(p => p.t ? Math.round((p.t - t0) / 1000) : -1) : [],
      km: st.km, up: st.up, down: st.down, max: st.max, moving: st.moving, elapsed: st.elapsed };
    // Bildene du har lastet opp på den andre turen flyttes over
    const mine = (phB || []).filter(p => !p.by || p.by === me), moved = [];
    for (const p of mine) { const { id, ...data } = p; await setDoc(doc(db, "journal", a.id, "photos", id), { ...data, by: me }); moved.push(id); }
    const members = [...new Set([...(a.members || []), ...(b.members || [])])], names = { ...(b.names || {}), ...(a.names || {}) };
    const guests = [...(a.guests || [])]; for (const g of b.guests || []) if (!guests.some(x => foldN(x) === foldN(g))) guests.push(g);
    const upd = {
      act, tops, cmp: plan ? compareTracks(pts, plan) : (a.cmp || null), members, names, guests, legs: legs || null, akt: legs ? legMain(legs) : (a.akt || aktE(a)),
      text: [a.text, b.text].filter(t => t && t.trim()).join("\n\n"),
      photos: [...(a.photos || []), ...moved.filter(id => !(a.photos || []).includes(id))],
      cover: a.cover || (moved.includes(b.cover) ? b.cover : moved[0] || null), thumb: a.thumb || (moved.length ? b.thumb : null) || null,
      merged: [...(a.merged || []), { name: b.name, time: b.time || null, src: b.src || null, garmin: b.garmin || null }],
      updatedAt: new Date().toISOString()
    };
    await updateDoc(doc(db, "journal", a.id), upd);
    Object.assign(a, upd);
    for (const p of phB || []) await deleteDoc(doc(db, "journal", b.id, "photos", p.id)).catch(() => {});
    await deleteDoc(doc(db, "journal", b.id));
    JRN.list = JRN.list.filter(x => x.id !== b.id);
    toast(`<b>Slått sammen</b><span>${esc(a.name)}: ${fmtKm(st.km)} km · ↑ ${fmtInt(st.up)} m · ${tops.length} topp${tops.length === 1 ? "" : "er"}</span>`); setTimeout(() => toast(""), 5000);
    if (typeof mileCheck === "function") mileCheck();
    jrnRender();
  } catch (e) { toast(""); alert("Kunne ikke slå sammen: " + e.message); }
}
