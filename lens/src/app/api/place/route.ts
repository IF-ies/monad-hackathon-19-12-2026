import { placeName } from "@/lib/place";

export async function GET(req: Request) {
  const u = new URL(req.url);
  const lat = Number(u.searchParams.get("lat")), lng = Number(u.searchParams.get("lng"));
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return Response.json({ name: "" }, { status: 400 });
  const name = await placeName(lat, lng);
  return Response.json({ name }, { headers: { "Cache-Control": name ? "public, s-maxage=86400, max-age=86400" : "no-store" } });
}
