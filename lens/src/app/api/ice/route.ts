// Returns ICE servers for WebRTC. The Metered API key never leaves the server; only the TURN
// username/credential pairs (which a browser must have to use TURN) are returned.
const STUN = { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] };
const NO_STORE = { "Cache-Control": "no-store" };

let cached: { at: number; servers: RTCIceServer[] } | null = null;
const TTL_MS = 60_000;

const isIceServer = (s: unknown): s is RTCIceServer => {
  if (!s || typeof s !== "object") return false;
  const { urls, username, credential } = s as Record<string, unknown>;
  const urlOk = (u: unknown) => typeof u === "string" && /^(stun|turns?):/i.test(u) && u.length < 300;
  return (urlOk(urls) || (Array.isArray(urls) && urls.length > 0 && urls.length <= 10 && urls.every(urlOk))) &&
    (username === undefined || typeof username === "string") && (credential === undefined || typeof credential === "string");
};

async function metered(): Promise<RTCIceServer[]> {
  const app = process.env.METERED_APP;
  const key = process.env.METERED_API_KEY;
  if (!app || !key || !/^[a-z0-9-]+$/i.test(app)) return [];
  if (cached && Date.now() - cached.at < TTL_MS) return cached.servers;
  try {
    const r = await fetch(`https://${app}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(key)}`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
    if (!r.ok) return cached?.servers ?? [];
    const list: unknown = await r.json();
    const servers = Array.isArray(list) ? list.filter(isIceServer).slice(0, 10) : [];
    cached = { at: Date.now(), servers };
    return servers;
  } catch {
    return cached?.servers ?? [];
  }
}

export async function GET(req: Request) {
  // Only our own pages need TURN credentials: refuse cross-site browser requests (stops other sites from
  // silently using our TURN quota from their visitors' browsers; non-browser clients can't be stopped here).
  if (req.headers.get("sec-fetch-site") === "cross-site") return Response.json({ error: "forbidden" }, { status: 403, headers: NO_STORE });
  const servers: RTCIceServer[] = [STUN, ...(await metered())];
  if (process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    servers.push({ urls: process.env.TURN_URLS.split(","), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  }
  return Response.json({ iceServers: servers, turn: servers.length > 1 }, { headers: NO_STORE });
}
