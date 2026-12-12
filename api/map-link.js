// Vercel serverless function: GET /api/map-link?url=<Google Maps link>
// Short share links (maps.app.goo.gl/…) only redirect to the real place, and a browser
// can't follow that redirect itself, so it is followed here. Only Google hosts are
// fetched, over https, a few hops at most.
// Returns { url, name, lat, lng } (name "" and lat/lng null when the link doesn't say).
import "../maplink.js";

const { parse, isGoogleHost, isShortLink } = globalThis.MapLink;
const MAX_HOPS = 5;

export default async function handler(req, res) {
    if (req.method !== "GET") {
        res.setHeader("Allow", "GET");
        return res.status(405).json({ error: "bad_input" });
    }
    const raw = typeof req.query.url === "string" ? req.query.url.trim() : "";
    let u;
    try { u = new URL(raw); } catch (_) { return res.status(400).json({ error: "bad_input" }); }
    if (raw.length > 2000) return res.status(400).json({ error: "bad_input" });

    try {
        for (let hop = 0; hop <= MAX_HOPS; hop++) {
            if (u.protocol !== "https:" || !isGoogleHost(u.hostname)) {
                return res.status(400).json({ error: "not_google_maps" });
            }
            // Google's cookie-consent page wraps the real link in ?continue=…
            if (u.hostname.startsWith("consent.") && u.searchParams.get("continue")) {
                u = new URL(u.searchParams.get("continue"));
                continue;
            }
            if (!isShortLink(u.href)) break;
            const r = await fetch(u.href, {
                redirect: "manual",
                headers: { "User-Agent": "Mozilla/5.0 (compatible; splitbill-maps/1.0)" },
                signal: AbortSignal.timeout(8000),
            });
            const next = r.headers.get("location");
            if (!next) break;
            u = new URL(next, u);
        }
    } catch (_) {
        return res.status(502).json({ error: "failed" });
    }

    const place = parse(u.href) || { name: "", lat: null, lng: null };
    res.setHeader("Cache-Control", "public, s-maxage=86400");
    return res.status(200).json({ url: u.href, ...place });
}
