"use client";
import { BadgeCheck, Camera, MapPin, Video } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { fmtMON, short } from "@/lib/chain";
import { timeAgo, usePlaceName } from "@/lib/social";
import { fetchPhoto, type Task } from "@/lib/tasks";
import { Avatar } from "./avatar";

/** One completed, paid, on-chain-verified moment. Everything shown is read from the contract. */
export function MomentCard({ t, now }: { t: Task; now: number }) {
  const place = usePlaceName(t.lat, t.lng);
  const [photo, setPhoto] = useState<string | null>(null);
  useEffect(() => {
    if (t.kind === "photo" && t.photoBlock) fetchPhoto(t).then((p) => p && setPhoto(p.dataUrl)).catch(() => {});
  }, [t]);
  const paid = t.providerPaid + t.feePaid;

  return (
    <article className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="flex items-center gap-3 px-4 pt-4">
        <Link href={`/u/${t.provider}`}><Avatar address={t.provider} /></Link>
        <div className="min-w-0 flex-1">
          <Link href={`/u/${t.provider}`} className="font-mono text-sm hover:text-mint">{short(t.provider)}</Link>
          <div className="flex items-center gap-1 truncate text-xs text-muted">
            <MapPin className="size-3 shrink-0" />
            <span className="truncate">{place || `${t.lat.toFixed(3)}, ${t.lng.toFixed(3)}`}</span>
            <span>· {timeAgo(t.endedAt, now)}</span>
          </div>
        </div>
        <span className="flex items-center gap-1 rounded-lg bg-panel-2 px-2 py-1 text-[11px] text-muted">
          {t.kind === "live" ? <Video className="size-3.5 text-mint" /> : <Camera className="size-3.5" />}
          {t.kind === "live" ? `${t.usedSeconds}s live` : "Photo"}
        </span>
      </div>

      <Link href={`/m/${t.id}`} className="block">
        <p className="px-4 pt-3 text-[15px] leading-snug">“{t.description}”</p>
        {t.kind === "photo" && (
          <div className="mt-3 aspect-[4/3] bg-ink">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {photo && <img src={photo} alt={t.description} className="h-full w-full object-cover" />}
          </div>
        )}
        {t.kind === "live" && (
          <div className="mx-4 mt-3 flex items-center gap-3 rounded-xl border border-line bg-ink/60 px-3 py-2.5">
            <div className="flex h-6 flex-1 items-end gap-[3px]" aria-hidden>
              {Array.from({ length: 30 }).map((_, i) => (
                <span key={i} className={`flex-1 rounded-sm ${i < Math.round((t.usedSeconds / t.maxDuration) * 30) ? "bg-mint" : "bg-line"}`} style={{ height: `${35 + ((i * 37) % 65)}%` }} />
              ))}
            </div>
            <span className="font-mono text-xs text-muted tabular">{t.usedSeconds}/{t.maxDuration}s</span>
          </div>
        )}
      </Link>

      <div className="flex items-center justify-between px-4 py-3">
        <div className="text-sm">
          <span className="font-semibold tabular">{fmtMON(paid)}</span> <span className="text-muted">MON paid</span>
          <span className="text-dim"> · </span>
          <span className="tabular text-mint">{fmtMON(t.providerPaid)}</span> <span className="text-muted">earned</span>
        </div>
        <Link href={`/m/${t.id}`} className="flex items-center gap-1 text-xs text-mint hover:underline">
          <BadgeCheck className="size-3.5" />Verified
        </Link>
      </div>
    </article>
  );
}
