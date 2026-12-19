"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Coins, Loader2, MessageCircle, Send } from "lucide-react";
import { formatEther, parseEther } from "viem";
import { useEffect, useRef, useState } from "react";
import { short, txUrl } from "@/lib/chain";
import { cleanChat, type ChatLine, type Tip } from "@/lib/channels";
import { policyViolation } from "@/lib/policy";

/** Last few chat lines floating over the video, newest at the bottom. */
export function ChatOverlay({ lines, me, className = "" }: { lines: ChatLine[]; me?: string | null; className?: string }) {
  const recent = lines.slice(-6);
  return (
    <div className={`pointer-events-none absolute bottom-4 left-4 z-[5] flex w-[min(60%,340px)] flex-col gap-1.5 ${className}`}>
      <AnimatePresence initial={false}>
        {recent.map((l, i) => (
          <motion.div
            key={l.id}
            layout
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 0.45 + ((i + 1) / recent.length) * 0.55, y: 0 }}
            exit={{ opacity: 0 }}
            className={`w-fit max-w-full rounded-xl px-2.5 py-1.5 text-[13px] leading-snug text-white backdrop-blur-md ${l.tip ? "bg-mint/25 ring-1 ring-mint/60" : "bg-black/60"}`}
          >
            {l.tip && <span className="mr-1.5 font-mono text-[11px] font-semibold text-mint">{tipLabel(l.tip)} MON</span>}
            {l.system ? (
              <span className="text-white/60">{l.text}</span>
            ) : (
              <>
                <span className={`mr-1.5 font-mono text-[11px] ${l.host ? "text-live" : l.from.toLowerCase() === me?.toLowerCase() ? "text-mint" : "text-white/60"}`}>
                  {l.host ? "HOST" : l.from.toLowerCase() === me?.toLowerCase() ? "you" : short(l.from)}
                </span>
                <span className="break-words">{l.text}</span>
              </>
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

/** Full chat history for the side panel; sticks to the newest message. */
export function ChatList({ lines, me, className = "" }: { lines: ChatLine[]; me?: string | null; className?: string }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [lines.length]);
  return (
    <div className={`flex-col overflow-hidden rounded-xl border border-line bg-ink/60 ${className}`}>
      <div className="flex items-center gap-1.5 border-b border-line px-3 py-2 text-[11px] uppercase tracking-wider text-muted"><MessageCircle className="size-3.5" />Live chat</div>
      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-2.5 text-[13.5px] leading-snug">
        {lines.length === 0 && <div className="pt-6 text-center text-xs text-dim">No messages yet. Say hi.</div>}
        {lines.map((l) =>
          l.system ? (
            <div key={l.id} className="text-xs text-dim">{l.text}</div>
          ) : (
            <div key={l.id} className={`break-words ${l.tip ? "-mx-1.5 rounded-lg border border-mint/40 bg-mint/10 px-1.5 py-1" : ""}`}>
              {l.tip && (
                <a href={txUrl(l.tip.hash)} target="_blank" rel="noreferrer" className="mb-0.5 flex items-center gap-1 font-mono text-[11px] font-semibold text-mint hover:underline">
                  <Coins className="size-3" />{tipLabel(l.tip)} MON · on-chain{l.tip.ms > 0 ? ` in ${(l.tip.ms / 1000).toFixed(2)}s` : ""}
                </a>
              )}
              <span className={`mr-1.5 font-mono text-[11px] ${l.host ? "text-live" : l.from.toLowerCase() === me?.toLowerCase() ? "text-mint" : "text-muted"}`}>
                {l.host ? "HOST" : l.from.toLowerCase() === me?.toLowerCase() ? "you" : short(l.from)}
              </span>
              {l.text}
            </div>
          )
        )}
        <div ref={end} />
      </div>
    </div>
  );
}

export const tipLabel = (t: Tip) => Number(formatEther(BigInt(t.wei))).toString();
const TIPS = ["0.005", "0.01", "0.05"];

/** Big, short-lived alert for a Super Chat tip, over the video. */
export function TipAlert({ line, me }: { line: ChatLine | null; me?: string | null }) {
  return (
    <AnimatePresence>
      {line?.tip && (
        <motion.div key={line.id} initial={{ opacity: 0, y: -20, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10 }} transition={{ type: "spring", damping: 18 }}
          className="pointer-events-none absolute left-1/2 top-16 z-20 w-[min(88%,420px)] -translate-x-1/2 rounded-2xl border border-mint/60 bg-black/75 p-4 text-center text-white shadow-[0_0_40px_rgba(92,255,177,.25)] backdrop-blur-md">
          <div className="flex items-center justify-center gap-2 text-xs uppercase tracking-wider text-mint"><Coins className="size-4" />Super Chat</div>
          <div className="mt-1 text-2xl font-semibold text-mint">{tipLabel(line.tip)} MON</div>
          <div className="mt-0.5 font-mono text-xs text-white/60">from {line.from.toLowerCase() === me?.toLowerCase() ? "you" : short(line.from)} · confirmed on Monad{line.tip.ms > 0 ? ` in ${(line.tip.ms / 1000).toFixed(2)}s` : ""}</div>
          {line.text && <div className="mt-2 break-words text-[15px]">{line.text}</div>}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Message box; checks the same safety policy as missions before sending. With onTip, a message can carry a MON tip. */
export function ChatInput({ onSend, onTip, disabled }: { onSend: (text: string) => void; onTip?: (text: string, wei: bigint) => Promise<void>; disabled?: boolean }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string>();
  const [cool, setCool] = useState(false);
  const [tip, setTip] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = cleanChat(text);
    if ((!t && !tip) || cool || disabled || busy) return;
    const bad = t ? policyViolation(t) : null;
    if (bad) return setNote(bad);
    setNote(undefined);
    if (tip && onTip) {
      setBusy(true);
      try {
        await onTip(t, parseEther(tip));
        setTip(null);
        setPicking(false);
        setText("");
      } catch (err) {
        setNote((err as Error).message.slice(0, 120));
      } finally {
        setBusy(false);
      }
      return;
    }
    onSend(t);
    setText("");
    setCool(true);
    setTimeout(() => setCool(false), 900);
  }
  return (
    <form onSubmit={submit}>
      {onTip && picking && (
        <div className="mb-2 flex items-center gap-1.5">
          <span className="mr-1 text-xs text-muted">Super Chat</span>
          {TIPS.map((v) => (
            <button key={v} type="button" onClick={() => setTip(tip === v ? null : v)} className={`h-8 rounded-lg border px-2.5 font-mono text-xs transition ${tip === v ? "border-mint bg-mint text-ink" : "border-line text-fg hover:border-line-2"}`}>{v}</button>
          ))}
          <span className="text-xs text-dim">MON</span>
        </div>
      )}
      <div className={`flex h-11 items-center gap-2 rounded-xl border bg-ink px-3 ${tip ? "border-mint/70" : "border-line focus-within:border-line-2"}`}>
        {onTip ? (
          <button type="button" disabled={disabled} onClick={() => { setPicking((p) => !p); if (picking) setTip(null); }} className={`shrink-0 ${picking ? "text-mint" : "text-muted hover:text-fg"}`} aria-label="Add a tip"><Coins className="size-4" /></button>
        ) : (
          <MessageCircle className="size-4 shrink-0 text-muted" />
        )}
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} disabled={disabled} placeholder={disabled ? "Chat opens when you're connected" : tip ? `Message with your ${tip} MON tip…` : "Say something…"} className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-dim" />
        <button type="submit" disabled={(!text.trim() && !tip) || cool || disabled || busy} className="text-mint disabled:text-dim" aria-label="Send message">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
        </button>
      </div>
      {busy && <div className="mt-1.5 text-xs text-mint">Sending {tip} MON on Monad…</div>}
      {note && <div className="mt-1.5 text-xs text-live">{note}</div>}
    </form>
  );
}
