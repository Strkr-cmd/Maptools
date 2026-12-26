// Cloudflare Worker som videresender til Garmin Personal API for Troms 1000+.
// Garmin tillater ikke kall direkte fra nettsider (CORS), så appen går via denne.
// Nøkkelen lagres IKKE her. Appen sender den med når den trenger et nytt token (gyldig 24 timer).
// Oppsett: se README.md, avsnittet «Garmin: hent turer automatisk».
const ALLOWED_ORIGIN = "https://strkr-cmd.github.io";
const G = "https://personal.connectapi.garmin.com";

export default {
  async fetch(req) {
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
    if (origin !== ALLOWED_ORIGIN) return out("Ikke tillatt", 403);

    const url = new URL(req.url), path = url.pathname;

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
