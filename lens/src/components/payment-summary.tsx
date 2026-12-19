"use client";
import { motion } from "framer-motion";
import { ArrowUpRight, Check, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { fmtMON, short, txUrl } from "@/lib/chain";
import { findTxHash, type Task } from "@/lib/tasks";
import { useWallet } from "@/lib/wallet";
import { ShareButtons } from "./share-buttons";
import { Button, TestnetBadge } from "./ui";

function Row({ label, value, strong, accent }: { label: string; value: string; strong?: boolean; accent?: boolean }) {
  return (
    <div className="flex items-center justify-between py-2.5">
      <span className="text-sm text-muted">{label}</span>
      <span className={`tabular ${strong ? "text-lg font-semibold" : "text-sm"} ${accent ? "text-mint" : ""}`}>{value}</span>
    </div>
  );
}

/** Final, on-chain numbers only. Everything shown here is read back from the contract. */
export function PaymentSummary({ task, hint }: { task: Task; hint?: Hex | null }) {
  const w = useWallet();
  const [hash, setHash] = useState<Hex | null>(hint ?? null);
  const [fundHash, setFundHash] = useState<Hex | null>(null);
  const me = w.address?.toLowerCase();
  const role = me === task.provider.toLowerCase() ? "provider" : me === task.requester.toLowerCase() ? "requester" : "viewer";

  useEffect(() => {
    const ev = task.status === "Completed" ? "TaskSettled" : task.status === "Cancelled" ? "TaskCancelled" : "TaskExpired";
    findTxHash(ev, task.id, task.closedBlock).then((h) => h && setHash(h)).catch(() => {});
    findTxHash("TaskCreated", task.id, task.createdBlock).then(setFundHash).catch(() => {});
  }, [task.id, task.status, task.closedBlock, task.createdBlock]);

  const completed = task.status === "Completed";
  const paid = task.providerPaid + task.feePaid;

  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-5 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(32px,env(safe-area-inset-top))]">
      <motion.div initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: "spring", damping: 14 }} className="mx-auto flex size-20 items-center justify-center rounded-full bg-mint/12">
        <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: 0.15, type: "spring" }} className="flex size-14 items-center justify-center rounded-full bg-mint">
          {completed ? <Check className="size-7 text-ink" strokeWidth={3} /> : <Undo2 className="size-6 text-ink" />}
        </motion.div>
      </motion.div>
      <div className="mt-5 text-center">
        <div className="text-2xl font-semibold">{completed ? (role === "provider" ? "You got paid" : "Payment complete") : task.status === "Cancelled" ? "Cancelled" : "Refunded"}</div>
        <div className="mt-1.5 flex items-center justify-center gap-2 text-sm text-muted">Monad <TestnetBadge /></div>
      </div>

      {completed && role === "provider" && (
        <div className="mt-6 text-center">
          <div className="text-5xl font-semibold tabular text-mint">+{fmtMON(task.providerPaid)}</div>
          <div className="text-sm text-muted">MON</div>
        </div>
      )}

      <div className="mt-6 divide-y divide-line rounded-2xl border border-line bg-panel px-4">
        {task.kind === "live" && completed && <Row label="Duration" value={`${task.usedSeconds}s / ${task.maxDuration}s`} />}
        {completed && <Row label="Total paid" value={`${fmtMON(paid)} MON`} strong />}
        {completed && <Row label="Provider (90%)" value={`${fmtMON(task.providerPaid)} MON`} accent />}
        {completed && <Row label="Fee (10%)" value={`${fmtMON(task.feePaid)} MON`} />}
        <Row label="Refunded" value={`${fmtMON(task.refunded)} MON`} />
        <Row label="Locked" value={`${fmtMON(task.budget)} MON`} />
      </div>

      <div className="mt-4 rounded-2xl border border-line bg-panel p-4">
        <div className="text-xs font-semibold uppercase tracking-wider text-muted">Transaction</div>
        {hash ? (
          <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="mt-1 flex min-h-11 items-center justify-between gap-2 font-mono text-sm text-fg transition-opacity hover:opacity-85">
            {short(hash, 10)} <ArrowUpRight className="size-4 text-mint" />
          </a>
        ) : (
          <div className="mt-2 text-sm text-muted">Confirming…</div>
        )}
        {fundHash && (
          <a href={txUrl(fundHash)} target="_blank" rel="noreferrer" className="flex min-h-11 items-center justify-between text-xs text-muted transition-opacity hover:opacity-85">
            Funding tx {short(fundHash, 6)} <ArrowUpRight className="size-3.5" />
          </a>
        )}
      </div>

      <div className="mt-auto space-y-2.5 pt-6">
        {completed && <ShareButtons task={task} role={role} />}
        {hash && (
          <a href={txUrl(hash)} target="_blank" rel="noreferrer" className="block">
            <Button variant="outline" size="lg" className="w-full">Monad Explorer <ArrowUpRight className="size-4" /></Button>
          </a>
        )}
        <Link href="/app" className="block"><Button size="lg" className="w-full">Back to Map</Button></Link>
      </div>
    </div>
  );
}
