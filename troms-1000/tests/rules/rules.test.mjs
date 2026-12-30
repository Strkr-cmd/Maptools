// Tester Firestore-reglene (troms-1000/firestore.rules) mot Firebase-emulatoren.
// Kjøres i GitHub Actions. Lokalt: cd troms-1000/tests/rules && npm install && npm test  (krever Java)
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { initializeTestEnvironment, assertSucceeds, assertFails } from "@firebase/rules-unit-testing";
import { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, Timestamp, arrayUnion, arrayRemove, collection, query, where } from "firebase/firestore";

let env;
const H = 36e5;
before(async () => {
  env = await initializeTestEnvironment({ projectId: "demo-troms1000", firestore: { rules: readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8"), host: "127.0.0.1", port: 8080 } });
});
after(async () => env && env.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, "groups/g1"), { name: "Gjengen", owner: "anne", members: ["anne", "bo"], names: { anne: "Anne", bo: "Bo" },
      inv: { code: "KODE123", exp: Timestamp.fromMillis(Date.now() + 7 * 24 * H), by: "anne" } });
    await setDoc(doc(db, "groups/g2"), { name: "Gammel", owner: "anne", members: ["anne"], names: { anne: "Anne" },
      inv: { code: "UTLOPT", exp: Timestamp.fromMillis(Date.now() - H), by: "anne" } });
    await setDoc(doc(db, "groups/g1/routes/r1"), { name: "Tinden" });
    await setDoc(doc(db, "groups/g1/routes/rOld"), { name: "Gammel", createdBy: "anne" });
    await setDoc(doc(db, "routes/ra"), { owner: "anne", name: "Annes", groups: ["g1"] });
    await setDoc(doc(db, "routes/rp"), { owner: "anne", name: "Privat", groups: [] });
    await setDoc(doc(db, "goals/gp"), { owner: "anne", name: "Offentlig", tops: [{ n: "A" }], groups: [], pub: true, members: ["anne"], names: { anne: "Anne" }, prog: {} });
    await setDoc(doc(db, "goals/gg"), { owner: "anne", name: "Gruppe", tops: [{ n: "A" }], groups: ["g1"], pub: false, members: ["anne"], names: { anne: "Anne" }, prog: {} });
    await setDoc(doc(db, "goals/gx"), { owner: "anne", name: "Privat", tops: [{ n: "A" }], groups: [], pub: false, members: ["anne"], names: { anne: "Anne" }, prog: {} });
    await setDoc(doc(db, "journal/j1"), { owner: "anne", members: ["anne", "bo"], names: { anne: "Anne", bo: "Bo" }, name: "Tur", text: "", tops: [], photos: [] });
    await setDoc(doc(db, "journal/j1/photos/p1"), { by: "bo", cap: "" });
    await setDoc(doc(db, "journal/j4"), { owner: "anne", members: ["anne"], names: { anne: "Anne" }, name: "Med lenke", guests: ["Kari", "Ola"], inv: { code: "TURKODE1", exp: Timestamp.fromMillis(Date.now() + 7 * 24 * H) } });
    await setDoc(doc(db, "journal/j5"), { owner: "anne", members: ["anne"], names: { anne: "Anne" }, name: "Utløpt lenke", inv: { code: "GAMMEL1", exp: Timestamp.fromMillis(Date.now() - H) } });
    await setDoc(doc(db, "jinv/TURKODE1"), { owner: "anne", trips: [{ id: "j4" }], exp: Timestamp.fromMillis(Date.now() + 7 * 24 * H) });
    await setDoc(doc(db, "shares/s1"), { owner: "anne", exp: Timestamp.fromMillis(Date.now() + H), entries: [] });
    await setDoc(doc(db, "shares/s2"), { owner: "anne", exp: Timestamp.fromMillis(Date.now() - H), entries: [] });
    await setDoc(doc(db, "shares/st"), { owner: "anne", kind: "trip", exp: Timestamp.fromMillis(Date.now() + 48 * H), trip: { name: "Tinden" }, rsvp: {} });
    await setDoc(doc(db, "journal/jg"), { owner: "anne", members: ["anne"], names: { anne: "Anne" }, name: "Delt med gruppa", groups: ["g1"], photos: [] });
    await setDoc(doc(db, "journal/jg/photos/p1"), { by: "anne", cap: "" });
  });
});
const as = uid => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

