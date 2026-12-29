const S = globalThis.__fs || (globalThis.__fs = new Map()); // path -> data
const subs = globalThis.__subs || (globalThis.__subs = []);
let n = 0; const rid = () => "id" + (++n) + Math.random().toString(36).slice(2, 6);
export const initializeApp = c => ({ c });
export const getAuth = () => ({});
export const getFirestore = () => ({});
export const initializeFirestore = () => ({});
export const persistentLocalCache = () => ({});
export const persistentMultipleTabManager = () => ({});
export const persistentSingleTabManager = () => ({});
export class GoogleAuthProvider { setCustomParameters() {} }
export const signInWithPopup = async () => {}; export const signInWithRedirect = async () => {}; export const signOut = async () => {};
export const getRedirectResult = async () => null;
export const onAuthStateChanged = (a, cb) => setTimeout(() => cb(globalThis.__user === undefined ? { uid: "u1", displayName: "Runar Test", email: "r@x" } : globalThis.__user), 10);
export const collection = (db, ...p) => ({ path: p.join("/"), coll: true });
export const doc = (db, ...p) => { if (db && db.coll) { const path = db.path + "/" + rid(); return { path, id: path.split("/").pop() }; } const path = p.join("/"); return { path, id: path.split("/").pop() }; };
export const query = (c, ...w) => ({ ...c, w });
export const where = (f, op, v) => ({ f, op, v });
export const Timestamp = { fromMillis: ms => ({ toMillis: () => ms, toDate: () => new Date(ms), _ts: ms }) };
export const arrayUnion = (...v) => ({ __au: v }); export const arrayRemove = (...v) => ({ __ar: v }); export const deleteField = () => ({ __del: 1 });
const snapD = (path) => ({ id: path.split("/").pop(), exists: () => S.has(path), data: () => clone(S.get(path)) });
function children(c) { const depth = c.path.split("/").length + 1; return [...S.keys()].filter(k => k.startsWith(c.path + "/") && k.split("/").length === depth); }
function match(c, k) { const d = S.get(k); return (c.w || []).every(w => w.op === "array-contains" ? (d[w.f] || []).includes(w.v) : d[w.f] === w.v); }
const qsnap = c => ({ docs: children(c).filter(k => match(c, k)).map(snapD) });
const snapOf = q => q.coll ? qsnap(q) : snapD(q.path);
function notify() { for (const s of subs.slice()) s.cb(snapOf(s.q)); }
const clone = v => { if (v && v.toMillis) return v; return JSON.parse(JSON.stringify(v, (k, x) => x && x.toMillis ? { __ts: x.toMillis() } : x), (k, x) => x && x.__ts ? Timestamp.fromMillis(x.__ts) : x); };
// Som ekte Firestore: lister i lister er ikke lov
const nested = (v, inArr) => Array.isArray(v) ? (inArr || v.some(x => nested(x, true))) : (v && typeof v === "object" && !(v.toMillis) ? Object.values(v).some(x => nested(x, false)) : false);
const noNested = (r, d) => { if (nested(d, false)) throw new Error(`Function setDoc() called with invalid data. Nested arrays are not supported (found in document ${r.path})`); };
export const setDoc = async (r, d, o) => { noNested(r, d); if (globalThis.__deny && globalThis.__deny(r.path)) { const e = new Error("perm"); e.code = "permission-denied"; throw e; } S.set(r.path, o?.merge || o?.mergeFields ? { ...(S.get(r.path) || {}), ...clone(d) } : clone(d)); notify(); };
export const updateDoc = async (r, d) => { const cur = S.get(r.path); if (!cur) throw new Error("no doc " + r.path);
  // Som ekte Firestore: "a.b" i updateDoc er et felt inne i a
  for (const [path, v] of Object.entries(d)) { const ks = path.split("."), k = ks.pop(); let o = cur; for (const p of ks) o = (o[p] && typeof o[p] === "object") ? o[p] : (o[p] = {});
    if (v && v.__au) o[k] = [...new Set([...(o[k] || []), ...v.__au])]; else if (v && v.__ar) o[k] = (o[k] || []).filter(x => !v.__ar.includes(x)); else if (v && v.__del) delete o[k]; else o[k] = clone(v); } notify(); };
export const deleteDoc = async r => { S.delete(r.path); notify(); };
export const getDoc = async r => snapD(r.path);
export const getDocs = async c => qsnap(c);
export const onSnapshot = (q, cb) => { const s = { q, cb }; subs.push(s); setTimeout(() => cb(snapOf(q)), 5); return () => subs.splice(subs.indexOf(s), 1); };
