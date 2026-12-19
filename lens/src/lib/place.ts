const cache = new Map<string, string>();

/** Server-side reverse geocode (cached, rounded to ~100 m). Returns "" when unknown. */
export async function placeName(lat: number, lng: number): Promise<string> {
  const k = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  if (cache.has(k)) return cache.get(k)!;
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&zoom=16`, {
      headers: { "User-Agent": "LENS-hackathon-app/1.0", "Accept-Language": "en" },
      next: { revalidate: 86400 },
    });
    if (!r.ok) return "";
    const a = (await r.json()).address || {};
    const n = [a.road || a.pedestrian || a.square || a.amenity || a.neighbourhood || a.suburb, a.city || a.town || a.province || a.county || a.state].filter(Boolean).join(", ");
    if (n) cache.set(k, n);
    return n;
  } catch {
    return "";
  }
}
