/*
 * Place names for phone GPS points ("Royapuram, Chennai") via OpenStreetMap
 * Nominatim reverse geocoding (free).
 *
 * Nominatim usage policy: at most 1 request per second, an identifying
 * User-Agent, and results cached. All three are handled here.
 *
 * .env options:
 *   GEOCODER_URL=off                       turn lookups off (coordinates are then never sent out)
 *   GEOCODER_URL=https://my-nominatim...   use your own Nominatim server instead
 *   GEOCODER_USER_AGENT=...                identify your deployment (recommended for production)
 *
 * Lookups never throw: a failure just means no place name.
 */
const BASE = (process.env.GEOCODER_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const ENABLED = BASE.toLowerCase() !== 'off';
const USER_AGENT = process.env.GEOCODER_USER_AGENT || 'FleetManagementApp/1.0';
const MIN_GAP_MS = 1100;

const cache = new Map(); // "13.083,80.271" -> name (about 100 m buckets)
let queue = Promise.resolve();
let last = 0;

const key = (lat, lng) => `${lat.toFixed(3)},${lng.toFixed(3)}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// "Zone 5 Royapuram" -> "Royapuram"; admin labels like "Ward 58" / "Trichy Zone IV" -> ""
const clean = (s) => {
  const v = String(s || '').replace(/^(zone|ward)\s*\d+\s*/i, '').trim();
  return /\b(zone|ward|corporation|limits|metropolitan area)\b/i.test(v) ? '' : v;
};
const sameish = (a, b) => a && b && (a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase()));

/*
 * Short, readable name from a Nominatim address: "<area>, <town/city>, <district>"
 *   "Royapuram, Chennai" · "Kosapet, Vellore" · "Thilaspet, Oulgaret, Puducherry" · "Neervalur, Kanchipuram"
 */
export function shortName(data) {
  const a = data?.address || {};
  const locality = [a.town, a.village, a.city, a.municipality, a.hamlet].map(clean).find(Boolean);
  const area = [a.suburb, a.quarter, a.neighbourhood].map(clean).find((x) => x && !sameish(x, locality));
  const district = [a.district, a.state_district, a.county].map((x) => clean(String(x || '').replace(/\s+(district|taluk)$/i, ''))).find(Boolean);
  const parts = [area, locality];
  if (district && !sameish(district, locality) && !sameish(district, area)) parts.push(district);
  const name = parts.filter(Boolean).join(', ');
  if (name) return name.slice(0, 120);
  return String(data?.display_name || '').split(',').slice(0, 2).join(',').trim().slice(0, 120) || null;
}

async function lookup(lat, lng) {
  const gap = last + MIN_GAP_MS - Date.now();
  if (gap > 0) await wait(gap);
  last = Date.now();
  const url = `${BASE}/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=16&addressdetails=1&accept-language=en`;
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`geocoder HTTP ${res.status}`);
  return shortName(await res.json());
}

// Place name for a point, or null. Calls are queued so only one request runs per second.
export function placeName(geo) {
  if (!ENABLED || !geo || !Number.isFinite(geo.lat) || !Number.isFinite(geo.lng)) return Promise.resolve(null);
  const k = key(geo.lat, geo.lng);
  if (cache.has(k)) return Promise.resolve(cache.get(k));
  const job = queue.then(async () => {
    if (cache.has(k)) return cache.get(k);
    try {
      const name = await lookup(geo.lat, geo.lng);
      if (name) {
        if (cache.size > 5000) cache.delete(cache.keys().next().value);
        cache.set(k, name);
      }
      return name;
    } catch (err) {
      console.warn('Place lookup failed:', err.message);
      return null;
    }
  });
  queue = job.catch(() => null);
  return job;
}
