"use client";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo } from "react";
import { Avatar } from "@/components/avatar";
import { MomentCard } from "@/components/moment-card";
import { ErrorNote, Logo, Stat, TestnetBadge } from "@/components/ui";
import { WalletButton } from "@/components/wallet-button";
import { addressUrl, fmtMON, short } from "@/lib/chain";
import { useNow, useTasks } from "@/lib/hooks";
import { buildProfiles } from "@/lib/social";
import { useWallet } from "@/lib/wallet";

export default function ProfilePage() {
  const { address } = useParams<{ address: string }>();
  const valid = /^0x[0-9a-fA-F]{40}$/.test(address);
  const w = useWallet();
  const { tasks, loading } = useTasks(8000);
  const now = useNow(15000) / 1000;
  const me = address.toLowerCase();

  const profile = useMemo(() => buildProfiles(tasks).get(me), [tasks, me]);
  const moments = useMemo(
    () => tasks.filter((t) => t.status === "Completed" && t.providerPaid > 0n && (t.provider.toLowerCase() === me || t.requester.toLowerCase() === me)).sort((a, b) => b.endedAt - a.endedAt),
    [tasks, me]
  );
  const isMe = w.address?.toLowerCase() === me;

  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 pb-16 pt-[max(14px,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between py-3">
        <div className="flex items-center gap-3">
          <Link href="/moments" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel text-muted hover:text-fg" aria-label="Back to moments"><ArrowLeft className="size-4" /></Link>
          <Logo size={18} />
        </div>
        <WalletButton />
      </header>

      {!valid ? (
        <div className="mt-8"><ErrorNote>Not a valid wallet address.</ErrorNote></div>
      ) : (
        <>
          <section className="mt-4 flex items-center gap-4">
            <Avatar address={address} size={64} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-mono text-lg">{short(address, 6)}</h1>
                {isMe && <span className="rounded-md bg-mint/15 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-mint">You</span>}
              </div>
              <a href={addressUrl(address)} target="_blank" rel="noreferrer" className="mt-0.5 flex items-center gap-1 text-xs text-muted hover:text-mint">View on Monad Explorer <ArrowUpRight className="size-3.5" /></a>
            </div>
          </section>

          <section className="mt-6 grid grid-cols-2 gap-4 rounded-2xl border border-line bg-panel p-5">
            <Stat label="Earned" value={fmtMON(profile?.earned ?? 0n)} sub="MON as provider" accent />
            <Stat label="Streamed" value={`${profile?.seconds ?? 0}s`} sub={`${profile?.provided ?? 0} missions`} />
            <Stat label="Spent" value={fmtMON(profile?.spent ?? 0n)} sub="MON as requester" />
            <Stat label="Requests" value={profile?.requested ?? 0} sub="completed" />
          </section>

          <div className="mt-8 flex items-center justify-between">
            <h2 className="font-semibold">Moments</h2>
            <TestnetBadge />
          </div>
          <div className="mt-3 space-y-4">
            {loading && <div className="py-8 text-center text-sm text-muted">Reading from Monad…</div>}
            {!loading && moments.length === 0 && <div className="rounded-2xl border border-dashed border-line p-8 text-center text-sm text-muted">No moments yet.</div>}
            {moments.map((t) => <MomentCard key={t.id.toString()} t={t} now={now} />)}
          </div>
        </>
      )}
    </main>
  );
}
