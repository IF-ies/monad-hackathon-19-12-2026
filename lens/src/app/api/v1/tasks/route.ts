import { ApiError, buildCreate, err, json, notReady, options, readJsonBody, serializeTask } from "@/lib/api";
import { distanceKm, fetchTasks, type Task } from "@/lib/tasks";

export const OPTIONS = options;

/** Builds an unsigned funding tx only: this route never signs, stores or spends anything server-side. */
export async function POST(req: Request) {
  const nr = notReady();
  if (nr) return nr;
  const body = await readJsonBody(req);
  if (!body) return err("Body must be a JSON object (max 8 KB)");
  try {
    return json(buildCreate(body), 201);
  } catch (e) {
    return e instanceof ApiError ? err(e.message, 422) : err("Could not build the transaction", 500);
  }
}

// One RPC read serves every list request for a few seconds, so this public endpoint can't be used to hammer the RPCs.
let listCache: { at: number; data: Promise<Task[]> } | null = null;
const LIST_TTL_MS = 5000;
function cachedTasks() {
  if (!listCache || Date.now() - listCache.at > LIST_TTL_MS) {
    const data = fetchTasks(100);
    listCache = { at: Date.now(), data };
    data.catch(() => { if (listCache?.data === data) listCache = null; });
  }
  return listCache.data;
}

const num = (v: string | null) => (v !== null && v.trim() !== "" && v.length <= 32 ? Number(v) : NaN);

export async function GET(req: Request) {
  const nr = notReady();
  if (nr) return nr;
  const url = new URL(req.url);
  const q = url.searchParams;
  const hasPoint = q.has("lat") || q.has("lng");
  const lat = num(q.get("lat")), lng = num(q.get("lng"));
  const radius = q.has("radius_km") ? num(q.get("radius_km")) : 50;
  if (hasPoint && !(Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return err("lat and lng must both be valid coordinates");
  if (!(Number.isFinite(radius) && radius > 0 && radius <= 20040)) return err("radius_km must be a number between 0 and 20040");
  const status = q.get("status");
  if (status !== null && status !== "open" && status !== "all") return err("status must be 'open' or 'all'");
  let all: Task[];
  try { all = await cachedTasks(); } catch { return err("Chain temporarily unavailable, retry shortly", 503); }
  const now = Date.now() / 1000;
  let list = all.filter((t) => (status === "open" ? t.status === "Open" && t.acceptDeadline > now : true));
  if (hasPoint) list = list.filter((t) => distanceKm({ lat, lng }, t) <= radius);
  return json({ data: list.map((t) => serializeTask(t, url.origin)) }, 200, "public, max-age=5");
}
