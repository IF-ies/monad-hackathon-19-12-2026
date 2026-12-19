// Bounded cache: a Map keeps insertion order, so the first key is the least recently used.
const MAX_ENTRIES = 5000;
const cache = new Map<string, string>();
// Nominatim's usage policy is max ~1 request/second per app. Upstream calls are serialized with a gap;
// when too many are already waiting we answer "" (callers fall back to coordinates), so random-coordinate
// spam can neither pile up memory nor get our server IP banned.
const MIN_GAP_MS = 1000;
const MAX_WAITING = 10;
let chain: Promise<unknown> = Promise.resolve();
let waiting = 0;
const pending = new Map<string, Promise<string>>();

function remember(k: string, v: string) {
  cache.delete(k);
  cache.set(k, v);
  if (cache.size > MAX_ENTRIES) cache.delete(cache.keys().next().value!);
}

/** Server-side reverse geocode (cached, rounded to ~100 m). Returns "" when unknown or throttled. */
export async function placeName(lat: number, lng: number): Promise<string> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return "";
  const k = `${lat.toFixed(3)},${lng.toFixed(3)}`;
  const hit = cache.get(k);
  if (hit !== undefined) {
    remember(k, hit);
    return hit;
  }
  const p = pending.get(k);
  if (p) return p;
  if (waiting >= MAX_WAITING) return "";
  waiting++;
  const job = chain
    .then(() => lookup(k, lat, lng))
    .finally(() => {
      waiting--;
      pending.delete(k);
    });
  chain = job.then(() => new Promise((r) => setTimeout(r, MIN_GAP_MS)));
  pending.set(k, job);
  return job;
}

async function lookup(k: string, lat: number, lng: number): Promise<string> {
  try {
    // URL is built only from two validated numbers: the caller cannot influence host or path (no SSRF).
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat.toFixed(3)}&lon=${lng.toFixed(3)}&zoom=16`, {
      headers: { "User-Agent": "LENS-hackathon-app/1.0", "Accept-Language": "en" },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(4000),
    });
    if (!r.ok) return "";
    const a = ((await r.json()) as { address?: Record<string, unknown> }).address || {};
    const pick = (...keys: string[]) => keys.map((x) => a[x]).find((v): v is string => typeof v === "string" && v.length > 0);
    const n = [pick("road", "pedestrian", "square", "amenity", "neighbourhood", "suburb"), pick("city", "town", "province", "county", "state")]
      .filter(Boolean)
      .join(", ")
      .slice(0, 120);
    remember(k, n); // cache empty answers too, so the same empty spot isn't re-queried
    return n;
  } catch {
    return "";
  }
}
