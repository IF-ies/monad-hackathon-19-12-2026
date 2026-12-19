"use client";
import { useEffect, useState } from "react";
import { formatEther } from "viem";
import { escrowConfigured, ESCROW_ADDRESS, addressUrl } from "@/lib/chain";
import { fetchTasks } from "@/lib/tasks";
import { Counter } from "./ui";

/** Real network totals, aggregated from the escrow contract (no made-up numbers). */
export function NetworkPulse() {
  const [s, setS] = useState<{ tasks: number; seconds: number; paid: number; live: number } | null>(null);
  useEffect(() => {
    if (!escrowConfigured) return;
    let alive = true;
    const load = () =>
      fetchTasks(200)
        .then((list) => {
          if (!alive) return;
          setS({
            tasks: list.length,
            seconds: list.reduce((a, t) => a + t.usedSeconds, 0),
            paid: list.reduce((a, t) => a + Number(formatEther(t.providerPaid + t.feePaid)), 0),
            live: list.filter((t) => t.status === "Live" || (t.kind === "live" && t.status === "Accepted")).length,
          });
        })
        .catch(() => {});
    load();
    const t = setInterval(load, 8000);
    return () => { alive = false; clearInterval(t); };
  }, []);
  if (!s) return null;
  const items = [
    { label: "Paid on-chain", value: <><Counter value={s.paid} digits={3} /> <span className="text-xs text-muted">MON</span></> },
    { label: "Seconds streamed", value: <Counter value={s.seconds} digits={0} /> },
    { label: "Tasks", value: <Counter value={s.tasks} digits={0} /> },
  ];
  return (
    <a href={addressUrl(ESCROW_ADDRESS)} target="_blank" rel="noreferrer" className="mt-8 block rounded-2xl border border-line bg-panel/70 p-4 backdrop-blur-sm transition hover:border-line-2">
      <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-muted">
        <span className="flex items-center gap-1.5">{s.live > 0 ? <span className="live-dot" /> : <span className="size-1.5 rounded-full bg-mint" />}{s.live > 0 ? `${s.live} live now` : "Network"}</span>
        <span className="normal-case tracking-normal text-dim">read from Monad ↗</span>
      </div>
      <div className="mt-2 grid grid-cols-3 gap-3">
        {items.map((i) => (
          <div key={i.label}>
            <div className="text-lg font-semibold">{i.value}</div>
            <div className="text-[11px] text-muted">{i.label}</div>
          </div>
        ))}
      </div>
    </a>
  );
}
