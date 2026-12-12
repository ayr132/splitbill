// Vercel serverless function: GET /api/map-config
// Hands the browser the Google Maps JavaScript API key, so it lives in Vercel's settings
// rather than in the code. It is a browser key and ends up public in any case: restrict it
// in Google Cloud to this site's address (HTTP referrers) and to the Maps JavaScript and
// Geocoding APIs.
//
// Environment variable (Vercel → Project → Settings → Environment Variables):
//   GOOGLE_MAPS_API_KEY  optional. Without it the planner shows a keyless Google Maps embed.
export default function handler(req, res) {
    res.setHeader("Cache-Control", "public, s-maxage=300");
    res.status(200).json({ key: process.env.GOOGLE_MAPS_API_KEY || null });
}