test("turgrupper: bare medlemmer kan lese", async () => {
  await assertSucceeds(getDoc(doc(as("bo"), "groups/g1")));
  await assertFails(getDoc(doc(as("eve"), "groups/g1")));
  await assertFails(getDoc(doc(as(null), "groups/g1")));
  await assertSucceeds(getDoc(doc(as("bo"), "groups/g1/routes/r1")));
  await assertFails(getDoc(doc(as("eve"), "groups/g1/routes/r1")));
});
test("turgrupper: medlem kan ikke endre navn eller medlemmer, eier kan", async () => {
  await assertFails(updateDoc(doc(as("bo"), "groups/g1"), { name: "Kapret" }));
  await assertFails(updateDoc(doc(as("bo"), "groups/g1"), { members: ["anne", "bo", "eve"] }));
  await assertSucceeds(updateDoc(doc(as("bo"), "groups/g1"), { "names.bo": "Bo B." }));
  await assertFails(updateDoc(doc(as("bo"), "groups/g1"), { "names.anne": "Tull" }));
  await assertSucceeds(updateDoc(doc(as("anne"), "groups/g1"), { name: "Nytt navn" }));
});
test("turgrupper: bli med via gyldig kode, ikke via utløpt eller feil kode", async () => {
  await assertSucceeds(updateDoc(doc(as("eve"), "groups/g1"), { members: ["anne", "bo", "eve"], "names.eve": "Eve", joinCode: "KODE123" }));
  await assertFails(updateDoc(doc(as("eve"), "groups/g2"), { members: ["anne", "eve"], "names.eve": "Eve", joinCode: "UTLOPT" }));
  await assertFails(updateDoc(doc(as("mal"), "groups/g1"), { members: ["anne", "bo", "mal"], "names.mal": "M", joinCode: "FEIL" }));
});
test("turgrupper: medlem kan forlate, eieren kan ikke kastes ut av andre", async () => {
  await assertSucceeds(updateDoc(doc(as("bo"), "groups/g1"), { members: ["anne"], names: { anne: "Anne" } }));
  await assertFails(updateDoc(doc(as("bo"), "groups/g1"), { members: ["bo"], names: { bo: "Bo" } }));
});
test("dagbok: bare de som var med ser turen", async () => {
  await assertSucceeds(getDoc(doc(as("bo"), "journal/j1")));
  await assertFails(getDoc(doc(as("eve"), "journal/j1")));
});
test("dagbok: opprette bare som eier, også med Garmin-id", async () => {
  await assertSucceeds(setDoc(doc(as("bo"), "journal/j2"), { owner: "bo", members: ["bo"], name: "Fra Garmin", garmin: "123" }));
  await assertFails(setDoc(doc(as("bo"), "journal/j3"), { owner: "anne", members: ["bo"], name: "Falsk" }));
});
test("dagbok: med-turgåer kan skrive tekst, ikke endre hvem som var med", async () => {
  await assertSucceeds(updateDoc(doc(as("bo"), "journal/j1"), { text: "Fin tur" }));
  await assertFails(updateDoc(doc(as("bo"), "journal/j1"), { members: ["anne", "bo", "eve"] }));
  await assertFails(updateDoc(doc(as("bo"), "journal/j1"), { name: "Annet navn" }));
  await assertFails(deleteDoc(doc(as("bo"), "journal/j1")));
  await assertSucceeds(deleteDoc(doc(as("anne"), "journal/j1")));
});
test("dagbok: bilder – bildetekst kan endres, bare eget bilde eller eier kan slette", async () => {
  await assertSucceeds(updateDoc(doc(as("anne"), "journal/j1/photos/p1"), { cap: "Utsikt" }));
  await assertFails(updateDoc(doc(as("anne"), "journal/j1/photos/p1"), { by: "anne" }));
  await assertFails(setDoc(doc(as("bo"), "journal/j1/photos/p2"), { by: "anne" }));
  await assertFails(getDoc(doc(as("eve"), "journal/j1/photos/p1")));
  await assertSucceeds(deleteDoc(doc(as("anne"), "journal/j1/photos/p1")));
});
test("delte lenker: virker til de utløper, maks 30 dager", async () => {
  await assertSucceeds(getDoc(doc(as(null), "shares/s1")));
  await assertFails(getDoc(doc(as(null), "shares/s2")));
  await assertSucceeds(setDoc(doc(as("bo"), "shares/s3"), { owner: "bo", exp: Timestamp.fromMillis(Date.now() + 24 * H) }));
  await assertSucceeds(setDoc(doc(as("bo"), "shares/s4"), { owner: "bo", exp: Timestamp.fromMillis(Date.now() + 29 * 24 * H) }));
  await assertFails(setDoc(doc(as("bo"), "shares/s6"), { owner: "bo", exp: Timestamp.fromMillis(Date.now() + 40 * 24 * H) }));
  await assertFails(setDoc(doc(as("bo"), "shares/s5"), { owner: "anne", exp: Timestamp.fromMillis(Date.now() + H) }));
  await assertFails(deleteDoc(doc(as("bo"), "shares/s1")));
});

