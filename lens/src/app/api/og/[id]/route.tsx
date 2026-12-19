import { ImageResponse } from "next/og";
import { formatEther } from "viem";
import { parseId } from "@/lib/api";
import { placeName as place } from "@/lib/place";
import { fetchPhoto, fetchTask } from "@/lib/tasks";

/** Social card for a moment, built from on-chain data. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const id = parseId((await ctx.params).id);
  if (id === null) return new Response("bad id", { status: 400 });
  const t = await fetchTask(id).catch(() => null);
  if (!t) return new Response("not found", { status: 404 });
  const [where, photo] = await Promise.all([place(t.lat, t.lng), t.kind === "photo" ? fetchPhoto(t).catch(() => null) : null]);
  const paid = Number(formatEther(t.providerPaid + t.feePaid)).toFixed(4);
  const earned = Number(formatEther(t.providerPaid)).toFixed(4);
  const done = t.status === "Completed";
  const mint = "#5cffb1";
  // On-chain text is already capped (280 bytes), but keep the layout work bounded regardless.
  const text = t.description.length > 200 ? `${t.description.slice(0, 199)}…` : t.description;

  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#08090a", color: "#eceef0", fontFamily: "sans-serif", padding: 64 }}>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, justifyContent: "space-between" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div style={{ width: 40, height: 40, borderRadius: 40, border: `5px solid ${mint}`, display: "flex", alignItems: "center", justifyContent: "center" }}>
              <div style={{ width: 16, height: 16, borderRadius: 16, background: mint }} />
            </div>
            <div style={{ fontSize: 30, letterSpacing: 8, fontWeight: 700 }}>LENS</div>
            <div style={{ marginLeft: 18, fontSize: 20, color: "#ffc65c", border: "2px solid #6b5326", borderRadius: 8, padding: "4px 10px" }}>TESTNET MON</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 26, color: "#8b919a" }}>{where || `${t.lat.toFixed(3)}, ${t.lng.toFixed(3)}`}</div>
            <div style={{ fontSize: photo ? 50 : 60, fontWeight: 700, lineHeight: 1.1, marginTop: 12, maxWidth: photo ? 620 : 1040 }}>{`“${text}”`}</div>
          </div>
          <div style={{ display: "flex", gap: 48 }}>
            {t.kind === "live" && (
              <div style={{ display: "flex", flexDirection: "column" }}>
                <div style={{ fontSize: 22, color: "#8b919a" }}>Watched live</div>
                <div style={{ fontSize: 46, fontWeight: 700 }}>{`${t.usedSeconds}s`}</div>
              </div>
            )}
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: 22, color: "#8b919a" }}>Paid by the second</div>
              <div style={{ fontSize: 46, fontWeight: 700 }}>{`${done ? paid : "—"} MON`}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: 22, color: "#8b919a" }}>Provider earned</div>
              <div style={{ fontSize: 46, fontWeight: 700, color: mint }}>{`${done ? earned : "—"} MON`}</div>
            </div>
          </div>
          <div style={{ fontSize: 24, color: mint }}>Settled on Monad · The real world, on demand.</div>
        </div>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo.dataUrl} alt="" width={380} height={500} style={{ objectFit: "cover", borderRadius: 24, marginLeft: 32, alignSelf: "center" }} />
        )}
      </div>
    ),
    { width: 1200, height: 630, headers: { "Cache-Control": "public, max-age=300, s-maxage=300" } }
  );
}
