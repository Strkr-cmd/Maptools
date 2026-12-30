// Cloudflare Worker som videresender til Garmin Personal API for Troms 1000+.
// Garmin tillater ikke kall direkte fra nettsider (CORS), så appen går via denne.
// Nøkkelen lagres IKKE her. Appen sender den med når den trenger et nytt token (gyldig 24 timer).
// Oppsett: se README.md, avsnittet «Garmin: hent turer automatisk».
// Worker har også en kalenderfeed: appen sender kalenderen din hit (PUT /cal, med Firebase-innlogging),
// og kalenderappen henter den fra en hemmelig adresse (GET /cal/<token>.ics). Lagres i KV-lageret CAL.
const ALLOWED_ORIGIN = "https://strkr-cmd.github.io";
const G = "https://personal.connectapi.garmin.com";

const PROJECT = "turplanlegger-ddc93";
const b64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), c => c.charCodeAt(0));
let JWKS = null, JWKS_AT = 0;
// Sjekk Firebase-innloggingen (ID-token) og returner bruker-ID-en, eller null
async function verifyFirebase(tok) {
  const [h, p, sig] = tok.split("."); if (!sig) return null;
  const head = JSON.parse(new TextDecoder().decode(b64u(h))), body = JSON.parse(new TextDecoder().decode(b64u(p))), now = Date.now() / 1000;
  if (head.alg !== "RS256" || body.aud !== PROJECT || body.iss !== "https://securetoken.google.com/" + PROJECT || !body.sub || body.exp < now || body.iat > now + 300) return null;
  if (!JWKS || Date.now() - JWKS_AT > 36e5) { JWKS = (await (await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")).json()).keys; JWKS_AT = Date.now(); }
  const jwk = JWKS.find(k => k.kid === head.kid); if (!jwk) return null;
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64u(sig), new TextEncoder().encode(h + "." + p));
  return ok ? body.sub : null;
}
const newTok = () => [...crypto.getRandomValues(new Uint8Array(18))].map(b => b.toString(16).padStart(2, "0")).join("");

export default {
  async fetch(req, env) {
    const origin = req.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
      "Vary": "Origin",
    };
    const out = (body, status = 200, extra = {}) => new Response(body, { status, headers: { ...cors, ...extra } });
    if (req.method === "OPTIONS") return out(null, 204);
    const url = new URL(req.url), path = url.pathname;

    // Kalenderfeed for kalenderapper (ingen Origin): GET /cal/<token>.ics
    const cm = path.match(/^\/cal\/([0-9a-f]{36})\.ics$/);
    if (cm && req.method === "GET") {
      if (!env.CAL) return new Response("Kalenderen er ikke satt opp", { status: 503 });
      const ics = await env.CAL.get("c:" + cm[1]);
      return ics ? new Response(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Cache-Control": "max-age=300" } }) : new Response("Finnes ikke", { status: 404 });
    }
    if (origin !== ALLOWED_ORIGIN) return out("Ikke tillatt", 403);

    // Appen oppdaterer kalenderen: PUT /cal (body = ics), POST /cal/ny (ny hemmelig adresse). Krever Firebase-innlogging.
    if (path === "/cal" || path === "/cal/ny") {
      if (!env.CAL) return out("Kalenderen er ikke satt opp i Cloudflare ennå (KV-lageret CAL mangler)", 503);
      const m = (req.headers.get("Authorization") || "").match(/^Firebase ([\w.\-]+)$/);
      const uid = m ? await verifyFirebase(m[1]).catch(() => null) : null;
      if (!uid) return out("Ikke innlogget", 401);
      let tok = await env.CAL.get("u:" + uid);
      if (path === "/cal/ny" && req.method === "POST") { if (tok) { const old = await env.CAL.get("c:" + tok); await env.CAL.delete("c:" + tok); tok = newTok(); if (old) await env.CAL.put("c:" + tok, old); } else tok = newTok(); await env.CAL.put("u:" + uid, tok); }
      else if (req.method === "PUT") {
        const ics = await req.text();
        if (ics.length > 500000 || !ics.startsWith("BEGIN:VCALENDAR")) return out("Ugyldig kalender", 400);
        if (!tok) { tok = newTok(); await env.CAL.put("u:" + uid, tok); }
        await env.CAL.put("c:" + tok, ics);
      } else if (req.method !== "GET") return out("Ukjent", 405);
      return out(JSON.stringify({ tok: tok || null, url: tok ? `${url.origin}/cal/${tok}.ics` : null }), 200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    }

    // 1) Nytt token: POST /token med { key }
    if (path === "/token" && req.method === "POST") {
      let key = "";
      try { key = String((await req.json()).key || "").trim(); } catch { return out("Ugyldig JSON", 400); }
      if (!key || key.length > 4000 || /[\r\n]/.test(key)) return out("Mangler nøkkel", 400);
      const r = await fetch(G + "/personalapitoken-service/personal-api/personal-api-key/token", {
        method: "POST", headers: { Authorization: "ApiKey " + key, Accept: "*/*" },
      });
      return out(await r.text(), r.status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    }

    // 2) Resten krever token fra 1)
    const auth = req.headers.get("Authorization") || "";
    if (req.method !== "GET" || !/^Bearer [\w.\-]+$/.test(auth)) return out("Mangler token", 401);
    let target = null, accept = "application/json";
    if (path === "/activities") {
      const q = new URLSearchParams();
      for (const k of ["start", "limit", "startDate", "endDate", "activityType"]) {
        const v = url.searchParams.get(k); if (v == null) continue;
        if (!/^[\w\-:]{1,40}$/.test(v)) return out("Ugyldig parameter", 400);
        q.set(k, v);
      }
      target = "/activitylist-service/activities/search/activities?" + q;
    } else if (/^\/activity\/\d{1,20}$/.test(path)) {
      target = "/activity-service/activity/" + path.split("/")[2];
    } else if (/^\/download\/\d{1,20}$/.test(path)) {
      target = "/download-service/files/activity/" + path.split("/")[2];
      accept = "application/zip, application/x-zip-compressed, application/octet-stream";
    } else if (path === "/types") {
      target = "/activity-service/activity/activityTypes/simple";
    }
    if (!target) return out("Ukjent adresse", 404);

    const r = await fetch(G + target, { headers: { Authorization: auth, Accept: accept } });
    return out(r.body, r.status, { "Content-Type": r.headers.get("Content-Type") || "application/octet-stream", "Cache-Control": "no-store" });
  },
};
