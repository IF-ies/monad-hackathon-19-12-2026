"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Camera, Check, Loader2, RefreshCw, Square, Users } from "lucide-react";
import type { DataConnection, MediaConnection } from "peerjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { encodeFunctionData, formatEther, type Hex } from "viem";
import { lensChannelsAbi } from "@/lib/channels-abi";
import { fmtMON, short, txUrl } from "@/lib/chain";
import {
  CHANNELS_ADDRESS, channelPeerId, cleanChat, verifyTip, type ChatLine, fetchStreamTickets, fetchTicket, loadViewReceipt, saveViewReceipt, verifyView, viewerPeerId,
  type ChMsg, type Stream, type Ticket,
} from "@/lib/channels";
import { policyViolation } from "@/lib/policy";
import { maskProfanity } from "@/lib/profanity";
import { createPeer, type Cmd } from "@/lib/rtc";
import { errMsg, useWallet } from "@/lib/wallet";
import { Avatar } from "./avatar";
import { CommandOverlay } from "./live-broadcaster";
import { MonadPulse } from "./monad-pulse";
import { ChatInput, ChatList, ChatOverlay, TipAlert } from "./stream-chat";
import { Button, Counter, ErrorNote, TestnetBadge } from "./ui";

type VState = "connecting" | "watching" | "settling" | "paid" | "failed";
type Viewer = { ticket: Ticket; state: VState; seconds: number; tx?: Hex; err?: string };