test("turlenke: legge til seg selv med gyldig kode, og ingenting annet", async () => {
  const join = (uid, code, extra = {}) => updateDoc(doc(as(uid), "journal/j4"), { members: arrayUnion(uid), [`names.${uid}`]: "Kari", guests: arrayRemove("Kari"), joinCode: code, ...extra });
  await assertFails(join("kari", "FEIL"));
  await assertFails(updateDoc(doc(as("kari"), "journal/j4"), { members: arrayUnion("kari", "eve"), "names.kari": "Kari", joinCode: "TURKODE1" }));
  await assertFails(join("kari", "TURKODE1", { name: "Kapret" }));
  await assertFails(updateDoc(doc(as("kari"), "journal/j4"), { members: arrayUnion("kari"), "names.anne": "Tull", joinCode: "TURKODE1" }));
  await assertSucceeds(join("kari", "TURKODE1"));
  await assertSucceeds(getDoc(doc(as("kari"), "journal/j4")));
  await assertFails(updateDoc(doc(as("eve"), "journal/j5"), { members: arrayUnion("eve"), "names.eve": "Eve", joinCode: "GAMMEL1" }));
});
test("turlenke: kode kan hentes av innlogget, ikke listes eller lages for andre", async () => {
  await assertSucceeds(getDoc(doc(as("kari"), "jinv/TURKODE1")));
  await assertFails(getDoc(doc(as(null), "jinv/TURKODE1")));
  await assertSucceeds(setDoc(doc(as("anne"), "jinv/NY1"), { owner: "anne", trips: [], exp: Timestamp.fromMillis(Date.now() + 7 * 24 * H) }));
  await assertFails(setDoc(doc(as("bo"), "jinv/NY2"), { owner: "anne", trips: [], exp: Timestamp.fromMillis(Date.now() + H) }));
  await assertFails(setDoc(doc(as("anne"), "jinv/NY3"), { owner: "anne", trips: [], exp: Timestamp.fromMillis(Date.now() + 30 * 24 * H) }));
});

test("planlagte turer: bare eieren kan lese og skrive", async () => {
  await assertSucceeds(setDoc(doc(as("bo"), "ptrips/bo/trips/t1"), { date: "2027-01-02", name: "Tinden" }));
  await assertSucceeds(getDoc(doc(as("bo"), "ptrips/bo/trips/t1")));
  await assertFails(getDoc(doc(as("anne"), "ptrips/bo/trips/t1")));
  await assertFails(setDoc(doc(as("anne"), "ptrips/bo/trips/t2"), { date: "2027-01-02" }));
  await assertFails(setDoc(doc(as("bo"), "ptrips/bo/trips/t3"), { name: "uten dato" }));
  await assertFails(deleteDoc(doc(as("anne"), "ptrips/bo/trips/t1")));
  await assertSucceeds(deleteDoc(doc(as("bo"), "ptrips/bo/trips/t1")));
});

