/*
 * Phone GPS helpers. Locations come from the browser's geolocation API on the
 * driver's phone, sent either as `geo: { lat, lng, accuracy }` (JSON) or as
 * flat `lat` / `lng` / `accuracy` fields (multipart forms).
 */

// Returns a clean { lat, lng, accuracy, capturedAt } or undefined when nothing valid was sent.
export function parseGeo(body = {}) {
  let src = body.geo;
  if (typeof src === 'string') {
    try {
      src = JSON.parse(src);
    } catch {
      src = undefined;
    }
  }
  if (!src || typeof src !== 'object') src = { lat: body.lat, lng: body.lng, accuracy: body.accuracy };
  if (src.lat === undefined || src.lat === '' || src.lng === undefined || src.lng === '') return undefined;
  const lat = Number(src.lat);
  const lng = Number(src.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  if (lat === 0 && lng === 0) return undefined; // "null island": a broken reading, not a real place
  const accuracy = Number(src.accuracy);
  return {
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : undefined,
    capturedAt: new Date(), // server time: the phone's clock can't be trusted
  };
}

// Straight-line distance between two points in km (haversine).
export function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const mapLink = (g) => (g ? `https://www.openstreetmap.org/?mlat=${g.lat}&mlon=${g.lng}#map=15/${g.lat}/${g.lng}` : null);