/** Broadcaster side of a public stream: one camera, many paying viewers, one settlement per viewer. */
export function ChannelBroadcaster({ stream, reload }: { stream: Stream; reload: () => void }) {
  const w = useWallet();
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<MediaStream | null>(null);
  const peerRef = useRef<Awaited<ReturnType<typeof createPeer>> | null>(null);
  const conns = useRef(new Map<string, { data: DataConnection; call?: MediaConnection }>());
  const receipts = useRef(new Map<string, { seconds: number; sig: Hex }>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const stopRef = useRef(false);
  const [viewers, setViewers] = useState<Record<string, Viewer>>({});
  const [live, setLive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [ending, setEnding] = useState(false);
  const [facing, setFacing] = useState<"environment" | "user">("environment");
  const [command, setCommand] = useState<{ cmd: Cmd; at: number } | null>(null);
  const clearCommand = useCallback(() => setCommand(null), []);
  const [err, setErr] = useState<string>();
  const [tipAlert, setTipAlert] = useState<ChatLine | null>(null);
  const [tips, setTips] = useState(0n);
  const seenTips = useRef(new Set<string>());
  useEffect(() => {
    if (!tipAlert) return;
    const t = setTimeout(() => setTipAlert(null), 5000);
    return () => clearTimeout(t);
  }, [tipAlert]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const chatRef = useRef<ChatLine[]>([]);
  const lastChat = useRef(new Map<string, number>());

  /** Add a line locally and relay it to every connected viewer. */
  const postChat = useCallback((line: Omit<ChatLine, "id">) => {
    const full = { ...line, text: line.system ? line.text : maskProfanity(line.text), id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
    chatRef.current = [...chatRef.current, full].slice(-50);
    setChat(chatRef.current);
    if (full.tip) { setTipAlert(full); setTips((x) => x + BigInt(full.tip!.wei)); navigator.vibrate?.([80, 60, 160]); }
    conns.current.forEach(({ data }) => { if (data.open) data.send({ type: "chatmsg", line: full } satisfies ChMsg); });
  }, []);

  const rate = Number(formatEther(stream.ratePerSecond)) * 0.9;
  const list = Object.values(viewers).sort((a, b) => Number(b.ticket.id - a.ticket.id));
  const watching = list.filter((v) => v.state === "watching").length;
  const earned = list.reduce((s, v) => s + v.seconds * rate, 0);

  const viewersRef = useRef(viewers);
  useEffect(() => { viewersRef.current = viewers; }, [viewers]);
  const patch = useCallback((id: string, p: Partial<Viewer>) => setViewers((all) => (all[id] ? { ...all, [id]: { ...all[id], ...p } } : all)), []);
  const broadcast = (m: ChMsg) => conns.current.forEach(({ data }) => { if (data.open) data.send(m); });

  const chWrite = useCallback(
    (functionName: "settle" | "settleMany" | "endStream", args: readonly unknown[]) =>
      w.sendRaw({ to: CHANNELS_ADDRESS, data: encodeFunctionData({ abi: lensChannelsAbi, functionName, args: args as never }), value: 0n }),
    [w]
  );

  /** Settle one viewer with their latest signed receipt. Serialized so wallet nonces never collide. */
  const settleViewer = useCallback(
    (id: string) => {
      queue.current = queue.current.then(async () => {
        const t = await fetchTicket(BigInt(id)).catch(() => null);
        if (!t || t.closed) return patch(id, { state: "paid" });
        const r = receipts.current.get(id) ?? loadViewReceipt(BigInt(id));
        patch(id, { state: "settling" });
        try {
          const hash = await chWrite("settle", [BigInt(id), r?.seconds ?? 0, r?.sig ?? "0x"]);
          patch(id, { state: "paid", tx: hash });
          const c = conns.current.get(id)?.data;
          if (c?.open) c.send({ type: "settled", hash } satisfies ChMsg);
          reload();
        } catch (e) {
          patch(id, { state: "failed", err: errMsg(e) });
        }
      });
    },
    [chWrite, patch, reload]
  );

  const dropViewer = useCallback(
    (id: string) => {
      if (stopRef.current) return; // endStream settles everyone in one batch
      const c = conns.current.get(id);
      c?.call?.close();
      conns.current.delete(id);
      setViewers((all) => {
        if (!all[id] || all[id].state !== "watching") return all;
        return { ...all, [id]: { ...all[id], state: "settling" } };
      });
      settleViewer(id);
      broadcast({ type: "audience", n: conns.current.size });
      const v = viewersRef.current[id];
      if (v) postChat({ from: v.ticket.viewer, system: true, text: `${short(v.ticket.viewer)} left` });
    },
    [settleViewer, postChat]  
  );

  async function goLive() {
    setErr(undefined);
    setStarting(true);
    stopRef.current = false;
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      mediaRef.current = media;
      if (videoRef.current) { videoRef.current.srcObject = media; videoRef.current.play().catch(() => {}); }
      const peer = await createPeer(channelPeerId(stream.id));
      peerRef.current = peer;
      peer.on("open", () => { setLive(true); setStarting(false); });
      peer.on("error", (e) => {
        if (e.type === "unavailable-id") setErr("This stream is already broadcasting from another tab.");
        else if (e.type === "network" || e.type === "server-error") setErr("Signaling network issue — retrying…");
      });
      peer.on("disconnected", () => { if (!stopRef.current) peer.reconnect(); });
      peer.on("connection", async (c) => {
        if ((c.metadata as { probe?: boolean } | undefined)?.probe) {
          // Presence check from a map/join page: answer once so they know we are live, then hang up.
          c.on("open", () => { c.send({ type: "audience", n: conns.current.size } satisfies ChMsg); setTimeout(() => c.close(), 1500); });
          return;
        }
        const id = String((c.metadata as { ticketId?: string } | undefined)?.ticketId ?? "");
        // Only viewers with an open, paid ticket for this stream get video.
        const t = /^\d+$/.test(id) ? await fetchTicket(BigInt(id)).catch(() => null) : null;
        if (!t || t.streamId !== stream.id || t.closed || c.peer !== viewerPeerId(t.id) || stopRef.current) return c.close();
        const prev = conns.current.get(id);
        prev?.call?.close();
        conns.current.set(id, { data: c });
        const saved = receipts.current.get(id) ?? loadViewReceipt(t.id);
        if (saved) receipts.current.set(id, saved);
        setViewers((all) => ({ ...all, [id]: { ticket: t, state: "connecting", seconds: saved?.seconds ?? 0 } }));
        const startCall = () => {
          if (!mediaRef.current) return;
          const call = peer.call(c.peer, mediaRef.current);
          conns.current.set(id, { data: c, call });
          patch(id, { state: "watching" });
          broadcast({ type: "audience", n: conns.current.size });
          c.send({ type: "chathistory", lines: chatRef.current.slice(-20) } satisfies ChMsg);
          postChat({ from: t.viewer, system: true, text: `${short(t.viewer)} joined` });
        };
        if (c.open) startCall();
        else c.on("open", startCall);
        c.on("data", async (raw) => {
          const m = raw as ChMsg;
          if (m.type === "receipt") {
            const last = receipts.current.get(id)?.seconds ?? 0;
            if (m.seconds <= last || m.seconds > t.maxSeconds) return;
            if (!(await verifyView(t.sessionKey, t.id, m.seconds, m.sig))) return;
            receipts.current.set(id, { seconds: m.seconds, sig: m.sig });
            saveViewReceipt(t.id, { seconds: m.seconds, sig: m.sig });
            patch(id, { seconds: m.seconds });
          } else if (m.type === "cmd") {
            setCommand({ cmd: m.cmd, at: Date.now() });
            navigator.vibrate?.(120);
          } else if (m.type === "leave") {
            dropViewer(id);
          } else if (m.type === "chat") {
            const text = cleanChat(m.text);
            const now = Date.now();
            if (!text || policyViolation(text) || now - (lastChat.current.get(id) ?? 0) < 700) return; // moderation + flood guard
            lastChat.current.set(id, now);
            postChat({ from: t.viewer, text });
          } else if (m.type === "tip") {
            if (seenTips.current.has(m.hash)) return;
            seenTips.current.add(m.hash);
            const value = await verifyTip(t.viewer, stream.broadcaster, m.hash); // only real on-chain transfers to me
            if (!value) return;
            const text = cleanChat(m.text);
            postChat({ from: t.viewer, text: policyViolation(text) ? "" : text, tip: { wei: value.toString(), hash: m.hash, ms: Math.max(0, Math.min(60000, Math.round(Number(m.ms) || 0))) } });
          }
        });
        c.on("close", () => { if (conns.current.get(id)?.data === c) dropViewer(id); });
      });
    } catch (e) {
      setStarting(false);
      setErr((e as Error).name === "NotAllowedError" ? "Camera permission denied." : (e as Error).message);
    }
  }

  async function flip() {
    const next = facing === "environment" ? "user" : "environment";
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: next } }, audio: false });
      const track = s.getVideoTracks()[0];
      await Promise.all([...conns.current.values()].map((c) => c.call?.peerConnection?.getSenders().find((x) => x.track?.kind === "video")?.replaceTrack(track)));
      mediaRef.current?.getTracks().forEach((t) => t.stop());
      mediaRef.current = s;
      if (videoRef.current) videoRef.current.srcObject = s;
      setFacing(next);
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  /** Close the stream on-chain (no new viewers), then settle every open ticket in one transaction. */
  async function endStream() {
    setEnding(true);
    setErr(undefined);
    stopRef.current = true;
    broadcast({ type: "end" });
    conns.current.forEach((c) => c.call?.close());
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    setLive(false);
    try {
      await queue.current;
      if (stream.live) await chWrite("endStream", [stream.id]);
      const open = (await fetchStreamTickets(stream.id)).filter((t) => !t.closed);
      if (open.length) {
        const rs = open.map((t) => receipts.current.get(t.id.toString()) ?? loadViewReceipt(t.id));
        const hash = await chWrite("settleMany", [open.map((t) => t.id), rs.map((r) => r?.seconds ?? 0), rs.map((r) => r?.sig ?? "0x")]);
        open.forEach((t) => {
          const id = t.id.toString();
          const c = conns.current.get(id)?.data;
          if (c?.open) c.send({ type: "settled", hash } satisfies ChMsg);
          setViewers((all) => ({ ...all, [id]: { ...(all[id] ?? { ticket: t, seconds: 0 }), state: "paid", tx: hash } }));
        });
      }
      peerRef.current?.destroy();
      reload();
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setEnding(false);
    }
  }

  useEffect(() => () => {
    stopRef.current = true;
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    peerRef.current?.destroy();
  }, []);

  if (!stream.live && !live) return <StreamSummary stream={stream} onSettleRest={endStream} busy={ending} err={err} />;

  return (
    <div className="flex h-dvh flex-col bg-ink md:flex-row">
      <div className="relative min-h-[45dvh] flex-1 bg-black">
        <video ref={videoRef} playsInline muted autoPlay className={`absolute inset-0 h-full w-full object-cover ${facing === "user" ? "-scale-x-100" : ""}`} />
        <CommandOverlay command={command} onDone={clearCommand} />
        <TipAlert line={tipAlert} />
        {live && <ChatOverlay lines={chat} className="md:hidden" />}
        {!live && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-8 text-center">
            <div className="flex size-16 items-center justify-center rounded-2xl bg-mint/10"><Camera className="size-7 text-mint" /></div>
            <div className="max-w-xs text-sm text-muted">Anyone nearby on the map can join and pay you by the second. Avoid filming faces up close or private spaces. Nothing is recorded.</div>
          </div>
        )}
        <div className="absolute left-4 right-4 top-[max(16px,env(safe-area-inset-top))] flex items-center gap-2">
          {live ? (
            <span className="flex items-center gap-1.5 rounded-lg bg-live px-2 py-1 text-xs font-semibold text-white"><span className="size-1.5 rounded-full bg-white" />LIVE</span>
          ) : (
            <span className="rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">STANDBY</span>
          )}
          <span className="flex items-center gap-1 rounded-lg bg-panel/80 px-2 py-1 text-xs tabular"><Users className="size-3.5" />{watching} watching</span>
          <span className="flex-1" />
          {live && <button onClick={flip} className="flex size-9 items-center justify-center rounded-lg bg-panel/80 text-fg" aria-label="Switch camera"><RefreshCw className="size-4" /></button>}
        </div>
      </div>

      <motion.aside initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="flex max-h-[55dvh] flex-col border-t border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:max-h-none md:w-[400px] md:border-l md:border-t-0">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-wider text-muted">Your public stream</span>
          <TestnetBadge />
        </div>
        <div className="mt-1 line-clamp-2 text-sm">{stream.description}</div>
        <div className="mt-4 flex items-end justify-between">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Earning now</div>
            <div className="mt-1 text-4xl font-semibold text-mint"><Counter value={earned} /></div>
            <div className="text-xs text-dim">MON from {list.length} viewer{list.length === 1 ? "" : "s"} · {(rate).toFixed(5)} / viewer-sec</div>
            {tips > 0n && <div className="mt-1 font-mono text-xs text-mint">+ {fmtMON(tips)} MON in Super Chat tips</div>}
          </div>
          <div className="text-right">
            <div className="text-[11px] uppercase tracking-wider text-muted">Settled</div>
            <div className="mt-1 font-semibold tabular">{fmtMON(stream.totalEarned)}</div>
            <div className="text-xs text-dim">MON on-chain</div>
          </div>
        </div>

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto rounded-xl border border-line bg-ink/60 md:max-h-44 md:flex-none">
          {list.length === 0 && <div className="p-5 text-center text-sm text-dim">{live ? "Waiting for viewers to join…" : "Go live to accept viewers"}</div>}
          <AnimatePresence initial={false}>
            {list.map((v) => (
              <motion.div key={v.ticket.id.toString()} layout initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} className="flex items-center gap-3 border-b border-line px-3 py-2.5 last:border-0">
                <Avatar address={v.ticket.viewer} size={28} />
                <div className="min-w-0 flex-1">
                  <div className="font-mono text-xs">{short(v.ticket.viewer)}</div>
                  <div className="text-[11px] text-muted">
                    {v.state === "watching" ? `watching · ${v.seconds}s` : v.state === "connecting" ? "connecting…" : v.state === "settling" ? `left · settling ${v.seconds}s` : v.state === "paid" ? `paid · ${v.seconds}s` : v.err}
                  </div>
                </div>
                <span className="font-mono text-xs tabular text-mint">+{(v.seconds * rate).toFixed(4)}</span>
                {v.state === "watching" && <span className="live-dot" />}
                {v.state === "settling" && <Loader2 className="size-3.5 animate-spin text-muted" />}
                {v.state === "paid" && (v.tx ? <a href={txUrl(v.tx)} target="_blank" rel="noreferrer" aria-label="Settlement transaction"><Check className="size-4 text-mint" /></a> : <Check className="size-4 text-mint" />)}
                {v.state === "failed" && <button className="text-xs text-warn underline" onClick={() => settleViewer(v.ticket.id.toString())}>retry</button>}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        <MonadPulse receipts={list.reduce((n, v) => n + v.seconds, 0)} className="mt-3" />
        {live && <ChatList lines={chat} me={stream.broadcaster} className="mt-3 hidden min-h-0 flex-1 md:flex" />}
        {live && <div className="mt-3"><ChatInput onSend={(text) => postChat({ from: stream.broadcaster, host: true, text })} /></div>}
        <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
        {!live ? (
          <>
            <Button size="lg" className="mt-3 w-full" loading={starting} onClick={goLive}><Camera className="size-4" />{stream.viewers > 0 ? "Resume Live" : "Go Live"}</Button>
            <Button variant="ghost" className="mt-2 w-full" loading={ending} onClick={endStream}>End stream{stream.activeViewers > 0 ? ` & settle ${stream.activeViewers} viewer${stream.activeViewers === 1 ? "" : "s"}` : ""}</Button>
          </>
        ) : (
          <Button variant="danger" size="lg" className="mt-3 w-full" loading={ending} onClick={endStream}>
            {!ending && <Square className="size-4 fill-current" />}{ending ? "Settling everyone on Monad…" : "End Stream & Collect"}
          </Button>
        )}
        <p className="mt-2 text-center text-[11px] text-dim">Each viewer is settled on Monad when they leave.</p>
      </motion.aside>
    </div>
  );
}

function StreamSummary({ stream, onSettleRest, busy, err }: { stream: Stream; onSettleRest: () => void; busy: boolean; err?: string }) {
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-8 pt-16">
      <div className="text-xs uppercase tracking-wider text-muted">Stream ended</div>
      <h1 className="mt-1 text-2xl font-semibold">{stream.description}</h1>
      <div className="mt-6 grid grid-cols-2 gap-4 rounded-2xl border border-line bg-panel p-5">
        <div><div className="text-[11px] uppercase tracking-wider text-muted">You earned</div><div className="mt-1 text-2xl font-semibold text-mint">{fmtMON(stream.totalEarned)}</div><div className="text-xs text-dim">MON, settled on Monad</div></div>
        <div><div className="text-[11px] uppercase tracking-wider text-muted">Viewers</div><div className="mt-1 text-2xl font-semibold">{stream.viewers}</div><div className="text-xs text-dim">{stream.totalSeconds} viewer-seconds</div></div>
      </div>
      {stream.activeViewers > 0 && (
        <div className="mt-4 space-y-2">
          <div className="text-sm text-muted">{stream.activeViewers} viewer{stream.activeViewers === 1 ? " is" : "s are"} not settled yet.</div>
          <ErrorNote>{err}</ErrorNote>
          <Button className="w-full" loading={busy} onClick={onSettleRest}>Settle remaining viewers</Button>
        </div>
      )}
      <a href={`/u/${stream.broadcaster}`} className="mt-6 flex items-center justify-center gap-1 text-sm text-mint">View your profile <ArrowUpRight className="size-4" /></a>
    </div>
  );
}