test("ruter: eieren styrer delingen, gruppa kan se og endre innholdet", async () => {
  await assertSucceeds(setDoc(doc(as("anne"), "routes/n1"), { owner: "anne", name: "Ny", groups: [] }));
  await assertSucceeds(setDoc(doc(as("anne"), "routes/n2"), { owner: "anne", name: "Ny", groups: ["g1", "g2"] }));
  await assertFails(setDoc(doc(as("bo"), "routes/n3"), { owner: "bo", name: "Ny", groups: ["g2"] }));
  await assertFails(setDoc(doc(as("bo"), "routes/n4"), { owner: "anne", name: "Ny", groups: [] }));
  await assertSucceeds(getDoc(doc(as("bo"), "routes/ra")));
  await assertFails(getDoc(doc(as("bo"), "routes/rp")));
  await assertFails(getDoc(doc(as("eve"), "routes/ra")));
  await assertSucceeds(getDocs(query(collection(as("anne"), "routes"), where("owner", "==", "anne"))));
  await assertSucceeds(updateDoc(doc(as("bo"), "routes/ra"), { name: "Endret av Bo", "trips.t1": { date: "2027-01-01" } }));
  await assertFails(updateDoc(doc(as("bo"), "routes/ra"), { groups: [] }));
  await assertFails(updateDoc(doc(as("bo"), "routes/ra"), { owner: "bo" }));
  await assertFails(deleteDoc(doc(as("bo"), "routes/ra")));
  await assertSucceeds(updateDoc(doc(as("anne"), "routes/ra"), { groups: [] }));
  await assertSucceeds(deleteDoc(doc(as("anne"), "routes/rp")));
});
test("ruter: gamle grupperuter flyttes med den som laget dem som eier", async () => {
  await assertFails(setDoc(doc(as("bo"), "routes/rOld"), { owner: "eve", name: "Gammel", groups: ["g1"] }));
  await assertSucceeds(setDoc(doc(as("bo"), "routes/rOld"), { owner: "anne", name: "Gammel", groups: ["g1"] }));
  await assertSucceeds(getDoc(doc(as("bo"), "routes/rOld")));
  await assertSucceeds(setDoc(doc(as("bo"), "groups/g1/shared/route_rOld"), { kind: "route", id: "rOld" }));
  await assertFails(getDoc(doc(as("eve"), "groups/g1/shared/route_rOld")));
});

test("mål: offentlige kan ses av alle, deltakere skriver bare sin egen fremdrift", async () => {
  await assertSucceeds(getDoc(doc(as(null), "goals/gp")));
  await assertFails(getDoc(doc(as("eve"), "goals/gx")));
  await assertSucceeds(getDoc(doc(as("bo"), "goals/gg")));
  await assertFails(getDoc(doc(as("eve"), "goals/gg")));
  await assertSucceeds(updateDoc(doc(as("eve"), "goals/gp"), { members: arrayUnion("eve"), "names.eve": "Eve", "prog.eve": { n: 1, done: [0] } }));
  await assertFails(updateDoc(doc(as("eve"), "goals/gp"), { "prog.anne": { n: 99 } }));
  await assertFails(updateDoc(doc(as("eve"), "goals/gp"), { name: "Kapret" }));
  await assertFails(updateDoc(doc(as("bo"), "goals/gg"), { members: arrayUnion("bo", "eve") }));
  await assertSucceeds(updateDoc(doc(as("bo"), "goals/gg"), { members: arrayUnion("bo"), "names.bo": "Bo", "prog.bo": { n: 0, done: [] } }));
  await assertFails(updateDoc(doc(as("eve"), "goals/gx"), { members: arrayUnion("eve") }));
  await assertSucceeds(setDoc(doc(as("bo"), "goals/ny"), { owner: "bo", name: "Mitt", tops: [], groups: ["g1"], pub: false, members: ["bo"], names: {}, prog: {} }));
  await assertFails(setDoc(doc(as("bo"), "goals/ny2"), { owner: "bo", name: "Mitt", tops: [], groups: ["g2"], pub: false, members: ["bo"], names: {}, prog: {} }));
  await assertFails(deleteDoc(doc(as("bo"), "goals/gg")));
  await assertSucceeds(deleteDoc(doc(as("anne"), "goals/gx")));
});

