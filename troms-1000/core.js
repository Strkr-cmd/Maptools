/* Troms 1000+ – felles logikk for nettsiden (index.html) og GitHub Action (scripts/update.cjs). */
(function (root) {
"use strict";

const cfg = {
  snBase: "https://api.kartverket.no/stedsnavn/v1",
  hdBase: "https://ws.geonorge.no/hoydedata/v1",
  kiBase: "https://ws.geonorge.no/kommuneinfo/v1",
  fnr: "55",
  types: ["Fjell", "Topp", "Egg"],
  limit: 1000, margin: 250, radius: 150, tol: 5, conc: 4, minProm: 30,
  log: () => {}, progress: () => {},
  cache: null,
  osm: null,             // OSM-topper (fra data/osm-topper.json), valgfritt           // { get(key), set(key, value) } – brukes for å kunne fortsette avbrutte kjøringer
};
const state = { abort: false, hdBatch: true };

/* ---------- hjelpere ---------- */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const norm = s => String(s || "").toLowerCase().normalize("NFC").replace(/ /g, " ")
  .replace(/[‐-―]/g, "-").replace(/[.,'’´"()]/g, "").replace(/\s+/g, " ").trim();
// For navnesammenligning: samiske tegn og aksenter → grunnbokstav (æ, ø, å beholdes)
const FOLD = { "á":"a","à":"a","č":"c","đ":"d","ŋ":"n","š":"s","ŧ":"t","ž":"z","é":"e","è":"e","ï":"i","ä":"æ","ö":"ø","ü":"u" };
const fold = s => norm(s).replace(/[áàčđŋšŧžéèïäöü]/g, c => FOLD[c]).replace(/[´`'’]/g, "").replace(/-/g, " ");
const DEG = Math.PI / 180;
function distM(a, b) {
  const R = 6371008, dLat = (b.lat - a.lat) * DEG, dLon = (b.lon - a.lon) * DEG;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * DEG) * Math.cos(b.lat * DEG) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
const r5 = x => x == null ? null : Math.round(x * 1e5) / 1e5;
const r1 = x => x == null ? null : Math.round(x * 10) / 10;

/* UTM sone 33 <-> lat/lon (EUREF89) */
const UTM = (() => {
  const a = 6378137, f = 1 / 298.257222101, k0 = 0.9996, lon0 = 15 * DEG;
  const e2 = f * (2 - f), ep2 = e2 / (1 - e2), e4 = e2 * e2, e6 = e4 * e2;
  function fwd(lat, lon) {
    const p = lat * DEG, l = lon * DEG, sp = Math.sin(p), cp = Math.cos(p), tp = Math.tan(p);
    const N = a / Math.sqrt(1 - e2 * sp * sp), T = tp * tp, C = ep2 * cp * cp, A = cp * (l - lon0);
    const M = a * ((1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256) * p - (3 * e2 / 8 + 3 * e4 / 32 + 45 * e6 / 1024) * Math.sin(2 * p)
      + (15 * e4 / 256 + 45 * e6 / 1024) * Math.sin(4 * p) - (35 * e6 / 3072) * Math.sin(6 * p));
    const E = k0 * N * (A + (1 - T + C) * A ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5 / 120) + 500000;
    const No = k0 * (M + N * tp * (A * A / 2 + (5 - T + 9 * C + 4 * C * C) * A ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6 / 720));
    return { e: E, n: No };
  }
  function inv(E, No) {
    const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
    const mu = (No / k0) / (a * (1 - e2 / 4 - 3 * e4 / 64 - 5 * e6 / 256));
    const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 * e1 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
      + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
    const s = Math.sin(p1), c = Math.cos(p1), t = Math.tan(p1);
    const C1 = ep2 * c * c, T1 = t * t, N1 = a / Math.sqrt(1 - e2 * s * s), R1 = a * (1 - e2) / (1 - e2 * s * s) ** 1.5, D = (E - 500000) / (N1 * k0);
    const lat = p1 - (N1 * t / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * D ** 4 / 24 + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * ep2 - 3 * C1 * C1) * D ** 6 / 720);
    const lon = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * ep2 + 24 * T1 * T1) * D ** 5 / 120) / c;
    return { lat: lat / DEG, lon: lon / DEG };
  }
  return { fwd, inv };
})();

/* ---------- liste-parsing ---------- */
// Leser koordinater i «hva som helst»-format fra en tekstlinje:
// 69.6512 18.4567 · 69,6512 18,4567 · N69.65 E18.45 · 69.65°N 18.45°Ø · 69°39'4"N 18°27'24"Ø · 7737000 N 640000 Ø (UTM33) · 640000 7737000
function looseCoords(text) {
  let t = String(text).replace(/(\d),(\d)/g, "$1.$2");
  // Grader/minutter/sekunder
  const dms = [...t.matchAll(/(\d{1,3})\s*[°º]\s*(\d{1,2}(?:\.\d+)?)\s*['′’]?\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')?)?\s*([NSØOEV])?/gi)]
    .map(m => ({ v: +m[1] + (+m[2] || 0) / 60 + (+m[3] || 0) / 3600, h: (m[4] || "").toUpperCase(), raw: m[0] }))
    .filter(x => /['′’"″”]/.test(x.raw) || x.raw.match(/°\s*\d/));
  if (dms.length >= 2) {
    const la = dms.find(x => x.h === "N") || dms[0], lo = dms.find(x => /[ØOE]/.test(x.h)) || dms[1];
    if (la !== lo && la.v > 55 && la.v < 72 && lo.v > 3 && lo.v < 33) return { lat: la.v, lon: lo.v };
  }
  const nums = [...t.matchAll(/-?\d+(?:\.\d+)?/g)].map(m => +m[0]);
  const nord = nums.find(v => v > 6.4e6 && v < 8.0e6), ost = nums.find(v => v > -1.2e5 && v < 1.2e6 && v >= 1e5 && v !== nord);
  if (nord && ost) return UTM.inv(ost, nord);
  const dec = nums.filter(v => !Number.isInteger(v) || (v > 3 && v < 72 && String(v).length <= 2));
  const lat = dec.find(v => v > 55 && v < 72), lon = dec.find(v => v > 3 && v < 33 && v !== lat);
  if (lat != null && lon != null && dec.filter(v => !Number.isInteger(v)).length >= 1) return { lat, lon };
  return null;
}
// Navn og høyde fra en fri tekstlinje: navnet er teksten før første tall, høyden første tall 100–2700
function looseRow(line) {
  const m = line.match(/^\s*([^\d;\t]*[^\d\s;\t,:-])[\s;\t,:-]+(\d.*)$/);
  if (!m) return null;
  const rest = m[2].replace(/(\d),(\d)/g, "$1.$2");
  const h = rest.match(/(?:^|[\s;\t,])[<>]?(\d{3,4})(?:[.,]\d+)?\s*(?:moh|m\b)?/i);
  return { navn: m[1].trim(), hoyde: h && +h[1] >= 100 && +h[1] <= 2700 ? +h[1] : NaN, pos: looseCoords(h ? rest.replace(h[0], " ") : rest) };
}
function parseNum(s) { if (s == null) return NaN; const t = String(s).replace(/\s|moh|m\.o\.h\.?|m$|^[<>]/gi, "").replace(",", "."); return t === "" ? NaN : Number(t); }
function parseList(text) {
  const lines = text.split(/\r?\n/).map(l => l.replace(/^﻿/, "").trim()).filter(Boolean);
  if (!lines.length) return [];
  // «Navn 1234 69.123 19.456» (mellomrom mellom feltene, komma eller punktum som desimaltegn)
  const FREE = /^(.*?\S)\s+[<>]?(\d{3,4}(?:[.,]\d+)?)\s*(?:moh|m)?[\s;,]+(-?\d{1,7}(?:[.,]\d+)?)[\s;,]+(-?\d{1,7}(?:[.,]\d+)?)\s*$/i;
  const body = lines.filter(l => !/^(navn|name)\b/i.test(l));
  if (!/[\t;]/.test(lines.slice(0, 5).join("")) && body.length && body.filter(l => FREE.test(l) || looseRow(l)?.pos).length >= body.length * 0.6) {
    return body.map((l, id) => {
      const m = l.match(FREE); if (!m) { const L = looseRow(l); return { id, navn: L ? L.navn : l, hoyde: L ? L.hoyde : NaN, kommune: "", pos: L ? L.pos : null, stedsnummer: NaN, raw: l }; }
      const a = parseNum(m[3]), b = parseNum(m[4]);
      // UTM33 (nord/øst i valgfri rekkefølge) eller lat/lon i valgfri rekkefølge
      const pos = a > 1000 || b > 1000 ? (a > b ? UTM.inv(b, a) : UTM.inv(a, b)) : (a < 40 && b > 40 ? { lat: b, lon: a } : { lat: a, lon: b });
      return { id, navn: m[1].trim().replace(/[,;:]+$/, ""), hoyde: parseNum(m[2]), kommune: "", pos, stedsnummer: NaN, raw: l };
    });
  }
  const sample = lines.slice(0, 5).join("\n");
  const delim = sample.includes("\t") ? "\t" : sample.includes(";") ? ";" : sample.includes(",") ? "," : null;
  const NUM_END = /^(.*?\S)\s+>?\s*(\d{3,4}(?:[.,]\d+)?)\s*(?:moh|m)?$/i;
  const rows = lines.map(l => {
    if (!delim) { const m = l.match(NUM_END); return m ? [m[1].trim(), m[2]] : [l]; }
    const r = l.split(delim).map(c => c.trim().replace(/^"|"$/g, ""));
    if (r.length === 1) { const m = r[0].match(NUM_END); if (m) return [m[1].trim(), m[2]]; }
    return r;
  });
  const head = rows[0].map(norm);
  const find = re => head.findIndex(h => re.test(h));
  let col = { navn: find(/^(navn|name|topp|fjell|stedsnavn)/), hoyde: find(/(høyde|hoyde|moh|height|^h$)/),
    kommune: find(/^kommune/), lat: find(/^(lat|bredde)/), lon: find(/^(lon|lng|lengde)/),
    nord: find(/^(nord|north|n|y)$/), ost: find(/^(øst|ost|east|e|x)$/), snr: find(/stedsnummer/) };
  let start = 1;
  if (col.navn < 0 || col.hoyde < 0) {
    start = 0;
    const r = rows[0];
    const nums = r.map((c, i) => isNaN(parseNum(c)) ? -1 : i).filter(i => i >= 0);
    const txt = r.map((c, i) => isNaN(parseNum(c)) ? i : -1).filter(i => i >= 0);
    col = { navn: txt[0] ?? 0, hoyde: nums[0] ?? 1, kommune: txt[1] ?? -1, lat: -1, lon: -1, nord: -1, ost: -1, snr: -1 };
    if (nums.length >= 3) { const a = parseNum(r[nums[1]]);
      if (a > 1000) { col.nord = nums[1]; col.ost = nums[2]; } else { col.lat = nums[1]; col.lon = nums[2]; } }
  }
  const out = [];
  for (const [ri, r] of rows.slice(start).entries()) {
    const raw = lines[ri + start];
    let navn = r[col.navn]; let h = parseNum(r[col.hoyde]);
    if (!navn) continue;
    const e = { id: out.length, navn, hoyde: h, kommune: col.kommune >= 0 ? (r[col.kommune] || "") : "", pos: null,
      stedsnummer: col.snr >= 0 ? parseInt(r[col.snr]) : NaN };
    if (col.lat >= 0 && col.lon >= 0) { const la = parseNum(r[col.lat]), lo = parseNum(r[col.lon]); if (!isNaN(la) && !isNaN(lo)) e.pos = { lat: la, lon: lo }; }
    else if (col.nord >= 0 && col.ost >= 0) { const n = parseNum(r[col.nord]), o = parseNum(r[col.ost]); if (!isNaN(n) && !isNaN(o)) e.pos = UTM.inv(o, n); }
    // Reserve: les koordinater fra hele linja (Norgeskart-format, grader/minutter, N/Ø-merking …)
    if (!e.pos) {
      const L = looseRow(raw);
      if (L && L.pos) { e.pos = L.pos; if (r.length <= 2 || /\d/.test(e.navn)) e.navn = L.navn; if (isNaN(e.hoyde)) e.hoyde = L.hoyde; }
    }
    e.raw = raw;
    out.push(e);
  }
  return out;
}

/* ---------- API ---------- */
async function getJSON(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    if (state.abort) throw new Error("Avbrutt");
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
      if (r.status >= 400 && r.status < 500 && r.status !== 429) { const e = new Error("HTTP " + r.status + " " + url); e.status = r.status; throw e; }
    } catch (e) { if (e.status) throw e; if (i === tries - 1) throw e; }
    await sleep(600 * (i + 1) ** 2);
  }
}
async function pool(items, n, fn, onDone) {
  let i = 0, done = 0;
  const worker = async () => { while (i < items.length && !state.abort) { const k = i++; await fn(items[k], k); onDone && onDone(++done, items.length); } };
  await Promise.all(Array.from({ length: Math.max(1, n) }, worker));
}
const sn = () => cfg.snBase.replace(/\/$/, "");
const hd = () => cfg.hdBase.replace(/\/$/, "");

function toSted(s) {
  const rp = s.representasjonspunkt || {};
  const names = (s.stedsnavn || []).map(x => x["skrivemåte"] ?? x.skrivemaate).filter(Boolean);
  return { snr: s.stedsnummer, type: s.navneobjekttype, names, kommune: (s.kommuner || []).map(k => k.kommunenavn).join("/"), oppd: String(s.oppdateringsdato || "").slice(0, 10),
    pos: { lat: rp.nord, lon: rp["øst"] ?? rp.ost }, pre: null, top: null, matchedBy: [] };
}

const LETTERS = "abcdefghijklmnopqrstuvwxyzæøåäöáčđŋšŧž0123456789".split("");
async function fetchType(type) {
  const t = type.toLowerCase(), all = new Map();
  await pool(LETTERS, cfg.conc, async L => {
    let side = 1, tot = Infinity;
    while ((side - 1) * 500 < Math.min(tot, 5000)) {
      const d = await getJSON(`${sn()}/sted?sok=${encodeURIComponent(L + "*")}&fnr=${cfg.fnr}&navneobjekttype=${encodeURIComponent(t)}&utkoordsys=4258&treffPerSide=500&side=${side}`);
      tot = d.metadata?.totaltAntallTreff ?? 0;
      const arr = d.navn || d.items || [];
      for (const s of arr) all.set(s.stedsnummer, s);
      if (!arr.length) break;
      side++;
    }
    if (tot > 5000) cfg.log(`  OBS: ${type} ${L}*: ${tot} treff, bare 5000 hentet`);
  });
  return [...all.values()];
}
// Navneobjekttyper som aldri er en fjelltopp
const NOT_TERRAIN = /sjø|vann|tjern|elv|bekk|^dal|dal$|søkk|adresse|kirke|kommune|bruk|gård|hytte|holme|skjær|^nes|vik|bygd|grend|bydel|veg|vei|bru|kai|havn|fyr|myr|skole|stasjon|bebyggelse|ur$|li$|skar|isbre|fonn/i;
async function searchName(name) {
  for (const fz of [false, true]) {
    try {
      const d = await getJSON(`${sn()}/sted?sok=${encodeURIComponent(name)}&fnr=${cfg.fnr}&fuzzy=${fz}&utkoordsys=4258&treffPerSide=50`);
      const arr = d.navn || d.items || [];
      if (arr.length) return arr.map(toSted);
    } catch (e) {}
  }
  return [];
}
async function heights(pts) {
  const out = [];
  for (let i = 0; i < pts.length; i += 50) {
    const chunk = pts.slice(i, i + 50);
    let res = null;
    if (state.hdBatch) {
      const arr = "[" + chunk.map(p => `[${p.lon.toFixed(7)},${p.lat.toFixed(7)}]`).join(",") + "]";
      try { const d = await getJSON(`${hd()}/punkt?koordsys=4258&geojson=false&punkter=${encodeURIComponent(arr)}`);
        res = d.punkter; if (!res || res.length !== chunk.length) res = null; }
      catch (e) { if (e.status) state.hdBatch = false; else throw e; }
    }
    if (!res) {
      res = [];
      for (const p of chunk) {
        const d = await getJSON(`${hd()}/punkt?koordsys=4258&geojson=false&nord=${p.lat}&ost=${p.lon}`);
        res.push((d.punkter || [])[0] || {});
      }
    }
    chunk.forEach((p, k) => out.push({ lat: p.lat, lon: p.lon, z: res[k]?.z ?? null, src: res[k]?.datakilde || "", ter: res[k]?.terreng || "" }));
  }
  return out;
}
async function findSummit(start, R, maxMoves = 3) {
  const key = `top|${start.lat.toFixed(6)}|${start.lon.toFixed(6)}|${R}|${maxMoves}`;
  const hit = cfg.cache && cfg.cache.get(key);
  if (hit) return hit;
  let c = { ...start }, r = R, moves = 0, best = null;
  const N = 7;
  while (r >= 2 && !state.abort) {
    const mLat = 1 / 111320, mLon = 1 / (111320 * Math.cos(c.lat * DEG));
    const grid = [];
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++)
      grid.push({ lat: c.lat + (-r + 2 * r * i / (N - 1)) * mLat, lon: c.lon + (-r + 2 * r * j / (N - 1)) * mLon, i, j });
    const hs = await heights(grid);
    let m = null, mk = -1;
    hs.forEach((h, k) => { if (h.z != null && (!m || h.z > m.z)) { m = h; mk = k; } });
    if (!m) break;
    if (!best || m.z > best.z) best = { ...m };
    const gi = grid[mk].i, gj = grid[mk].j, edge = gi === 0 || gj === 0 || gi === N - 1 || gj === N - 1;
    c = { lat: m.lat, lon: m.lon };
    if (edge && moves < maxMoves) { moves++; continue; }
    r = r / 3;
  }
  if (best) { best.dist = distM(start, best); if (!state.abort && cfg.cache) cfg.cache.set(key, best); }
  return best;
}

/* ---------- Steg A: bygg datasett over topper i fylket ---------- */
// Returnerer alle navngitte steder (valgte typer) med høyde på navnepunktet, og toppunkt for de over grense - margin.
async function buildDataset() {
  const steder = new Map();
  for (const t of cfg.types) {
    const arr = await fetchType(t);
    arr.forEach(s => steder.set(s.stedsnummer, toSted(s)));
    cfg.log(`  ${t}: ${arr.length}`);
  }
  const cand = [...steder.values()].filter(s => s.pos.lat && s.pos.lon);
  cfg.log(`Totalt ${cand.length} navngitte steder. Henter høyde på navnepunktene …`);
  const batches = []; for (let i = 0; i < cand.length; i += 50) batches.push(cand.slice(i, i + 50));
  await pool(batches, cfg.conc, async b => { const hs = await heights(b.map(s => s.pos)); b.forEach((s, k) => s.pre = hs[k]); }, cfg.progress);
  const ref = cand.filter(s => (s.pre?.z ?? -1) >= cfg.limit - cfg.margin);
  cfg.log(`Leter etter toppunkt rundt ${ref.length} navnepunkter …`);
  await pool(ref, cfg.conc, async s => { s.top = await findSummit(s.pos, cfg.radius); }, cfg.progress);
  const summits = ref.filter(s => s.top).map(s => ({ lat: s.top.lat, lon: s.top.lon, z: s.top.z }));
  const high = ref.filter(s => s.top && s.top.z >= cfg.limit);
  cfg.log(`Beregner primærfaktor for ${high.length} topper over grensen …`);
  await pool(high, cfg.conc, async s => { s.top.prom = (await prominence({ lat: s.top.lat, lon: s.top.lon, z: s.top.z }, summits)).prom; }, cfg.progress);
  return cand;
}
// Kompakt format for lagring (data/kartverket-topper.json): bare steder som ble finsøkt
function packDataset(cand) {
  return cand.filter(s => s.top).map(s => ({ snr: s.snr, navn: s.names, type: s.type, kommune: s.kommune,
    plat: r5(s.pos.lat), plon: r5(s.pos.lon), pz: r1(s.pre?.z), z: r1(s.top.z), lat: r5(s.top.lat), lon: r5(s.top.lon),
    src: s.top.src, ter: s.top.ter || "", dist: Math.round(s.top.dist || 0), prom: s.top.prom == null ? null : Math.round(s.top.prom), oppd: s.oppd || "" })).sort((a, b) => b.z - a.z);
}
function unpackDataset(arr) {
  return arr.map(d => ({ snr: d.snr, type: d.type, names: d.navn, kommune: d.kommune, oppd: d.oppd || "", pos: { lat: d.plat, lon: d.plon },
    pre: { z: d.pz }, top: { z: d.z, lat: d.lat, lon: d.lon, src: d.src, ter: d.ter || "", dist: d.dist, prom: d.prom ?? null }, matchedBy: [] }));
}

/* ---------- Steg B: sammenlign lista mot steder ---------- */
async function compare(list, cand) {
  const L = cfg.limit, TOL = cfg.tol;
  cand.forEach(s => s.matchedBy = []);
  const byName = new Map();
  for (const s of cand) for (const n of s.names) { const k = fold(n); if (!byName.has(k)) byName.set(k, []); if (!byName.get(k).includes(s)) byName.get(k).push(s); }
  const altsOf = e => [...new Set([e.navn, e.navn.replace(/\(.*?\)/g, ""), ...(e.navn.match(/\((.*?)\)/g) || []).map(x => x.slice(1, -1)), ...e.navn.split("/")]
    .map(fold).filter(k => k.length > 2))];
  // Navnelikhet: eksakt (etter fold) eller nesten lik («Tyttebærtinden» ≈ «Tytebærtinden»)
  const nameMatch = (e, s) => s.names.some(n => { const k = fold(n); return e.alts.some(q => q === k || (q.length > 4 && similarity(q, k) >= 0.82)); });
  const hz = s => (s.top || s.pre || {}).z;
  for (const e of list) {
    e.alts = altsOf(e);
    let c = [];
    if (!isNaN(e.stedsnummer)) c = cand.filter(s => s.snr === e.stedsnummer);
    if (!c.length) c = [...new Set(e.alts.flatMap(k => byName.get(k) || []))];
    if (!c.length) { // skrivefeil/varianter
      for (const [k, arr] of byName) if (e.alts.some(q => q.length > 4 && similarity(q, k) >= 0.82)) c.push(...arr);
      c = [...new Set(c)];
    }
    e.named = c; // alle med samme/lignende navn – regnes som «dekket» av lista
    if (e.pos) { // med koordinat: navnetreff i nærheten + alle finsøkte topper innen 300 m
      const near = cand.filter(s => s.top && distM(e.pos, s.top) < 300);
      c = [...new Set([...c.filter(s => distM(e.pos, s.top || s.pos) < 500), ...near])];
    } else if (!isNaN(e.hoyde)) {
      c = c.filter(s => hz(s) == null || Math.abs(hz(s) - e.hoyde) < 150);
    }
    e.cands = c;
  }
  // Navn som ikke finnes i SSR: bruk OSM-punkt med samme navn som koordinat
  for (const e of list) if (!e.cands.length && !e.pos) {
    const o = osmLookup(e, cfg.osm);
    if (o) { e.pos = { lat: o.lat, lon: o.lon }; e.fromOsm = o; }
  }
  const unmatched = list.filter(e => !e.cands.length && !e.pos);
  if (unmatched.length) {
    cfg.log(`${unmatched.length} navn uten treff – søker i hele stedsnavnregisteret …`);
    await pool(unmatched, cfg.conc, async e => {
      let r = (await searchName(e.navn)).filter(s => s.pos.lat && !NOT_TERRAIN.test(s.type || ""));
      // bare navn som faktisk ligner (unngår «Svartskredtinden» → «Skredtinden»)
      r = r.filter(s => s.names.some(n => { const k = fold(n); return e.alts.some(q => q === k || similarity(q, k) >= 0.85); })).slice(0, 10);
      if (r.length) { const hs = await heights(r.map(s => s.pos)); r.forEach((s, k) => s.pre = hs[k]); }
      if (!isNaN(e.hoyde)) r = r.filter(s => hz(s) == null || hz(s) <= e.hoyde + 30);
      e.cands = r; e.named = r;
    }, cfg.progress);
  }
  // Poeng: avstand til listekoordinat + høydeforskjell, med bonus for navnelikhet
  const score = (e, s) => {
    let sc = 0;
    if (e.pos) sc += distM(e.pos, s.top || s.pos);
    if (!isNaN(e.hoyde) && hz(s) != null) sc += 3 * Math.abs(hz(s) - e.hoyde);
    if (!s.own && nameMatch(e, s)) sc -= 400;
    return sc;
  };
  const toRefine = new Set();
  for (const e of list) {
    let c = e.cands.filter(s => hz(s) != null);
    if (e.kommune) { const f = c.filter(s => norm(s.kommune).includes(norm(e.kommune))); if (f.length) c = f; }
    c.sort((a, b) => score(e, a) - score(e, b));
    c = c.slice(0, 3);
    // Listekoordinat som egen kandidat når ingen kandidat ved punktet har riktig høyde
    if (e.pos && !c.some(s => s.top && distM(e.pos, s.top) < 300 && (isNaN(e.hoyde) || Math.abs(s.top.z - e.hoyde) <= 2 * TOL)))
      c.push({ snr: "", type: "(listekoordinat)", names: [], kommune: e.kommune, pos: { ...e.pos }, pre: null, top: null, matchedBy: [], own: true, small: true });
    e.cands = c;
    c.forEach(s => { if (!s.top) toRefine.add(s); });
  }
  if (toRefine.size) {
    cfg.log(`Leter etter toppunkt rundt ${toRefine.size} ekstra punkter …`);
    // Listekoordinater ligger nær toppen: lite søk, uten å vandre over til nabotoppen
    await pool([...toRefine], cfg.conc, async s => { s.top = s.small ? await findSummit(s.pos, 60, 1) : await findSummit(s.pos, cfg.radius); }, cfg.progress);
  }
  for (const e of list) {
    const c = e.cands.filter(s => s.top).sort((a, b) => score(e, a) - score(e, b));
    e.best = c[0] || null; e.nCand = c.filter(s => !s.own).length;
    if (e.best) {
      e.best.matchedBy.push(e.id);
      // Navnebrødre i nærheten (eller alle, uten koordinat) og alt på samme toppunkt regnes som dekket
      for (const s of e.named || []) {
        const near = e.pos ? distM(e.pos, s.top || s.pos) < 3000 : (isNaN(e.hoyde) || hz(s) == null || Math.abs(hz(s) - e.hoyde) < 30);
        if (near) s.matchedBy.push(e.id);
      }
      for (const s of cand) if (s.top && distM(s.top, e.best.top) < 60) s.matchedBy.push(e.id);
    }
  }
  const res = [];
  for (const e of list) {
    const s = e.best, est = s?.top?.z ?? null;
    let status;
    if (!s) status = "ikke funnet";
    else if (est < L) status = "under grensen";
    else if (!isNaN(e.hoyde) && Math.abs(est - e.hoyde) > TOL) status = "avvik";
    else status = "ok";
    res.push({ kilde: "liste", status, navn: e.navn, listeH: e.hoyde, sNavn: s ? s.names.join(" / ") : "", type: s?.own && e.fromOsm ? "(koordinat fra OSM)" : (s?.type || ""),
      kommune: s?.kommune || e.kommune, snr: s?.snr || "", oppd: s?.oppd || "", preH: s?.pre?.z, estH: est,
      diff: (est != null && !isNaN(e.hoyde)) ? est - e.hoyde : null, src: s?.top?.src || "", ter: s?.top?.ter || "", flytt: s?.top?.dist,
      lat: s?.top?.lat ?? e.pos?.lat, lon: s?.top?.lon ?? e.pos?.lon, plat: e.pos?.lat ?? null, plon: e.pos?.lon ?? null, nCand: e.nCand || 0, prom: s?.top?.prom ?? null, promTo: "" });
  }
  // Forslag: finnes det en topp med listehøyden like ved? (f.eks. navnet står på en lavere nabotopp)
  const tops = cand.filter(s => s.top);
  for (const r of res) {
    if ((r.status !== "avvik" && r.status !== "under grensen") || isNaN(r.listeH) || r.lat == null) continue;
    const alt = tops.filter(s => distM(r, s.top) < 2500 && distM(r, s.top) > 30 && Math.abs(s.top.z - r.listeH) <= Math.max(10, 2 * TOL))
      .sort((a, b) => Math.abs(a.top.z - r.listeH) - Math.abs(b.top.z - r.listeH))[0];
    if (alt) r.hint = `${alt.names[0]} ${Math.round(alt.top.z)} m, ${Math.round(distM(r, alt.top))} m unna`;
  }
  const listTops = res.filter(r => r.lat && r.estH != null);
  const extra = [];
  for (const s of cand) {
    if (!s.top || s.top.z < L || s.matchedBy.length) continue;
    if (listTops.some(r => distM(r, s.top) < 40)) continue;
    const dup = extra.find(x => distM(x, s.top) < 60);
    if (dup) { dup.sNavn += " / " + s.names.join(" / "); if ((s.oppd || "") > (dup.oppd || "")) dup.oppd = s.oppd; continue; }
    extra.push({ kilde: "api", status: "mangler i lista", navn: "", listeH: NaN, sNavn: s.names.join(" / "), type: s.type,
      kommune: s.kommune, snr: s.snr, oppd: s.oppd || "", preH: s.pre?.z, estH: s.top.z, diff: null, src: s.top.src, ter: s.top.ter || "", flytt: s.top.dist,
      lat: s.top.lat, lon: s.top.lon, nCand: 1, prom: s.top.prom ?? null, promTo: "" });
  }
  // Primærfaktor (ca.): laveste punkt på rett linje til nærmeste høyere topp. Er selv dette < minProm, er det ikke en egen topp.
  const summits = [...res.filter(r => r.lat && r.estH != null).map(r => ({ lat: r.lat, lon: r.lon, z: r.estH })),
    ...cand.filter(s => s.top).map(s => ({ lat: s.top.lat, lon: s.top.lon, z: s.top.z }))];
  const need = [...res, ...extra].filter(x => x.prom == null && x.lat != null && x.estH != null);
  if (need.length) {
    cfg.log(`Beregner primærfaktor for ${need.length} topper …`);
    await pool(need, cfg.conc, async x => { const p = await prominence(x, summits); x.prom = p.prom; x.promTo = p.to; }, cfg.progress);
  }
  for (const x of extra) if (x.prom != null && x.prom < cfg.minProm) x.status = "skulder/biknaus";
  res.push(...extra.sort((a, b) => b.estH - a.estH));
  annotateOsm(res, cfg.osm);
  return res;
}
async function prominence(top, summits) {
  const key = `prom|${top.lat.toFixed(5)}|${top.lon.toFixed(5)}|${Math.round(top.estH ?? top.z)}`;
  const hit = cfg.cache && cfg.cache.get(key);
  if (hit && hit.z != null) return { prom: hit.z, to: hit.src };
  const z0 = top.estH ?? top.z;
  let best = null, bd = Infinity;
  for (const s of summits) { if (s.z <= z0 + 0.5) continue; const d = distM(top, s); if (d > 5 && d < bd) { bd = d; best = s; } }
  if (!best || bd > 15000) return { prom: null, to: "" };
  const n = Math.min(50, Math.max(10, Math.round(bd / 20)));
  const pts = []; for (let i = 1; i < n; i++) pts.push({ lat: top.lat + (best.lat - top.lat) * i / n, lon: top.lon + (best.lon - top.lon) * i / n });
  const hs = await heights(pts);
  const min = Math.min(...hs.map(h => h.z ?? Infinity));
  const prom = isFinite(min) ? Math.max(0, z0 - min) : null;
  const to = `${Math.round(best.z)} m, ${Math.round(bd)} m unna`;
  if (cfg.cache && prom != null) cfg.cache.set(key, { z: Math.round(prom * 10) / 10, src: to });
  return { prom, to };
}

/* ---------- Punktkontroll: bare innlimte topper ---------- */
// Navnetyper som ikke er aktuelle som navn på en topp (vann, bygninger, adresser …)
const NOT_PEAKNAME = /^dal|sjø|vann|tjern|elv|bekk|adresse|kirke|kommune|bruk|gård|hytte|holme|skjær|^nes|vik|bygd|grend|bydel|veg|vei|bru|kai|havn|fyr|skole|stasjon|bebyggelse|bydel|anlegg|plass$|bygning|turisthytte/i;
// Alle SSR-navn innen radius fra et punkt (Stedsnavn-API /punkt), nærmeste først
async function nearNames(pt, radius) {
  const d = await getJSON(`${sn()}/punkt?nord=${pt.lat}&ost=${pt.lon}&koordsys=4258&radius=${Math.round(radius)}&utkoordsys=4258&treffPerSide=100`);
  return (d.navn || []).map(x => ({ ...toSted(x), m: x.meterFraPunkt ?? null }))
    .filter(s => s.pos.lat != null && !NOT_PEAKNAME.test(s.type || ""))
    .map(s => ({ ...s, m: s.m ?? Math.round(distM(pt, s.pos)) }))
    .sort((a, b) => a.m - b.m);
}
// Område: de nærmeste dalene (SSR-type «Dal») innen radius, og kommunen til nærmeste navn
async function nearArea(pt, radius = 5000) { // API-ets maks radius er 5000 m
  const key = `omr2|${pt.lat.toFixed(4)}|${pt.lon.toFixed(4)}|${radius}`;
  const hit = cfg.cache && cfg.cache.get(key);
  if (hit && hit.src != null) return { omr: hit.src, kommune: hit.ter || "" };
  const d = await getJSON(`${sn()}/punkt?nord=${pt.lat}&ost=${pt.lon}&koordsys=4258&radius=${radius}&utkoordsys=4258&treffPerSide=500`);
  const all = (d.navn || []).map(x => ({ ...toSted(x), m: x.meterFraPunkt ?? 0 })).sort((a, b) => a.m - b.m);
  const seen = new Set(), dal = [];
  for (const s of all) if (/^dal/i.test(s.type || "") && s.names[0] && !seen.has(s.names[0])) { seen.add(s.names[0]); dal.push(`${s.names[0]} (${(s.m / 1000).toFixed(1).replace(".", ",")} km)`); }
  // Punktsøket i Stedsnavn-API-et gir ikke kommune – slå opp i Kartverkets kommunetjeneste
  let kommune = (all.find(s => s.kommune) || {}).kommune || "";
  if (!kommune) { try { const k = await getJSON(`${cfg.kiBase.replace(/\/$/, "")}/punkt?nord=${pt.lat}&ost=${pt.lon}&koordsys=4258`); kommune = k.kommunenavn || ""; } catch (e) {} }
  const omr = dal.slice(0, 3).join("; ");
  if (cfg.cache && !state.abort) cfg.cache.set(key, { z: 0, lat: pt.lat, lon: pt.lon, src: omr, ter: kommune, dist: 0 });
  return { omr, kommune };
}
// Kommuner med samisk/kvensk hovednavn i kommunetjenesten → vis også norsk navn, så søk på begge virker
const KOMMUNE_NO = { "Gáivuotna": "Kåfjord", "Dielddanuorri": "Tjeldsund", "Loabát": "Lavangen", "Romsa": "Tromsø", "Omasvuotna": "Storfjord",
  "Ráisa": "Nordreisa", "Návuotna": "Kvænangen", "Hárstták": "Harstad", "Gálsa": "Karlsøy", "Ivgu": "Lyngen", "Málatvuopmi": "Målselv",
  "Báhccavuotna": "Balsfjord", "Siellát": "Salangen", "Fuossko": "Ibestad", "Rivttát": "Gratangen", "Beardu": "Bardu", "Skiervá": "Skjervøy" };
const kommuneLabel = k => KOMMUNE_NO[k] ? `${KOMMUNE_NO[k]} (${k})` : k;
// Legg område (og manglende kommune) på resultatrader: fra ferdig områdetabell, ellers slå opp (høyst maxLive)
async function annotateArea(res, table, maxLive = 60) {
  const idx = table || [];
  const missing = [];
  for (const r of res) {
    if (r.lat == null) continue;
    let best = null, bd = 500;
    for (const a of idx) { if (Math.abs(a.lat - r.lat) > 0.005) continue; const d = distM(r, a); if (d < bd) { bd = d; best = a; } }
    if (best) { r.omr = best.omr; if (!r.kommune) r.kommune = kommuneLabel(best.kommune); } else missing.push(r);
  }
  if (missing.length && missing.length <= maxLive) {
    cfg.log(`Finner område for ${missing.length} topper …`);
    await pool(missing, cfg.conc, async r => { try { const a = await nearArea(r); r.omr = a.omr; if (!r.kommune) r.kommune = kommuneLabel(a.kommune); } catch (e) {} }, cfg.progress);
  }
}
// Sjekker bare radene i lista: høyde ved koordinaten og SSR-navn rundt toppunktet
async function checkPoints(list, radius = 500) {
  const TOL = cfg.tol, res = [];
  await pool(list, cfg.conc, async e => {
    let pos = e.pos, via = "koordinat";
    if (!pos) { // uten koordinat: prøv navnet i SSR (i valgt fylke), velg treffet nærmest listehøyden
      let r = (await searchName(e.navn)).filter(s => s.pos.lat && !NOT_TERRAIN.test(s.type || "") && s.names.some(n => fold(n) === fold(e.navn)));
      if (r.length > 1 && !isNaN(e.hoyde)) { const hs = await heights(r.map(s => s.pos)); r.forEach((s, k) => s.pre = hs[k]); r.sort((a, b) => Math.abs((a.pre.z ?? 0) - e.hoyde) - Math.abs((b.pre.z ?? 0) - e.hoyde)); }
      if (r[0]) { pos = r[0].pos; via = "navnesøk"; }
    }
    if (!pos) { res[e.id] = { kilde: "punkt", status: "ikke funnet", navn: e.navn, listeH: e.hoyde, navnSt: "", forslag: "", nCand: 0,
      note: `Fant ingen koordinat i raden${e.raw ? ` («${e.raw.slice(0, 60)}»)` : ""}, og navnet finnes ikke i SSR (fylke ${cfg.fnr}).` }; return; }
    // Liten radius når koordinaten er oppgitt (unngår nabotoppen), større ved navnesøk
    const top = via === "koordinat" ? await findSummit(pos, 60, 1) : await findSummit(pos, cfg.radius);
    if (!top) { res[e.id] = { kilde: "punkt", status: "ikke funnet", navn: e.navn, listeH: e.hoyde, navnSt: "", forslag: "", lat: pos.lat, lon: pos.lon, nCand: 0,
      note: `Ingen høydedata ved ${pos.lat.toFixed(5)}, ${pos.lon.toFixed(5)} – sjekk at koordinaten er riktig (lat/lon eller nord/øst byttet om?).` }; return; }
    const names = await nearNames(top, radius);
    const flat = names.flatMap(s => s.names.map(n => ({ n, s })));
    const alts = [e.navn, e.navn.replace(/\(.*?\)/g, ""), ...(e.navn.match(/\((.*?)\)/g) || []).map(x => x.slice(1, -1))].map(fold).filter(Boolean);
    const hit = flat.find(({ n }) => { const k = fold(n); return alts.some(q => q === k || (q.length > 4 && similarity(q, k) >= 0.85)); });
    const nearest = names[0];
    const navnSt = hit ? (fold(hit.n) === fold(e.navn) ? "samme navn" : "lignende navn") : names.length ? "annet navn i SSR" : "ingen SSR-navn";
    const best = hit ? hit.s : nearest;
    const est = top.z;
    const status = isNaN(e.hoyde) ? "ok" : Math.abs(est - e.hoyde) > TOL ? "avvik" : "ok";
    res[e.id] = { kilde: "punkt", status, navnSt, navn: e.navn, listeH: e.hoyde, estH: est, diff: isNaN(e.hoyde) ? null : est - e.hoyde,
      sNavn: best ? best.names.join(" / ") : "", type: best ? best.type : "", kommune: best?.kommune || "", snr: best?.snr || "", oppd: best?.oppd || "",
      forslag: names.slice(0, 4).map(s => `${s.names.join(" / ")} (${s.type}, ${s.m} m)`).join("; "),
      via, flytt: Math.round(distM(pos, top)), src: top.src, ter: top.ter, lat: top.lat, lon: top.lon, nCand: names.length, prom: null,
      note: via === "navnesøk" ? "Ingen koordinat i raden – plassert med navnesøk i SSR" : (!names.length ? `Ingen SSR-navn innen ${radius} m` : "") };
  }, cfg.progress);
  const out = res.filter(Boolean);
  annotateOsm(out, cfg.osm);
  return out;
}

/* ---------- kugo.no: liste (HTML) og My Maps (KML) ---------- */
function htmlToLines(html) {
  const ent = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: " ", "#8217": "’", "#180": "´", "#8211": "–" };
  return html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "")
    .replace(/<[^>]+>/g, "\n")
    .replace(/&(#?\w+);/g, (m, k) => ent[k] ?? (k[0] === "#" ? String.fromCharCode(k[1] === "x" ? parseInt(k.slice(2), 16) : parseInt(k.slice(1))) : m))
    .split("\n").map(x => x.replace(/ /g, " ").trim()).filter(Boolean);
}
// Lista på kugo.no/toppene-2: annenhver linje navn og høyde (flere navn kan dele en høyde)
function parseKugoList(html) {
  const lines = htmlToLines(html);
  let a = lines.findIndex(l => /fullskjermmodus/i.test(l));
  if (a < 0) a = lines.findIndex(l => /^jiehkkev/i.test(l)) - 1;
  const seg = lines.slice(a + 1);
  const out = []; let pending = [];
  for (const x of seg) {
    if (/^>?\s*\d{3,4}$/.test(x)) { const h = x.replace(/[\s>]/g, ""); pending.forEach(n => out.push({ navn: n, hoyde: +h, over: x.includes(">") })); pending = []; continue; }
    if (/^kugo\.no$/i.test(x) || /^turbeskrivelser$/i.test(x)) break;
    if (pending.length && (/^[a-zæøå(,]/.test(x) || pending[pending.length - 1].endsWith("-")))
      pending[pending.length - 1] = (pending[pending.length - 1] + (/^[a-zæøå]/.test(x) || x[0] === "," ? "" : " ") + x).trim();
    else pending.push(x);
  }
  return out.filter(e => e.navn.length > 1 && !/^[\d<>\s]+$/.test(e.navn));
}
function parseKML(xml) {
  const out = []; let folder = "";
  const re = /<Folder>\s*<name>([\s\S]*?)<\/name>|<Placemark>([\s\S]*?)<\/Placemark>/g; let m;
  const txt = s => (s || "").replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
  while ((m = re.exec(xml))) {
    if (m[1] != null) { folder = txt(m[1]); continue; }
    const p = m[2];
    const name = txt((p.match(/<name>([\s\S]*?)<\/name>/) || [])[1]);
    const desc = txt((p.match(/<description>([\s\S]*?)<\/description>/) || [])[1]);
    const co = (p.match(/<coordinates>\s*([-\d.]+),([-\d.]+)/) || []);
    if (co.length) out.push({ lag: folder, navn: name, lat: r5(+co[2]), lon: r5(+co[1]), url: desc });
  }
  return out;
}
// Navnet i kartet er «Navn 1234 moh …»
// Navnet i kartet er «Navn 1234 moh», men «moh» mangler noen ganger («Nallangaisi 1595», «… 1417 mo»)
function splitMapName(n) {
  const t = n.replace(/\u00a0/g, " ").replace(/^Point \d+/i, "");
  // Helst tallet foran «moh»/«mo»; ellers det siste 3–4-sifrede tallet («Gr.r. 270» er ikke høyden)
  const m = t.match(/^(.*?)\s*[<>]?\s*(\d{3,4})\s*m(?:oh?)?\b/i) || t.match(/^(.*)\s[<>]?\s*(\d{3,4})\s*$/);
  return m ? { navn: m[1].replace(/\s+,/g, ",").trim(), hoyde: +m[2] } : { navn: t, hoyde: NaN };
}
function similarity(a, b) { // Dice-koeffisient på bigrammer
  if (a === b) return 1; if (a.length < 2 || b.length < 2) return 0;
  const bg = s => { const m = new Map(); for (let i = 0; i < s.length - 1; i++) { const k = s.slice(i, i + 2); m.set(k, (m.get(k) || 0) + 1); } return m; };
  const A = bg(a), B = bg(b); let n = 0; for (const [k, v] of A) n += Math.min(v, B.get(k) || 0);
  return 2 * n / (a.length + b.length - 2);
}
// Koble kugo-lista mot kartpunktene → liste med koordinater
function kugoWithCoords(list, placemarks) {
  const key = s => fold(s).replace(/[^a-zæøå0-9]/g, "");
  const pts = placemarks.filter(p => /topp/i.test(p.lag || "Toppene")).map(p => ({ ...p, ...splitMapName(p.navn), k: key(splitMapName(p.navn).navn) }));
  return list.map(e => {
    const k = key(e.navn), k2 = key(e.navn.replace(/\(.*?\)/g, ""));
    let c = pts.filter(p => (p.k === k || p.k === k2) && p.hoyde === e.hoyde);
    if (!c.length) { const s = pts.filter(p => p.k === k || p.k === k2); if (s.length === 1) c = s; }
    if (!c.length) { // samme høyde + lignende navn, eller samme hovednavn («Mohcuhatgaisa, sørtopp» = «Massiv S av Mohcuhatgaisa»)
      const STOP = /^(sondre|søndre|nordre|vestre|østre|ostre|midtre|store|lille|sørvestre|nordvestre|sørøstre|nordøstre|massiv|topp|toppen|sørtopp|nordtopp)$/;
      const words = x => fold(x).split(/[^a-zæøå0-9]+/).filter(w => w.length >= 5 && !STOP.test(w));
      const ew = words(e.navn);
      const s = pts.filter(p => p.hoyde === e.hoyde).map(p => {
        const pw = words(p.navn);
        const shared = ew.some(w => pw.some(v => v === w || similarity(v, w) >= 0.8));
        return [p, Math.max(similarity(k, p.k), shared ? 0.9 : 0)];
      }).sort((a, b) => b[1] - a[1]);
      if (s.length && s[0][1] > 0.7) c = [s[0][0]];
    }
    return { navn: e.navn, hoyde: e.hoyde, lat: c[0]?.lat ?? null, lon: c[0]?.lon ?? null, kart: c[0]?.navn ?? "", url: (String(c[0]?.url || "").match(/https?:\/\/(www\.)?kugo\.no\/[^\s"<>]+/) || [""])[0] };
  });
}
function toCSV(rows) { return "Navn;Høyde;lat;lon;kugo\n" + rows.map(r => `${r.navn};${r.hoyde};${r.lat ?? ""};${r.lon ?? ""};${r.url || ""}`).join("\n") + "\n"; }

/* ---------- OpenStreetMap ---------- */
// Overpass-spørring: alle navngitte topper (natural=peak/hill) i Troms (ISO NO-55)
const OSM_QUERY = `[out:json][timeout:180];area["ISO3166-2"~"^NO-(55|19)$"]["admin_level"="4"]->.a;(node["natural"~"^(peak|hill)$"]["name"](area.a););out body;`;
// Reserve: kartutsnitt rundt Troms (tar også med litt av nabofylkene)
const OSM_QUERY_BBOX = `[out:json][timeout:180];(node["natural"~"^(peak|hill)$"]["name"](68.3,15.5,70.45,22.95););out body;`;
function parseOverpass(json) {
  return (json.elements || []).filter(e => e.type === "node" && e.tags && e.tags.name).map(e => ({
    id: e.id, navn: e.tags.name, alt: [e.tags.alt_name, e.tags["name:se"], e.tags["name:no"], e.tags["name:fkv"], e.tags.old_name].filter(Boolean).join(";"),
    ele: e.tags.ele ? parseFloat(String(e.tags.ele).replace(",", ".")) : null,
    ssr: e.tags["ssr:stedsnr"] || e.tags["no-kartverket-ssr:objid"] || "",
    lat: r5(e.lat), lon: r5(e.lon) })).sort((a, b) => a.id - b.id);
}
const osmNames = o => [o.navn, ...(o.alt ? o.alt.split(";") : [])];
// Samme navn brukt på flere OSM-punkter > 300 m fra hverandre
function osmDuplicates(osm) {
  const by = new Map();
  for (const o of osm) { const k = fold(o.navn); if (!by.has(k)) by.set(k, []); by.get(k).push(o); }
  const dup = new Set();
  for (const arr of by.values()) if (arr.length > 1)
    for (const a of arr) if (arr.some(b => b !== a && distM(a, b) > 300 && distM(a, b) < 5000)) dup.add(a.id);
  return dup;
}
// Legg OSM-info på resultatradene: nærmeste OSM-topp innen 150 m fra toppunktet
function annotateOsm(res, osm) {
  if (!osm || !osm.length) return;
  const dup = osmDuplicates(osm);
  for (const r of res) {
    if (r.lat == null) continue;
    let best = null, bd = 150;
    for (const o of osm) { if (Math.abs(o.lat - r.lat) > 0.002) continue; const d = distM(r, o); if (d < bd) { bd = d; best = o; } }
    if (!best) continue;
    const ssrNames = (r.sNavn || "").split(" / ").map(fold);
    const ref = [...ssrNames, fold(r.navn || ""), fold((r.navn || "").replace(/\(.*?\)/g, ""))].filter(Boolean);
    // Hovednavnet (delt på « - » og «/») må ligne et SSR-/listenavn; «Istind» = «Istinden»
    const same = (q, k) => q === k || similarity(q, k) >= 0.85 || ((q.startsWith(k) || k.startsWith(q)) && Math.abs(q.length - k.length) <= 3);
    const parts = best.navn.split(/\s+-\s+|\s*\/\s*/).map(fold).filter(Boolean);
    const known = parts.every(k => ref.some(q => same(q, k)));
    const warn = [];
    if (dup.has(best.id)) warn.push("samme navn på flere punkter i OSM");
    if (bd > 100) warn.push(`${Math.round(bd)} m fra toppunktet`);
    if (best.ele != null && r.estH != null && Math.abs(best.ele - r.estH) > 25) warn.push(`OSM-høyde ${Math.round(best.ele)}`);
    if (!known || warn.length) {
      r.osm = best.navn;
      r.osmWarn = warn.join(", ");
      r.osmId = best.id;
    }
  }
}
// OSM-punkter med navn fra lista – brukes som koordinat når SSR ikke har navnet
function osmLookup(e, osm) {
  if (!osm || !osm.length) return null;
  const alts = [e.navn, e.navn.replace(/\(.*?\)/g, ""), ...(e.navn.match(/\((.*?)\)/g) || []).map(x => x.slice(1, -1))].map(fold).filter(k => k.length > 2);
  let c = osm.filter(o => osmNames(o).some(n => alts.includes(fold(n))));
  if (!c.length) c = osm.filter(o => osmNames(o).some(n => alts.some(q => q.length > 4 && similarity(q, fold(n)) >= 0.85)));
  if (!isNaN(e.hoyde)) { const f = c.filter(o => o.ele == null || Math.abs(o.ele - e.hoyde) < 40); if (f.length) c = f; }
  if (c.length !== 1 && !isNaN(e.hoyde)) c = c.filter(o => o.ele != null).sort((a, b) => Math.abs(a.ele - e.hoyde) - Math.abs(b.ele - e.hoyde)).slice(0, 1);
  return c.length === 1 ? c[0] : null;
}
// Forslag til rettinger i OSM. tops: [{navn:[..], z, lat, lon, prom, kilde}] (SSR-toppunkter og topper fra lista)
function osmSuggestions(osm, tops, opt = {}) {
  const limit = opt.limit ?? cfg.limit, minProm = opt.minProm ?? cfg.minProm, out = [];
  const dup = osmDuplicates(osm);
  const near = (p, arr, r) => { let b = null, bd = r; for (const x of arr) { if (Math.abs(x.lat - p.lat) > 0.004) continue; const d = distM(p, x); if (d < bd) { bd = d; b = x; } } return b ? [b, bd] : [null, Infinity]; };
  const rel = tops.filter(t => t.z >= limit - 50);
  const claimed = new Set();
  for (const o of osm) {
    const [t, d] = near(o, rel, 300);
    const isDup = dup.has(o.id);
    if (isDup) out.push({ type: "Samme navn flere steder", osm: o, forslag: `«${o.navn}» brukes på flere OSM-punkter innen 5 km. Sjekk hvilket som er riktig, og fjern eller gi nytt navn til de andre.`, lat: o.lat, lon: o.lon, prio: 2 });
    if (!t) continue;
    // Er OSM-punktet nærmeste OSM-punkt for dette toppunktet? (ellers hører det trolig til en annen topp)
    const [o2] = near(t, osm, 300);
    if (o2 !== o) continue;
    claimed.add(t);
    const ssrNames = t.navn.filter(Boolean);
    if (d > 50) out.push({ type: "Flytt punktet", osm: o, forslag: `Punktet ligger ${Math.round(d)} m fra høyeste punkt i terrengmodellen (${t.z.toFixed(0)} m). Flytt det til ${t.lat.toFixed(5)}, ${t.lon.toFixed(5)}.`, lat: t.lat, lon: t.lon, tag: "", prio: d > 150 ? 1 : 3 });
    if (o.ele == null) out.push({ type: "Mangler høyde", osm: o, forslag: `Punktet har ingen ele. Terrengmodellen gir ${t.z.toFixed(1)} m.`, tag: `ele=${Math.round(t.z)}`, lat: o.lat, lon: o.lon, prio: 3 });
    else if (Math.abs(o.ele - t.z) > 10 && !isIce(t.ter)) out.push({ type: "Høyde avviker", osm: o, forslag: `ele=${o.ele}, men terrengmodellen gir ${t.z.toFixed(1)} m (${(t.z - o.ele > 0 ? "+" : "") + (t.z - o.ele).toFixed(0)} m).`, tag: `ele=${Math.round(t.z)}`, lat: o.lat, lon: o.lon, prio: 2 });
    // Mulig skrivefeil: ligner et SSR-navn, men er ikke likt
    const k = fold(o.navn);
    const close = ssrNames.map(n => [n, similarity(fold(n), k)]).filter(([n, sc]) => sc >= 0.55 && fold(n) !== k).sort((a, b) => b[1] - a[1])[0];
    if (close && !ssrNames.some(n => fold(n) === k)) out.push({ type: "Mulig skrivefeil", osm: o, forslag: `OSM har «${o.navn}», stedsnavnregisteret har «${close[0]}»${ssrNames.length > 1 ? ` (alle navn i SSR: ${ssrNames.join(", ")})` : ""}.`, tag: `name=${close[0]}`, lat: o.lat, lon: o.lon, prio: 2 });
  }
  // Topper over grensen uten OSM-punkt i nærheten
  for (const t of rel) {
    if (t.z < limit || claimed.has(t) || (t.prom != null && t.prom < minProm)) continue;
    const [o] = near(t, osm, 200);
    if (o) continue;
    const nm = t.navn.find(Boolean);
    out.push({ type: "Mangler i OSM", osm: null, forslag: `${nm ? `«${nm}»` : `Topp uten navn i SSR${t.listNavn ? ` (kugo-lista: «${t.listNavn}»)` : ""}`}, ${t.z.toFixed(0)} m${t.prom != null ? `, primærfaktor ca. ${Math.round(t.prom)} m` : ""}. Legg til et punkt med natural=peak.`,
      tag: `natural=peak${nm ? `\nname=${nm}` : ""}\nele=${Math.round(t.z)}`, lat: t.lat, lon: t.lon, prio: nm ? 2 : 4 });
  }
  return out.sort((a, b) => a.prio - b.prio);
}
function diffOsm(oldA, newA) {
  const O = new Map(oldA.map(o => [o.id, o])), N = new Map(newA.map(o => [o.id, o])), ch = [];
  const lbl = o => `${o.navn}${o.ele != null ? " " + Math.round(o.ele) + " m" : ""} (osm.org/node/${o.id})`;
  for (const [id, n] of N) {
    const o = O.get(id);
    if (!o) { ch.push({ type: "OSM: ny topp", tekst: lbl(n) }); continue; }
    if (o.navn !== n.navn) ch.push({ type: "OSM: navn endret", tekst: `${o.navn} → ${lbl(n)}` });
    else if (distM(o, n) > 50) ch.push({ type: "OSM: punkt flyttet", tekst: `${lbl(n)}: ${Math.round(distM(o, n))} m` });
    else if (o.ele !== n.ele && n.ele != null && o.ele != null && Math.abs(o.ele - n.ele) >= 1) ch.push({ type: "OSM: høyde endret", tekst: `${lbl(n)}: ${o.ele} → ${n.ele}` });
  }
  for (const [id, o] of O) if (!N.has(id)) ch.push({ type: "OSM: topp fjernet", tekst: lbl(o) });
  return ch;
}

/* ---------- endringer mellom kjøringer ---------- */
// Terrengtype fra høydedata-API-et som betyr snø, is eller bre
const isIce = t => /sn[øo]|isbre|^is|bre\b|glac|ice/i.test(String(t || ""));
function diffTops(oldA, newA, limit = 1000, minDz = 1) {
  const O = new Map(oldA.map(d => [d.snr, d])), N = new Map(newA.map(d => [d.snr, d]));
  const ch = [];
  const lbl = d => `${d.navn.join(" / ")} (${d.kommune}, ${Math.round(d.z)} m)`;
  for (const [k, n] of N) {
    const o = O.get(k);
    if (!o) { if (n.z >= limit) ch.push({ type: "ny topp over grensen", snr: k, tekst: lbl(n) }); continue; }
    if (n.navn.join("|") !== o.navn.join("|")) ch.push({ type: "navn endret", snr: k, tekst: `${o.navn.join(" / ")} → ${n.navn.join(" / ")}` });
    if ((o.z >= limit) !== (n.z >= limit)) ch.push({ type: n.z >= limit ? "over grensen nå" : "under grensen nå", snr: k, tekst: `${lbl(n)}: ${o.z} → ${n.z} m` });
    else if (Math.abs(n.z - o.z) >= minDz && Math.max(n.z, o.z) >= limit) ch.push({ type: "høyde endret", snr: k, tekst: `${lbl(n)}: ${o.z} → ${n.z} m (${n.src}${isIce(n.ter) ? ", snø/is" : ""})` });
    if (o.lat != null && distM(o, n) > 50 && Math.max(n.z, o.z) >= limit) ch.push({ type: "toppunkt flyttet", snr: k, tekst: `${lbl(n)}: ${Math.round(distM(o, n))} m` });
  }
  for (const [k, o] of O) if (!N.has(k) && o.z >= limit) ch.push({ type: "fjernet fra SSR", snr: k, tekst: lbl(o) });
  return ch;
}
function diffKugo(oldL, newL, oldP, newP) {
  const ch = [];
  const kL = e => `${norm(e.navn)}|${e.hoyde}`;
  const oS = new Set(oldL.map(kL)), nS = new Set(newL.map(kL));
  newL.filter(e => !oS.has(kL(e))).forEach(e => ch.push({ type: "kugo-liste: ny/endret", tekst: `${e.navn} ${e.hoyde}` }));
  oldL.filter(e => !nS.has(kL(e))).forEach(e => ch.push({ type: "kugo-liste: fjernet/endret", tekst: `${e.navn} ${e.hoyde}` }));
  const kP = p => `${p.navn}|${p.lat}|${p.lon}`;
  const oP = new Set(oldP.map(kP)), nP = new Set(newP.map(kP));
  newP.filter(p => !oP.has(kP(p))).forEach(p => ch.push({ type: "kugo-kart: nytt/endret punkt", tekst: `${p.navn} (${p.lat}, ${p.lon})` }));
  oldP.filter(p => !nP.has(kP(p))).forEach(p => ch.push({ type: "kugo-kart: fjernet/endret punkt", tekst: `${p.navn} (${p.lat}, ${p.lon})` }));
  return ch;
}

const api = { cfg, state, norm, fold, isIce, looseCoords, looseRow, prominence, distM, UTM, parseList, parseNum, getJSON, pool, heights, findSummit, searchName, fetchType,
  buildDataset, checkPoints, nearNames, nearArea, annotateArea, packDataset, unpackDataset, compare, htmlToLines, parseKugoList, parseKML, splitMapName, kugoWithCoords, toCSV,
  diffTops, diffKugo, OSM_QUERY, OSM_QUERY_BBOX, parseOverpass, osmSuggestions, annotateOsm, osmLookup, osmDuplicates, diffOsm };
if (typeof module !== "undefined" && module.exports) module.exports = api; else root.Core = api;
})(typeof self !== "undefined" ? self : this);
