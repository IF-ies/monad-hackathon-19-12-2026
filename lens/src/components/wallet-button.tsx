"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, ExternalLink, LogOut, Smartphone, Wallet, X } from "lucide-react";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { addressUrl, fmtMON, short } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";
import { Button, ErrorNote, TestnetBadge } from "./ui";

export function ConnectDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const w = useWallet();
  useEffect(() => {
    if (w.address && open) onClose();
  }, [w.address, open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[1000] flex items-end md:items-center justify-center bg-black/60 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div
            initial={{ y: 40 }}
            animate={{ y: 0 }}
            exit={{ y: 40 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:w-[400px] rounded-t-3xl md:rounded-3xl border border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between">
              <div className="text-lg font-semibold">Connect wallet</div>
              <button onClick={onClose} className="text-muted hover:text-fg"><X className="size-5" /></button>
            </div>
            <p className="mt-1 text-sm text-muted">Payments settle on Monad Testnet with test MON.</p>
            <div className="mt-5 space-y-2.5">
              <button onClick={w.connectInjected} disabled={!w.hasInjected || w.connecting} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-panel-2 p-4 text-left transition hover:border-line-2 disabled:opacity-40">
                <Wallet className="size-5 text-mint" />
                <div className="flex-1">
                  <div className="font-medium">Browser wallet</div>
                  <div className="text-xs text-muted">{w.hasInjected ? "MetaMask, Rabby, Phantom…" : "No extension detected"}</div>
                </div>
              </button>
              <button onClick={w.connectLens} className="flex w-full items-center gap-3 rounded-2xl border border-line bg-panel-2 p-4 text-left transition hover:border-line-2">
                <Smartphone className="size-5 text-mint" />
                <div className="flex-1">
                  <div className="font-medium">LENS Wallet</div>
                  <div className="text-xs text-muted">Instant wallet in this browser. Best for phones. Testnet only.</div>
                </div>
              </button>
            </div>
            <div className="mt-3"><ErrorNote>{w.error}</ErrorNote></div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function WalletButton() {
  const w = useWallet();
  const [connect, setConnect] = useState(false);
  const [menu, setMenu] = useState(false);
  const [qr, setQr] = useState<string>();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (menu && w.address) QRCode.toDataURL(w.address, { margin: 1, width: 180, color: { dark: "#08090a", light: "#eceef0" } }).then(setQr);
  }, [menu, w.address]);

  if (!w.address)
    return (
      <>
        <Button size="sm" onClick={() => setConnect(true)}><Wallet className="size-4" />Connect</Button>
        <ConnectDialog open={connect} onClose={() => setConnect(false)} />
      </>
    );

  return (
    <div className="relative">
      <button onClick={() => setMenu((m) => !m)} className="flex h-9 items-center gap-2 rounded-xl border border-line bg-panel/95 px-3 text-sm backdrop-blur-md hover:border-line-2">
        <span className="size-2 rounded-full bg-mint" />
        <span className="tabular font-medium">{fmtMON(w.balance, 3)}</span>
        <span className="text-muted">MON</span>
      </button>
      <AnimatePresence>
        {menu && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="absolute right-0 top-11 z-[900] w-[280px] rounded-2xl border border-line bg-panel p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted">{w.mode === "lens" ? "LENS Wallet" : "Browser wallet"}</span>
              <TestnetBadge />
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="font-mono text-sm">{short(w.address, 6)}</span>
              <div className="flex gap-1">
                <button className="rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-fg" onClick={() => { navigator.clipboard.writeText(w.address!); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
                  {copied ? <Check className="size-4 text-mint" /> : <Copy className="size-4" />}
                </button>
                <a className="rounded-lg p-1.5 text-muted hover:bg-panel-2 hover:text-fg" href={addressUrl(w.address)} target="_blank" rel="noreferrer"><ExternalLink className="size-4" /></a>
              </div>
            </div>
            <div className="mt-1 text-2xl font-semibold tabular">{fmtMON(w.balance, 4)} <span className="text-sm text-muted">MON</span></div>
            {w.mode === "lens" && qr && (
              <div className="mt-3 rounded-xl bg-panel-2 p-3 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr} alt="Wallet address QR" className="mx-auto size-36 rounded-lg" />
                <div className="mt-2 text-xs text-muted">Send test MON here to fund this wallet.</div>
              </div>
            )}
            <a href="https://faucet.monad.xyz" target="_blank" rel="noreferrer" className="mt-3 block text-center text-xs text-mint hover:underline">Get test MON from faucet</a>
            <button onClick={() => { w.disconnect(); setMenu(false); }} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-panel-2 py-2 text-sm text-muted hover:text-fg"><LogOut className="size-4" />Disconnect</button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
