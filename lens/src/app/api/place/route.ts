import { placeName } from "@/lib/place";

const coord = (v: string | null, max: number) => {
  if (v === null || !/^-?\d{1,3}(\.\d{1,10})?$/.test(v)) return null;
  const n = Number(v);
  return Math.abs(n) <= max ? n : null;
};

export async function GET(req: Request) {
  const u = new URL(req.url);
  const lat = coord(u.searchParams.get("lat"), 90), lng = coord(u.searchParams.get("lng"), 180);
  if (lat === null || lng === null) return Response.json({ name: "" }, { status: 400, headers: { "Cache-Control": "no-store" } });
  const name = await placeName(lat, lng);
  return Response.json({ name }, { headers: { "Cache-Control": name ? "public, s-maxage=86400, max-age=86400" : "no-store" } });
}
