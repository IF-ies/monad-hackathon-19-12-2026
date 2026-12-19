// Returns ICE servers for WebRTC. TURN credentials stay server-side and are fetched per request.
const STUN = { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] };

export async function GET() {
  const servers: RTCIceServer[] = [STUN];
  const app = process.env.METERED_APP;
  const key = process.env.METERED_API_KEY;
  if (app && key) {
    try {
      const r = await fetch(`https://${app}.metered.live/api/v1/turn/credentials?apiKey=${key}`, { cache: "no-store" });
      if (r.ok) servers.push(...((await r.json()) as RTCIceServer[]));
    } catch {}
  }
  if (process.env.TURN_URLS && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL) {
    servers.push({ urls: process.env.TURN_URLS.split(","), username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  }
  return Response.json({ iceServers: servers, turn: servers.length > 1 });
}
