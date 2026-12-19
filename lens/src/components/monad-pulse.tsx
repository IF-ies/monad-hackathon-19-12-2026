"use client";
import { Zap } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatEther } from "viem";
import { publicClient, txUrl } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";

/** Live proof of why this runs on Monad: block cadence, signed receipts (free), and the last real tx's confirm time + fee. */
export function MonadPulse({ receipts, className = "" }: { receipts: number; className?: string }) {
  const { lastTx } = useWallet();
  const [block, setBlock] = useState<bigint | null>(null);
  const [blockMs, setBlockMs] = useState<number | null>(null);
  const first = useRef<{ n: bigint; t: number } | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const n = await publicClient.getBlockNumber({ cacheTime: 0 });
        if (!alive) return;
        const now = performance.now();
        if (!first.current) first.current = { n, t: now };
        else if (n > first.current.n) setBlockMs((now - first.current.t) / Number(n - first.current.n)); // averaged since mount
        setBlock(n);
      } catch {}
    };
    tick();
    const t = setInterval(tick, 2500);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const fee = lastTx ? Number(formatEther(lastTx.fee)) : null;
  return (
    <div className={`rounded-xl border border-line bg-ink/60 px-3 py-2 text-[11px] ${className}`}>
      <div className="mb-1 flex items-center gap-1.5 uppercase tracking-wider text-muted">
        <Zap className="size-3 text-mint" />Monad live
        {block !== null && <span className="ml-auto font-mono normal-case tracking-normal text-dim">#{block.toLocaleString("en-US")}</span>}
      </div>
      <div className="grid grid-cols-3 gap-2 tabular">
        <div><div className="font-mono text-[13px] text-fg">{blockMs ? `${(blockMs / 1000).toFixed(2)}s` : "—"}</div><div className="text-dim">per block</div></div>
        <div><div className="font-mono text-[13px] text-fg">{receipts}</div><div className="text-dim">receipts · 0 gas</div></div>
        <div>
          {lastTx ? (
            <a href={txUrl(lastTx.hash)} target="_blank" rel="noreferrer" className="block hover:text-mint">
              <div className="font-mono text-[13px] text-mint">{(lastTx.ms / 1000).toFixed(2)}s</div>
              <div className="text-dim">confirmed · {fee! < 0.0001 ? fee!.toExponential(1) : fee!.toFixed(4)} MON</div>
            </a>
          ) : (
            <><div className="font-mono text-[13px] text-fg">—</div><div className="text-dim">last tx confirm</div></>
          )}
        </div>
      </div>
    </div>
  );
}