test("turinvitasjon: alle med lenken kan melde seg på, ikke endre noe annet", async () => {
  await assertSucceeds(updateDoc(doc(as(null), "shares/st"), { "rsvp.r1": { n: "Kari" } }));
  await assertFails(updateDoc(doc(as(null), "shares/st"), { "rsvp.r1": { n: "Endret" } }));
  await assertFails(updateDoc(doc(as(null), "shares/st"), { "rsvp.r2": { n: "A" }, "rsvp.r3": { n: "B" } }));
  await assertFails(updateDoc(doc(as(null), "shares/st"), { title: "Kapret" }));
  await assertFails(updateDoc(doc(as(null), "shares/s1"), { "rsvp.r1": { n: "Kari" } }));
  await assertSucceeds(updateDoc(doc(as("anne"), "shares/st"), { title: "Nytt navn" }));
  await assertFails(updateDoc(doc(as("bo"), "shares/st"), { title: "Bo" }));
});
test("dagbok delt med gruppe: medlemmene kan se turen og bildene, ikke endre", async () => {
  await assertSucceeds(getDoc(doc(as("bo"), "journal/jg")));
  await assertSucceeds(getDoc(doc(as("bo"), "journal/jg/photos/p1")));
  await assertFails(getDoc(doc(as("eve"), "journal/jg")));
  await assertFails(updateDoc(doc(as("bo"), "journal/jg"), { text: "Bo skriver" }));
  await assertFails(updateDoc(doc(as("anne"), "journal/jg"), { groups: ["g1", "gFinnesIkke"] }));
  await assertSucceeds(updateDoc(doc(as("anne"), "journal/jg"), { groups: [] }));
  await assertFails(getDoc(doc(as("bo"), "journal/jg")));
});

// Alle spørringene appen lytter på må være lov – en avvist lytter kan stoppe Firestore-klienten
test("spørringer appen bruker er lov", async () => {
  const q = (uid, path, ...w) => getDocs(query(collection(as(uid), path), ...w));
  await assertSucceeds(q("bo", "journal", where("members", "array-contains", "bo")));
  await assertSucceeds(q("anne", "journal", where("members", "array-contains", "anne")));
  await assertSucceeds(q("anne", "groups", where("members", "array-contains", "anne")));
  await assertSucceeds(q("anne", "routes", where("owner", "==", "anne")));
  await assertSucceeds(q("bo", "routes", where("owner", "==", "bo")));
  await assertSucceeds(q("anne", "goals", where("owner", "==", "anne")));
  await assertSucceeds(q("bo", "goals", where("members", "array-contains", "bo")));
  await assertSucceeds(q("anne", "goals", where("members", "array-contains", "anne")));
  await assertSucceeds(q("bo", "groups/g1/shared"));
  await assertSucceeds(q("bo", "groups/g1/routes"));
  await assertSucceeds(q("anne", "ptrips/anne/trips"));
  await assertSucceeds(q("anne", "shares", where("owner", "==", "anne")));
  await assertSucceeds(q("bo", "journal/j1/photos"));
});

test("innstillinger: bare eieren", async () => {
  await assertSucceeds(setDoc(doc(as("bo"), "prefs/bo"), { rv: { off: true } }));
  await assertSucceeds(getDoc(doc(as("bo"), "prefs/bo")));
  await assertFails(getDoc(doc(as("anne"), "prefs/bo")));
  await assertFails(setDoc(doc(as("anne"), "prefs/bo"), { rv: {} }));
});

test("datoavstemning: alle med lenken kan svare, bare innloggede kan velge dato", async () => {
  await assertSucceeds(updateDoc(doc(as(null), "shares/st"), { "poll.dates": ["2027-01-09", "2027-01-10"], "poll.votes.r1": { n: "Kari", d: { "2027-01-10": "y" } } }));
  await assertFails(updateDoc(doc(as(null), "shares/st"), { "poll.chosen": "2027-01-10" }));
  await assertSucceeds(updateDoc(doc(as("bo"), "shares/st"), { "poll.chosen": "2027-01-10" }));
  await assertFails(updateDoc(doc(as(null), "shares/st"), { "poll.dates": ["a","b","c","d","e","f","g","h","i","j","k"] }));
  await assertFails(updateDoc(doc(as(null), "shares/st"), { "poll.votes.r2": { n: "X" }, title: "Kapret" }));
});
