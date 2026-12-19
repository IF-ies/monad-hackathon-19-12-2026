"use client";
import { AnimatePresence, motion } from "framer-motion";
import { MessageCircle, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { short } from "@/lib/chain";
import { cleanChat, type ChatLine } from "@/lib/channels";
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
            className="w-fit max-w-full rounded-xl bg-black/60 px-2.5 py-1.5 text-[13px] leading-snug text-white backdrop-blur-md"
          >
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
            <div key={l.id} className="break-words">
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

/** Message box; checks the same safety policy as missions before sending. */
export function ChatInput({ onSend, disabled }: { onSend: (text: string) => void; disabled?: boolean }) {
  const [text, setText] = useState("");
  const [note, setNote] = useState<string>();
  const [cool, setCool] = useState(false);
  function submit(e: React.FormEvent) {
    e.preventDefault();
    const t = cleanChat(text);
    if (!t || cool || disabled) return;
    const bad = policyViolation(t);
    if (bad) return setNote(bad);
    onSend(t);
    setText("");
    setNote(undefined);
    setCool(true);
    setTimeout(() => setCool(false), 900);
  }
  return (
    <form onSubmit={submit}>
      <div className="flex h-11 items-center gap-2 rounded-xl border border-line bg-ink px-3 focus-within:border-line-2">
        <MessageCircle className="size-4 shrink-0 text-muted" />
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={200} disabled={disabled} placeholder={disabled ? "Chat opens when you're connected" : "Say something…"} className="min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-dim" />
        <button type="submit" disabled={!text.trim() || cool || disabled} className="text-mint disabled:text-dim" aria-label="Send message"><Send className="size-4" /></button>
      </div>
      {note && <div className="mt-1.5 text-xs text-live">{note}</div>}
    </form>
  );
}
