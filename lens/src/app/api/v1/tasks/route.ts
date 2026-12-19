import { buildCreate, err, json, notReady, options, serializeTask, type CreateBody } from "@/lib/api";
import { distanceKm, fetchTasks } from "@/lib/tasks";

export const OPTIONS = options;

export async function POST(req: Request) {
  const nr = notReady();
  if (nr) return nr;
  let body: CreateBody;
  try { body = await req.json(); } catch { return err("Invalid JSON body"); }
  try { return json(buildCreate(body), 201); } catch (e) { return err((e as Error).message, 422); }
}

export async function GET(req: Request) {
  const nr = notReady();
  if (nr) return nr;
  const url = new URL(req.url);
  const lat = Number(url.searchParams.get("lat"));
  const lng = Number(url.searchParams.get("lng"));
  const radius = Number(url.searchParams.get("radius_km") || 50);
  const status = url.searchParams.get("status");
  const all = await fetchTasks(100);
  const now = Date.now() / 1000;
  let list = all.filter((t) => (status === "open" ? t.status === "Open" && t.acceptDeadline > now : true));
  if (url.searchParams.has("lat") && url.searchParams.has("lng")) list = list.filter((t) => distanceKm({ lat, lng }, t) <= radius);
  return json({ data: list.map((t) => serializeTask(t, url.origin)) });
}
