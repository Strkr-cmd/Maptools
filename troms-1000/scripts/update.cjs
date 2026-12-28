// Kjøres av GitHub Action (eller lokalt: node troms-1000/scripts/update.cjs).
// Bygger data/*.json fra Kartverket og kugo.no, sammenligner med forrige kjøring og loggfører endringer.
"use strict";
const fs = require("fs");
const path = require("path");
const Core = require("../core.js");

const DIR = path.join(__dirname, "..", "data");
const F = {
  topper: path.join(DIR, "kartverket-topper.json"),
  alle: path.join(DIR, "topper-alle.json"),
  kugoListe: path.join(DIR, "kugo-liste.json"),
  kugoKart: path.join(DIR, "kugo-kart.json"),
  kugoCsv: path.join(DIR, "kugo-liste-med-koordinater.csv"),
  osm: path.join(DIR, "osm-topper.json"),
  omr: path.join(DIR, "omrader.json"),
  endringer: path.join(DIR, "endringer.json"),
  meta: path.join(DIR, "meta.json"),
  changelog: path.join(__dirname, "..", "CHANGELOG.md"),
};
const KUGO_URL = process.env.KUGO_URL || "https://kugo.no/toppene-2/";
const KML_URL = process.env.KML_URL || "https://www.google.com/maps/d/kml?mid=17wYqpnfhWFLFGVsAZW9kpDqHMHo&forcekml=1";
const OVERPASS = (process.env.OVERPASS || "https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter").split(",");
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean); // f.eks. ONLY=kugo for å hoppe over Kartverket

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const writeJSON = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 1) + "\n");

async function getText(url) {
  const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (troms-1000 GitHub Action)" } });
  if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
  return r.text();
}

