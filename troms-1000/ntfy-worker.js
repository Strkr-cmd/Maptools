// Cloudflare Worker som videresender varsler fra Troms 1000+ til ntfy.sh.
// ntfy.sh tar ikke imot publisering direkte fra nettsider, så appen sender hit i stedet.
// Oppsett: se README.md, avsnittet «Varsler med ntfy».
const ALLOWED_ORIGIN = "https://strkr-cmd.github.io";

export default {
  async fetch(req) {
    const origin = req.headers.get("Origin") || "";
    const cors = {
      "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    };
    if (req.method === "OPTIONS") return new Response(null, { headers: cors });
    if (req.method !== "POST" || origin !== ALLOWED_ORIGIN) return new Response("Ikke tillatt", { status: 403, headers: cors });

    let m;
    try { m = JSON.parse(await req.text()); } catch { return new Response("Ugyldig JSON", { status: 400, headers: cors }); }
    // Bare gruppeemner laget av appen
    if (!/^troms1000-[a-z0-9]{8,40}$/.test(m.topic || "")) return new Response("Ugyldig emne", { status: 400, headers: cors });

    const body = {
      topic: m.topic,
      title: String(m.title || "").slice(0, 120),
      message: String(m.message || "").slice(0, 500),
      tags: ["mountain"],
    };
    if (typeof m.click === "string" && m.click.startsWith(ALLOWED_ORIGIN + "/")) body.click = m.click;

    const r = await fetch("https://ntfy.sh/", { method: "POST", body: JSON.stringify(body) });
    return new Response(r.ok ? "ok" : await r.text(), { status: r.status, headers: cors });
  },
};
