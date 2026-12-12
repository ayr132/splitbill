// Reads a place name and coordinates out of a Google Maps link. No DOM, no network:
// works in the browser (window.MapLink) and in the /api/map-link function (globalThis.MapLink).
(function (root) {
    const NUM = "(-?\\d{1,3}(?:\\.\\d+)?)";

    const decode = s => {
        try { return decodeURIComponent(String(s).replace(/\+/g, " ")).trim(); } catch (_) { return String(s).trim(); }
    };
    const coordsOf = s => {
        const m = String(s || "").match(new RegExp(`^\\s*${NUM}\\s*,\\s*${NUM}\\s*$`));
        return m ? { lat: Number(m[1]), lng: Number(m[2]) } : null;
    };
    const valid = c => c && Math.abs(c.lat) <= 90 && Math.abs(c.lng) <= 180;

    // Short share links (maps.app.goo.gl/…) carry nothing readable until their redirect is followed.
    function isShortLink(href) {
        try {
            const h = new URL(href).hostname;
            return h === "maps.app.goo.gl" || h === "goo.gl";
        } catch (_) { return false; }
    }

    // Google hosts only: google.com, google.com.my, maps.google.com, www.google.co.uk, …
    function isGoogleHost(host) {
        return /(^|\.)google\.(com|co|[a-z]{2})(\.[a-z]{2})?$/.test(host) || host === "maps.app.goo.gl" || host === "goo.gl";
    }

    // { name, lat, lng } from a full Google Maps link; fields are "" / null when not found.
    function parse(href) {
        let u;
        try { u = new URL(href); } catch (_) { return null; }
        let name = "", pos = null;

        // The pin itself (…!3d4.47!4d101.37) is more exact than the map centre (@4.47,101.37).
        const pin = u.href.match(new RegExp(`!3d${NUM}!4d${NUM}`));
        if (pin) pos = { lat: Number(pin[1]), lng: Number(pin[2]) };
        const at = u.pathname.match(new RegExp(`@${NUM},${NUM}`));
        if (!pos && at) pos = { lat: Number(at[1]), lng: Number(at[2]) };

        const place = u.pathname.match(/\/maps\/(?:place|search)\/([^/@]+)/);
        if (place) name = decode(place[1]);

        for (const key of ["q", "query", "destination", "daddr", "ll"]) {
            const v = u.searchParams.get(key);
            if (!v) continue;
            const c = coordsOf(v.replace(/^loc:/, ""));
            if (c) { if (!pos) pos = c; } else if (!name) name = decode(v);
        }
        if (coordsOf(name)) { if (!pos) pos = coordsOf(name); name = ""; }

        return { name, lat: valid(pos) ? pos.lat : null, lng: valid(pos) ? pos.lng : null };
    }

    const api = { parse, isShortLink, isGoogleHost };
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    else root.MapLink = api;
})(typeof window !== "undefined" ? window : globalThis);
