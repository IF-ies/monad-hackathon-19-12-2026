"use client";
import { Check, Link2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { formatEther } from "viem";
import type { Task } from "@/lib/tasks";

const noop = () => () => {};

/** Share a completed moment: X post with an auto-generated card, or copy the link. */
export function ShareButtons({ task, role }: { task: Task; role?: "provider" | "requester" | "viewer" }) {
  const [copied, setCopied] = useState(false);
  // Origin only exists in the browser; reading it via an external store keeps server and first client render identical (no hydration mismatch).
  const origin = useSyncExternalStore(noop, () => window.location.origin, () => "");
  const url = `${origin}/m/${task.id}`;
  const paid = Number(formatEther(task.providerPaid + task.feePaid)).toFixed(4);
  const earned = Number(formatEther(task.providerPaid)).toFixed(4);
  const text =
    role === "provider"
      ? `I just got paid ${earned} MON to show someone the real world, live, by the second. Settled on @monad.`
      : task.kind === "live"
        ? `I just watched a real place live for ${task.usedSeconds}s and paid ${paid} MON by the second. Settled on @monad.`
        : `I just paid ${paid} MON for a real-world photo, verified on @monad.`;
  const intent = `https://x.com/intent/post?text=${encodeURIComponent(text + "\n\nLENS — The real world, on demand.")}&url=${encodeURIComponent(url)}`;

  return (
    <div className="grid grid-cols-[1fr_auto] gap-2">
      <a href={intent} target="_blank" rel="noreferrer" className="flex h-12 items-center justify-center gap-2 rounded-xl bg-fg font-medium text-ink transition hover:brightness-90 active:scale-[0.98]">
        <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden><path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" /></svg>
        Share on X
      </a>
      <button onClick={() => { navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1400); }} className="flex size-12 items-center justify-center rounded-xl border border-line-2 text-fg hover:bg-panel-2" aria-label="Copy link">
        {copied ? <Check className="size-4 text-mint" /> : <Link2 className="size-4" />}
      </button>
    </div>
  );
}