(async () => {
  fs.mkdirSync(DIR, { recursive: true });
  const now = new Date().toISOString().slice(0, 10);
  const meta = readJSON(F.meta, {});
  const changes = [];
  const errors = [];

  Object.assign(Core.cfg, {
    conc: +(process.env.CONC || 6), limit: 1000, margin: +(process.env.MARGIN || 250), radius: 150,
    log: s => console.log(s),
    progress: (d, n) => { if (d === n || d % 200 === 0) console.log(`  ${d}/${n}`); },
  });

  // 1) Kartverket
  if (!ONLY.length || ONLY.includes("kartverket")) {
    try {
      console.log("Kartverket: henter stedsnavn og høyder …");
      const cand = await Core.buildDataset();
      const packed = Core.packDataset(cand);
      if (packed.length < 100) throw new Error(`Bare ${packed.length} topper – avbryter for ikke å overskrive gode data`);
      const old = readJSON(F.topper, null);
      if (old) changes.push(...Core.diffTops(old, packed, Core.cfg.limit).map(c => ({ kilde: "kartverket", ...c })));
      writeJSON(F.topper, packed);
      // Alle navngitte topper fra 200 m for planleggingskartet. Under grensen – margin brukes navnepunktet (ingen finsøk, k: 0)
      const alle = cand.map(c => { const t = c.top, z = t ? t.z : c.pre?.z; return z == null || z < 200 ? null :
        { s: c.snr, n: c.names.join(" / "), z: Math.round(z), a: +(t ? t.lat : c.pos.lat).toFixed(5), o: +(t ? t.lon : c.pos.lon).toFixed(5), k: t ? 1 : 0 }; })
        .filter(Boolean).sort((x, y) => y.z - x.z);
      if (alle.length > packed.length) fs.writeFileSync(F.alle, JSON.stringify(alle) + "\n");
      meta.kartverket = { dato: now, antall: packed.length, over1000: packed.filter(d => d.z >= 1000).length, alleFra200: fs.existsSync(F.alle) ? readJSON(F.alle, []).length : 0,
        margin: Core.cfg.margin, radius: Core.cfg.radius, typer: Core.cfg.types };
    } catch (e) { errors.push("Kartverket: " + e.message); console.error(e); }
  }

  // 2) kugo.no – liste og My Maps-kart
  if (!ONLY.length || ONLY.includes("kugo")) {
    try {
      console.log("kugo.no: henter liste og kart …");
      const [html, kml] = await Promise.all([getText(KUGO_URL), getText(KML_URL)]);
      const liste = Core.parseKugoList(html);
      const kart = Core.parseKML(kml);
      if (liste.length < 100) throw new Error(`kugo-lista ga bare ${liste.length} rader – sideoppsettet kan være endret`);
      if (kart.length < 100) throw new Error(`kugo-kartet ga bare ${kart.length} punkter`);
      const oldL = readJSON(F.kugoListe, null), oldP = readJSON(F.kugoKart, null);
      if (oldL && oldP) changes.push(...Core.diffKugo(oldL, liste, oldP, kart).map(c => ({ kilde: "kugo", ...c })));
      writeJSON(F.kugoListe, liste);
      writeJSON(F.kugoKart, kart);
      const merged = Core.kugoWithCoords(liste, kart);
      fs.writeFileSync(F.kugoCsv, "﻿" + Core.toCSV(merged));
      meta.kugo = { dato: now, liste: liste.length, kartpunkter: kart.length, medKoordinat: merged.filter(r => r.lat != null).length };
    } catch (e) { errors.push("kugo: " + e.message); console.error(e); }
  }

  // 3) OpenStreetMap – navngitte topper i Troms
  if (!ONLY.length || ONLY.includes("osm")) {
    try {
      console.log("OSM: henter topper via Overpass …");
      const overpass = async q => {
        let lastErr = null;
        for (let round = 0; round < 3; round++) {
          for (const url of OVERPASS) {
            try {
              const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "troms-1000 GitHub Action" },
                body: "data=" + encodeURIComponent(q) });
              const text = await r.text();
              if (!r.ok) throw new Error(`HTTP ${r.status} ${url}`);
              // Overpass svarer med XML/HTML ved overlast eller tidsavbrudd
              if (!text.trim().startsWith("{")) throw new Error(`ikke JSON fra ${url}: ${text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160)}`);
              const json = JSON.parse(text);
              if (json.remark && /error|timed out|runtime/i.test(json.remark)) throw new Error(`${url}: ${json.remark.slice(0, 160)}`);
              return json;
            } catch (e) { lastErr = e; console.log("  " + e.message); }
          }
          await new Promise(r => setTimeout(r, 20000 * (round + 1)));
        }
        throw lastErr || new Error("Overpass svarte ikke");
      };
      let osm = Core.parseOverpass(await overpass(Core.OSM_QUERY));
      if (osm.length < 200) { console.log(`  Fylkesgrense ga ${osm.length} – bruker kartutsnitt`); osm = Core.parseOverpass(await overpass(Core.OSM_QUERY_BBOX)); }
      if (osm.length < 200) throw new Error(`Bare ${osm.length} OSM-topper – avbryter for ikke å overskrive gode data`);
      const old = readJSON(F.osm, null);
      if (old) changes.push(...Core.diffOsm(old, osm).map(c => ({ kilde: "osm", ...c })));
      writeJSON(F.osm, osm);
      meta.osm = { dato: now, antall: osm.length, over1000: osm.filter(o => o.ele >= 1000).length };
      console.log(`  ${osm.length} topper, ${meta.osm.over1000} med ele ≥ 1000`);
    } catch (e) { errors.push("OSM: " + e.message); console.error(e); }
  }

  // 4) Område (nærmeste daler) og kommune for alle toppunkter og kugo-koordinater – brukes til søk på nettsiden
  if (!ONLY.length || ONLY.includes("omrade") || ONLY.includes("kartverket") || ONLY.includes("kugo")) {
    try {
      const pts = [];
      for (const d of readJSON(F.topper, [])) pts.push({ lat: d.lat, lon: d.lon });
      const csv = fs.existsSync(F.kugoCsv) ? fs.readFileSync(F.kugoCsv, "utf8") : "";
      for (const line of csv.split(/\r?\n/).slice(1)) { const c = line.split(";"); if (c[2] && c[3]) pts.push({ lat: +c[2], lon: +c[3] }); }
      // Gjenbruk områder fra forrige kjøring for punkter som ikke har flyttet seg
      const old = readJSON(F.omr, []);
      const key = p => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;
      const oldBy = new Map(old.filter(a => a.kommune).map(a => [key(a), a])); // uten kommune = slå opp på nytt
      const uniq = [...new Map(pts.map(p => [key(p), p])).values()];
      const todo = uniq.filter(p => !oldBy.has(key(p)));
      console.log(`Område: ${uniq.length} punkter, ${todo.length} nye å slå opp …`);
      const out = uniq.filter(p => oldBy.has(key(p))).map(p => oldBy.get(key(p)));
      let fail = 0;
      await Core.pool(todo, Core.cfg.conc, async p => {
        try { const a = await Core.nearArea(p); out.push({ lat: p.lat, lon: p.lon, omr: a.omr, kommune: a.kommune }); }
        catch (e) { if (++fail <= 3) console.log("  " + e.message); }
      }, Core.cfg.progress);
      if (fail) console.log(`  ${fail} punkter feilet – prøves igjen ved neste kjøring`);
      writeJSON(F.omr, out.sort((a, b) => a.lat - b.lat || a.lon - b.lon));
      meta.omrade = { dato: now, antall: out.length };
    } catch (e) { errors.push("Område: " + e.message); console.error(e); }
  }

  // 5) Endringslogg
  meta.sistKjort = now;
  meta.feil = errors;
  writeJSON(F.meta, meta);
  if (changes.length) {
    const log = readJSON(F.endringer, []);
    log.unshift({ dato: now, endringer: changes });
    writeJSON(F.endringer, log);
    const groups = {};
    changes.forEach(c => (groups[`${c.kilde}: ${c.type}`] ||= []).push(c.tekst));
    const md = `## ${now}\n\n` + Object.entries(groups).map(([k, v]) => `### ${k} (${v.length})\n` + v.map(t => `- ${t}`).join("\n")).join("\n\n") + "\n\n";
    const prev = fs.existsSync(F.changelog) ? fs.readFileSync(F.changelog, "utf8").replace(/^# Endringslogg\n\n/, "") : "";
    fs.writeFileSync(F.changelog, "# Endringslogg\n\n" + md + prev);
    // Tekst til varsel (GitHub issue) – workflowen oppretter issue når fila finnes
    if (process.env.NOTIFY_FILE) {
      const body = `GitHub Action fant **${changes.length} endringer** ${now}.\n\n` +
        Object.entries(groups).map(([k, v]) => `### ${k} (${v.length})\n` + v.slice(0, 60).map(t => `- [ ] ${t}`).join("\n") + (v.length > 60 ? `\n- … og ${v.length - 60} til` : "")).join("\n\n") +
        `\n\nSe hele loggen i [CHANGELOG.md](../blob/main/troms-1000/CHANGELOG.md). Lukk denne når endringene er sjekket.`;
      fs.writeFileSync(process.env.NOTIFY_FILE, body);
      fs.writeFileSync(process.env.NOTIFY_FILE + ".title", `Troms 1000+: ${changes.length} endringer i kartdata ${now}`);
    }
  }
  console.log(`Ferdig: ${changes.length} endringer. ${errors.length ? "Feil: " + errors.join("; ") : ""}`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
      `### Troms 1000+ ${now}\n\n${changes.length} endringer.\n\n` + changes.slice(0, 100).map(c => `- **${c.kilde} – ${c.type}:** ${c.tekst}`).join("\n") +
      (errors.length ? `\n\n**Feil:** ${errors.join("; ")}` : "") + "\n");
  }
  if (errors.length && !changes.length && !fs.existsSync(F.topper)) process.exit(1);
})();
