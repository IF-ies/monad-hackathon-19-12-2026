"use client";
import { ArrowLeft, ArrowUpRight, Camera, Video } from "lucide-react";
import Link from "next/link";
import { useMemo } from "react";
import { Logo, Stat, TestnetBadge } from "@/components/ui";
import { WalletButton } from "@/components/wallet-button";
import { fmtMON } from "@/lib/chain";
import { useTasks } from "@/lib/hooks";
import { useWallet } from "@/lib/wallet";

export default function HistoryPage() {
  const w = useWallet();
  const { tasks, loading } = useTasks(5000);
  const me = w.address?.toLowerCase();

  const rows = useMemo(() => (me ? tasks.filter((t) => t.requester.toLowerCase() === me || t.provider.toLowerCase() === me) : []), [tasks, me]);
  const earned = rows.filter((t) => t.provider.toLowerCase() === me).reduce((s, t) => s + t.providerPaid, 0n);
  const spent = rows.filter((t) => t.requester.toLowerCase() === me).reduce((s, t) => s + t.providerPaid + t.feePaid, 0n);
  const refunded = rows.filter((t) => t.requester.toLowerCase() === me).reduce((s, t) => s + t.refunded, 0n);
  const seconds = rows.filter((t) => t.provider.toLowerCase() === me).reduce((s, t) => s + t.usedSeconds, 0);

  return (
    <main className="mx-auto min-h-dvh w-full max-w-3xl px-5 pb-10 pt-[max(16px,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link href="/app" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel text-muted hover:text-fg"><ArrowLeft className="size-4" /></Link>
          <Logo size={18} />
        </div>
        <WalletButton />
      </header>
      <div className="mt-8 flex items-center gap-2"><h1 className="text-2xl font-semibold">History & Earnings</h1><TestnetBadge /></div>
      <p className="mt-1 text-sm text-muted">Read directly from the LENS escrow contract on Monad.</p>

      {!w.address ? (
        <div className="mt-8 rounded-2xl border border-dashed border-line p-8 text-center text-muted">Connect a wallet to see your history.</div>
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-4 rounded-2xl border border-line bg-panel p-5 md:grid-cols-4">
            <Stat label="Earned" value={fmtMON(earned)} sub="MON as provider" accent />
            <Stat label="Streamed" value={`${seconds}s`} sub="paid seconds" />
            <Stat label="Spent" value={fmtMON(spent)} sub="MON as requester" />
            <Stat label="Refunded" value={fmtMON(refunded)} sub="MON unused budget" />
          </div>
          <div className="mt-6 overflow-hidden rounded-2xl border border-line">
            {loading && <div className="p-6 text-center text-sm text-muted">Loading from Monad…</div>}
            {!loading && rows.length === 0 && <div className="p-8 text-center text-sm text-muted">No tasks yet.</div>}
            {rows.map((t) => {
              const asProvider = t.provider.toLowerCase() === me;
              const amount = asProvider ? t.providerPaid : t.providerPaid + t.feePaid;
              return (
                <Link key={t.id.toString()} href={`/task/${t.id}`} className="flex items-center gap-3 border-b border-line bg-panel px-4 py-3.5 last:border-0 hover:bg-panel-2">
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-panel-2">{t.kind === "live" ? <Video className="size-4 text-mint" /> : <Camera className="size-4" />}</div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm">{t.description}</div>
                    <div className="text-xs text-muted">
                      #{t.id.toString()} · {asProvider ? "Provided" : "Requested"} · {t.status}
                      {t.kind === "live" && t.status === "Completed" ? ` · ${t.usedSeconds}s` : ""} · {new Date(t.createdAt * 1000).toLocaleString()}
                    </div>
                  </div>
                  <div className={`text-right text-sm tabular ${asProvider && amount > 0n ? "text-mint" : ""}`}>
                    {t.status === "Completed" ? `${asProvider ? "+" : "−"}${fmtMON(amount)}` : t.status === "Open" || t.status === "Accepted" || t.status === "Live" ? `${fmtMON(t.budget)} locked` : `${fmtMON(t.refunded)} refunded`}
                  </div>
                  <ArrowUpRight className="size-4 text-dim" />
                </Link>
              );
            })}
          </div>
        </>
      )}
    </main>
  );
}
