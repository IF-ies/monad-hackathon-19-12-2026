"use client";
import { motion } from "framer-motion";
import { ArrowRight, Code2, Eye, Radio, Wallet } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { ConnectDialog } from "@/components/wallet-button";
import { NetworkPulse } from "@/components/network-pulse";
import { Button, Logo, TestnetBadge } from "@/components/ui";
import { short } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";

export default function Welcome() {
  const w = useWallet();
  const [open, setOpen] = useState(false);
  return (
    <main className="relative flex min-h-dvh flex-col overflow-hidden px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-5">
      <div className="pointer-events-none absolute inset-0">
        <div className="radar-ring" style={{ top: "38%", animationDelay: "0s" }} />
        <div className="radar-ring" style={{ top: "38%", animationDelay: "1s" }} />
        <div className="radar-ring" style={{ top: "38%", animationDelay: "2s" }} />
      </div>
      <header className="relative flex items-center justify-between">
        <Logo />
        <nav className="flex items-center gap-2">
          <Link href="/moments" className="inline-flex h-11 items-center rounded-xl border border-line-2 bg-panel/90 px-3.5 text-sm font-medium text-fg transition-opacity hover:opacity-90">Moments</Link>
          <Link href="/developers" className="inline-flex h-11 items-center gap-1.5 rounded-xl border border-line-2 bg-panel/90 px-3.5 text-sm font-medium text-fg transition-opacity hover:opacity-90"><Code2 className="size-4 text-mint" />API</Link>
        </nav>
      </header>

      <section className="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-center">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}>
          <div className="mb-4 flex items-center gap-2 text-xs font-medium text-muted">
            <span className="size-2 rounded-full bg-mint" /> Live on Monad <TestnetBadge />
          </div>
          <h1 className="text-[44px] font-semibold leading-[1.04] tracking-tight md:text-6xl">
            The real world,<br />
            <span className="text-mint">on demand.</span>
          </h1>
          <p className="mt-3 text-base text-muted">
            Live local views.
          </p>
        </motion.div>

        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6, delay: 0.15 }} className="mt-8 space-y-3">
          <Link href="/app?mode=request" className="group flex min-h-15 items-center gap-4 rounded-2xl bg-mint px-5 py-3 text-ink transition-[transform,opacity] hover:opacity-90 active:scale-[0.99]">
            <Eye className="size-5 shrink-0" />
            <div className="flex-1">
              <div className="font-semibold">Request a View</div>
              <div className="text-xs font-medium opacity-80">Pick any spot</div>
            </div>
            <ArrowRight className="size-5 transition-transform group-hover:translate-x-0.5" />
          </Link>
          <Link href="/app?mode=earn" className="group flex min-h-15 items-center gap-4 rounded-2xl border border-line-2 bg-panel px-5 py-3 text-fg transition-[transform,opacity] hover:opacity-90 active:scale-[0.99]">
            <Radio className="size-5 shrink-0 text-mint" />
            <div className="flex-1">
              <div className="font-semibold">Start Earning</div>
              <div className="text-xs text-muted">Paid per second</div>
            </div>
            <ArrowRight className="size-5 text-muted transition-transform group-hover:translate-x-0.5" />
          </Link>
          <NetworkPulse />
          {w.address ? (
            <div className="pt-1 text-center text-xs text-muted">Connected · <span className="font-mono text-fg">{short(w.address)}</span></div>
          ) : (
            <Button variant="outline" className="w-full" onClick={() => setOpen(true)}>
              <Wallet className="size-4 text-mint" />Connect Wallet
            </Button>
          )}
        </motion.div>
      </section>
      <footer className="relative text-center text-xs text-muted">Testnet MON · No video stored</footer>
      <ConnectDialog open={open} onClose={() => setOpen(false)} />
    </main>
  );
}
