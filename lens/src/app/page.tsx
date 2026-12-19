"use client";
import { motion } from "framer-motion";
import { ArrowRight, Code2, Eye, Radio } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ConnectDialog } from "@/components/wallet-button";
import { NetworkPulse } from "@/components/network-pulse";
import { Logo, TestnetBadge } from "@/components/ui";
import { short } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";

export default function Welcome() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-6">
      <div className="pointer-events-none absolute inset-0">
        <div className="radar-ring" style={{ top: "38%", animationDelay: "0s" }} />
        <div className="radar-ring" style={{ top: "38%", animationDelay: "1s" }} />
        <div className="radar-ring" style={{ top: "38%", animationDelay: "2s" }} />
      </div>
      <header className="relative flex items-center justify-between">
        <Logo />
        <nav className="flex items-center gap-5">
          <Link href="/moments" className="text-sm text-muted hover:text-fg">Moments</Link>
          <Link href="/developers" className="flex items-center gap-1.5 text-sm text-muted hover:text-fg"><Code2 className="size-4" />Human API</Link>
        </nav>
      </header>

      <section className="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <div className="mb-5 flex items-center gap-2 text-xs text-muted">
            <span className="size-1.5 rounded-full bg-mint" /> Live on Monad <TestnetBadge />
          </div>
          <h1 className="text-[44px] font-semibold leading-[1.02] tracking-tight md:text-6xl">
            The real world,<br />
            <span className="text-mint">on demand.</span>
          </h1>
          <p className="mt-5 text-[15px] leading-relaxed text-muted">
            Pick any spot on the map. Someone nearby shows it to you live. You pay by the second — settled on-chain.
          </p>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.15 }} className="mt-10 space-y-3">
          <Link href="/app?mode=request" className="group flex h-16 items-center gap-4 rounded-2xl bg-mint px-5 text-ink transition active:scale-[0.99]">
            <Eye className="size-5" />
            <div className="flex-1">
              <div className="font-semibold">Request a View</div>
              <div className="text-xs opacity-70">See any place, live, right now</div>
            </div>
            <ArrowRight className="size-5 transition group-hover:translate-x-0.5" />
          </Link>
          <Link href="/app?mode=earn" className="group flex h-16 items-center gap-4 rounded-2xl border border-line-2 bg-panel px-5 transition hover:border-mint/50 active:scale-[0.99]">
            <Radio className="size-5 text-mint" />
            <div className="flex-1">
              <div className="font-semibold">Start Earning</div>
              <div className="text-xs text-muted">Stream your surroundings, get paid per second</div>
            </div>
            <ArrowRight className="size-5 text-muted transition group-hover:translate-x-0.5" />
          </Link>
          <NetworkPulse />
          {w.address ? (
            <div className="pt-1 text-center text-xs text-muted">Connected · <span className="font-mono">{short(w.address)}</span></div>
          ) : (
            <button onClick={() => setOpen(true)} className="h-11 w-full text-sm text-muted hover:text-fg">Connect Wallet</button>
          )}
        </motion.div>
      </section>
      <footer className="relative text-center text-[11px] text-dim">Payments in test MON on Monad Testnet · No video is recorded</footer>
      <ConnectDialog open={open} onClose={() => setOpen(false)} />
    </main>
  );
}
