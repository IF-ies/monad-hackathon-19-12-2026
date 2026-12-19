"use client";
import { ArrowLeft, ArrowUpRight, Eye } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { MomentCard } from "@/components/moment-card";
import { ShareButtons } from "@/components/share-buttons";
import { ErrorNote, Logo } from "@/components/ui";
import { short, txUrl } from "@/lib/chain";
import { useNow, useTask } from "@/lib/hooks";
import { findTxHash } from "@/lib/tasks";

export default function MomentView({ id }: { id: string }) {
  const valid = /^\d+$/.test(id);
  const { task, error } = useTask(valid ? BigInt(id) : null, 10000);
  const now = useNow(15000) / 1000;
  const [tx, setTx] = useState<Hex | null>(null);
  useEffect(() => {
    if (task?.status === "Completed") findTxHash("TaskSettled", task.id, task.closedBlock).then(setTx).catch(() => {});
  }, [task?.id, task?.status, task?.closedBlock]);  

  return (
    <main className="mx-auto min-h-dvh w-full max-w-xl px-4 pb-16 pt-[max(14px,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between py-3">
        <div className="flex items-center gap-3">
          <Link href="/moments" className="flex size-9 items-center justify-center rounded-xl border border-line bg-panel text-muted hover:text-fg" aria-label="All moments"><ArrowLeft className="size-4" /></Link>
          <Logo size={18} />
        </div>
        <Link href="/moments" className="text-sm text-muted hover:text-fg">All moments</Link>
      </header>
      {!valid || error ? <div className="mt-8"><ErrorNote>Moment not found.</ErrorNote></div> : null}
      {task && task.status !== "Completed" && <div className="mt-8 rounded-2xl border border-line bg-panel p-6 text-center text-sm text-muted">This mission is {task.status.toLowerCase()} — it becomes a moment once it settles.</div>}
      {task && task.status === "Completed" && (
        <div className="mt-4 space-y-4">
          <MomentCard t={task} now={now} />
          <div className="rounded-2xl border border-line bg-panel p-4">
            <div className="text-xs uppercase tracking-wider text-muted">Proof of payment</div>
            {tx ? (
              <a href={txUrl(tx)} target="_blank" rel="noreferrer" className="mt-2 flex items-center justify-between font-mono text-sm hover:text-mint">{short(tx, 10)} <ArrowUpRight className="size-4" /></a>
            ) : (
              <div className="mt-2 text-sm text-muted">Looking up on Monad…</div>
            )}
          </div>
          <ShareButtons task={task} />
          <Link href="/app?mode=request" className="flex h-12 items-center justify-center gap-2 rounded-xl bg-mint font-medium text-ink"><Eye className="size-4" />Request your own view</Link>
        </div>
      )}
    </main>
  );
}
