"use client";
import { ArrowLeft, Trophy } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { Avatar } from "@/components/avatar";
import { MomentCard } from "@/components/moment-card";
import { Logo, TestnetBadge } from "@/components/ui";
import { WalletButton } from "@/components/wallet-button";
import { fmtMON, short } from "@/lib/chain";
import { useNow, useTasks } from "@/lib/hooks";
import { buildProfiles } from "@/lib/social";

export default function MomentsPage() {
  const { tasks, loading } = useTasks(8000);
  const now = useNow(15000) / 1000;
  const [tab, setTab] = useState<"feed" | "top">("feed");

  const moments = useMemo(() => tasks.filter((t) => t.status === "Completed" && t.providerPaid > 0n).sort((a, b) => b.endedAt - a.endedAt), [tasks]);
  const top = useMemo(() => [...buildProfiles(tasks).values()].filter((p) => p.provided > 0).sort((a, b) => (b.earned > a.earned ? 1 : b.earned < a.earned ? -1 : 0)).slice(0, 20), [tasks]);

  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 pb-16 pt-[max(14px,env(safe-area-inset-top))]">
      <header className="sticky top-0 z-10 -mx-4 flex items-center justify-between bg-ink/90 px-4 py-3 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <Link href="/app" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel text-muted hover:text-fg" aria-label="Back to map"><ArrowLeft className="size-4" /></Link>
          <Logo size={18} />
        </div>
        <WalletButton />
      </header>

      <div className="mt-4 flex items-end justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Moments</h1>
          <p className="mt-0.5 text-sm text-muted">Real places, seen live and paid for. Every post is settled on Monad.</p>
        </div>
        <TestnetBadge />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-panel-2 p-1 text-sm">
        {(["feed", "top"] as const).map((k) => (
          <button key={k} onClick={() => setTab(k)} className={`h-9 rounded-lg font-medium transition ${tab === k ? "bg-line-2 text-fg" : "text-muted"}`}>
            {k === "feed" ? "Latest" : "Top eyes"}
          </button>
        ))}
      </div>

      {loading && <div className="mt-10 text-center text-sm text-muted">Reading from Monad…</div>}

      {tab === "feed" ? (
        <div className="mt-4 space-y-4">
          {!loading && moments.length === 0 && <div className="rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted">No moments yet. Complete a mission to post the first one.</div>}
          {moments.map((t) => <MomentCard key={t.id.toString()} t={t} now={now} />)}
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-2xl border border-line">
          {top.length === 0 && !loading && <div className="p-8 text-center text-sm text-muted">No providers yet.</div>}
          {top.map((p, i) => (
            <Link key={p.address} href={`/u/${p.address}`} className="flex items-center gap-3 border-b border-line bg-panel px-4 py-3 last:border-0 hover:bg-panel-2">
              <span className={`w-6 text-center font-mono text-sm ${i < 3 ? "text-mint" : "text-dim"}`}>{i === 0 ? <Trophy className="mx-auto size-4" /> : i + 1}</span>
              <Avatar address={p.address} size={34} />
              <div className="min-w-0 flex-1">
                <div className="font-mono text-sm">{short(p.address)}</div>
                <div className="text-xs text-muted">{p.provided} mission{p.provided === 1 ? "" : "s"} · {p.seconds}s streamed</div>
              </div>
              <div className="text-right">
                <div className="font-semibold tabular text-mint">{fmtMON(p.earned)}</div>
                <div className="text-[11px] text-muted">MON earned</div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </main>
  );
}
