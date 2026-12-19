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
        <motion.div className="fixed inset-0 z-[1000] flex items-end md:items-center justify-center bg-black/65 backdrop-blur-sm" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div
            initial={{ y: 40 }}
            animate={{ y: 0 }}
            exit={{ y: 40 }}
            onClick={(e) => e.stopPropagation()}
            className="w-full md:w-[400px] rounded-t-3xl md:rounded-3xl border border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))]"
          >
            <div className="flex items-center justify-between">
              <div>
                <div className="text-lg font-semibold">Connect Wallet</div>
                <p className="text-xs text-muted">Monad Testnet</p>
              </div>
              <button onClick={onClose} aria-label="Close" className="flex size-11 items-center justify-center rounded-xl border border-line-2 bg-panel-2 text-fg transition-opacity hover:opacity-85">
                <X className="size-5" />
              </button>
            </div>
            <div className="mt-5 space-y-2.5">
              <button
                onClick={w.connectInjected}
                disabled={!w.hasInjected || w.connecting}
                className="flex min-h-16 w-full items-center gap-3.5 rounded-2xl border border-line-2 bg-panel-2 p-4 text-left transition-[transform,opacity] hover:opacity-90 active:scale-[0.99] disabled:opacity-40"
              >
                <Wallet className="size-5 shrink-0 text-mint" />
                <div className="flex-1">
                  <div className="font-semibold">Browser Wallet</div>
                  <div className="text-xs text-muted">{w.hasInjected ? "Extension wallet" : "Not installed"}</div>
                </div>
              </button>
              <button
                onClick={w.connectLens}
                className="flex min-h-16 w-full items-center gap-3.5 rounded-2xl border border-line-2 bg-panel-2 p-4 text-left transition-[transform,opacity] hover:opacity-90 active:scale-[0.99]"
              >
                <Smartphone className="size-5 shrink-0 text-mint" />
                <div className="flex-1">
                  <div className="font-semibold">LENS Wallet</div>
                  <div className="text-xs text-muted">In-browser · Testnet only</div>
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
    if (menu && w.address) QRCode.toDataURL(w.address, { margin: 1, width: 180, color: { dark: "#0b1220", light: "#f1f5f9" } }).then(setQr);
  }, [menu, w.address]);

  if (!w.address)
    return (
      <>
        <Button variant="ghost" size="sm" className="bg-panel/95 backdrop-blur-md" onClick={() => setConnect(true)}>
          <Wallet className="size-4 text-mint" />Connect
        </Button>
        <ConnectDialog open={connect} onClose={() => setConnect(false)} />
      </>
    );

  return (
    <div className="relative">
      <button
        onClick={() => setMenu((m) => !m)}
        className="flex h-11 items-center gap-2 rounded-xl border border-line-2 bg-panel/95 px-3.5 text-sm font-medium backdrop-blur-md transition-opacity hover:opacity-90"
      >
        <span className="size-2 rounded-full bg-mint" />
        <span className="tabular font-semibold">{fmtMON(w.balance, 3)}</span>
        <span className="text-muted">MON</span>
      </button>
      <AnimatePresence>
        {menu && (
          <motion.div initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} className="absolute right-0 top-[52px] z-[900] w-[288px] rounded-2xl border border-line bg-panel p-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted">{w.mode === "lens" ? "LENS Wallet" : "Browser Wallet"}</span>
              <TestnetBadge />
            </div>
            <div className="mt-2 flex items-center justify-between gap-2">
              <span className="font-mono text-sm font-medium">{short(w.address, 6)}</span>
              <div className="flex gap-1.5">
                <button
                  aria-label="Copy address"
                  className="flex size-11 items-center justify-center rounded-xl border border-line-2 bg-panel-2 text-fg transition-opacity hover:opacity-85"
                  onClick={() => { navigator.clipboard.writeText(w.address!); setCopied(true); setTimeout(() => setCopied(false), 1200); }}
                >
                  {copied ? <Check className="size-4 text-mint" /> : <Copy className="size-4" />}
                </button>
                <a
                  aria-label="View on Explorer"
                  className="flex size-11 items-center justify-center rounded-xl border border-line-2 bg-panel-2 text-fg transition-opacity hover:opacity-85"
                  href={addressUrl(w.address)}
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink className="size-4" />
                </a>
              </div>
            </div>
            <div className="mt-2 text-2xl font-semibold tabular">{fmtMON(w.balance, 4)} <span className="text-sm text-muted">MON</span></div>
            {w.mode === "lens" && qr && (
              <div className="mt-3 rounded-xl border border-line bg-panel-2 p-3 text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qr} alt="Wallet address QR" className="mx-auto size-36 rounded-lg" />
                <div className="mt-2 text-xs text-muted">Deposit test MON</div>
              </div>
            )}
            <a
              href="https://faucet.monad.xyz"
              target="_blank"
              rel="noreferrer"
              className="mt-3 flex h-11 items-center justify-center rounded-xl border border-line-2 bg-panel-2 text-sm font-semibold text-mint transition-opacity hover:opacity-90"
            >
              Testnet Faucet
            </a>
            <button
              onClick={() => { w.disconnect(); setMenu(false); }}
              className="mt-2 flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-line-2 bg-transparent text-sm font-medium text-fg transition-opacity hover:opacity-85"
            >
              <LogOut className="size-4 text-muted" />Disconnect
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
