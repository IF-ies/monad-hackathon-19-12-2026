"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Camera, Check, Loader2, RefreshCw, Square, Users } from "lucide-react";
import type { DataConnection, MediaConnection } from "peerjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { encodeFunctionData, formatEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { lensChannelsAbi } from "@/lib/channels-abi";
import { fmtMON, short, txUrl } from "@/lib/chain";
import {
  CHANNELS_ADDRESS, channelPeerId, fetchStream, fetchStreamTickets, fetchTicket, loadSeenTips, loadViewReceipt, parseViewerMsg, randomNonce, saveSeenTips, saveViewReceipt,
  verifyAuth, verifyTip, hostBindingMessage, hostProofDigest, verifyView, viewerPeerId, type ChatLine, type ChMsg, type Stream, type Ticket,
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

type VState = "connecting" | "watching" | "away" | "settling" | "paid" | "failed";
type Viewer = { ticket: Ticket; state: VState; seconds: number; tx?: Hex; err?: string };

// Limits that keep one phone from being overwhelmed (or griefed) by connections.
const MAX_VIEWERS = 30; // concurrent authenticated viewers receiving video
const MAX_PENDING = 24; // connections still proving their ticket
const MAX_PROBES = 16; // presence checks in flight
const AUTH_TIMEOUT_MS = 10_000;
const AWAY_GRACE_MS = 15_000; // a dropped viewer may reconnect this long before being settled
const MSG_WINDOW_MS = 2000;
const MSG_BUDGET = 24; // messages per window per viewer; beyond that they are ignored
const SETTLE_CHUNK = 40;

/** Broadcaster side of a public stream: one camera, many paying viewers, one settlement per viewer. */
export function ChannelBroadcaster({ stream, reload }: { stream: Stream; reload: () => void }) {
  const w = useWallet();
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRef = useRef<MediaStream | null>(null);
  // Throwaway key bound to the broadcaster wallet at go-live; proves to viewers we are the real host.
  const hostRef = useRef<{ key: Hex; eph: Hex; binding: Hex } | null>(null);
  const peerRef = useRef<Awaited<ReturnType<typeof createPeer>> | null>(null);
  const conns = useRef(new Map<string, { data: DataConnection; call?: MediaConnection }>());
  const receipts = useRef(new Map<string, { seconds: number; sig: Hex }>());
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const settling = useRef(new Set<string>()); // tickets queued or being settled
  const awayTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pendingCount = useRef(0);
  const probeCount = useRef(0);
  const stopRef = useRef(false);
  const mounted = useRef(true);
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
  const seenTips = useRef<Set<string> | null>(null);
  const tipsInFlight = useRef(new Set<string>());
  useEffect(() => {
    if (!tipAlert) return;
    const t = setTimeout(() => setTipAlert(null), 5000);
    return () => clearTimeout(t);
  }, [tipAlert]);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const chatRef = useRef<ChatLine[]>([]);
  const lastChat = useRef(new Map<string, number>());
  const lastCmd = useRef(new Map<string, number>());

  const broadcast = useCallback((m: ChMsg) => conns.current.forEach(({ data }) => { if (data.open) data.send(m); }), []);

  /** Add a line locally and relay it to every connected viewer. */
  const postChat = useCallback((line: Omit<ChatLine, "id">) => {
    if (!mounted.current) return;
    const full = { ...line, text: line.system ? line.text : maskProfanity(line.text), id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
    chatRef.current = [...chatRef.current, full].slice(-50);
    setChat(chatRef.current);
    if (full.tip) { setTipAlert(full); setTips((x) => x + BigInt(full.tip!.wei)); navigator.vibrate?.([80, 60, 160]); }
    broadcast({ type: "chatmsg", line: full });
  }, [broadcast]);

  const rate = Number(formatEther(stream.ratePerSecond)) * 0.9;
  const list = Object.values(viewers).sort((a, b) => Number(b.ticket.id - a.ticket.id));
  const watching = list.filter((v) => v.state === "watching").length;
  const earned = list.reduce((s, v) => s + v.seconds * rate, 0);

  const viewersRef = useRef(viewers);
  useEffect(() => { viewersRef.current = viewers; }, [viewers]);
  const patch = useCallback((id: string, p: Partial<Viewer>) => { if (mounted.current) setViewers((all) => (all[id] ? { ...all, [id]: { ...all[id], ...p } } : all)); }, []);

  const chWrite = useCallback(
    (functionName: "settle" | "settleMany" | "endStream", args: readonly unknown[]) =>
      w.sendRaw({ to: CHANNELS_ADDRESS, data: encodeFunctionData({ abi: lensChannelsAbi, functionName, args: args as never }), value: 0n }),
    [w]
  );

  /** Hang up on a viewer without triggering the "dropped" path. */
  const hangUp = useCallback((id: string) => {
    const c = conns.current.get(id);
    conns.current.delete(id);
    c?.call?.close();
    c?.data.close();
  }, []);

  const bestReceipt = (id: string) => receipts.current.get(id) ?? loadViewReceipt(BigInt(id));

  /** Settle one viewer with their latest signed receipt. Serialized so wallet nonces never collide; each ticket at most once in the queue. */
  const settleViewer = useCallback(
    (id: string) => {
      if (settling.current.has(id)) return;
      settling.current.add(id);
      clearTimeout(awayTimers.current.get(id));
      awayTimers.current.delete(id);
      queue.current = queue.current.then(async () => {
        try {
          const t = await fetchTicket(BigInt(id)).catch(() => null);
          if (!t) return patch(id, { state: "failed", err: "Could not read the ticket from Monad — retry" });
          if (t.closed) { hangUp(id); return patch(id, { state: "paid", seconds: t.seconds }); } // already settled or reclaimed on-chain
          const r = bestReceipt(id);
          patch(id, { state: "settling" });
          const hash = await chWrite("settle", [BigInt(id), r?.seconds ?? 0, r?.sig ?? "0x"]);
          patch(id, { state: "paid", tx: hash, seconds: r?.seconds ?? 0 });
          const c = conns.current.get(id)?.data;
          if (c?.open) c.send({ type: "settled", hash } satisfies ChMsg);
          hangUp(id);
          reload();
        } catch (e) {
          patch(id, { state: "failed", err: errMsg(e) });
        } finally {
          settling.current.delete(id);
        }
      });
    },
    [chWrite, patch, reload, hangUp]
  );

  const viewerGone = useCallback(
    (id: string, explicit: boolean) => {
      if (stopRef.current) return; // endStream settles everyone in one batch
      const c = conns.current.get(id);
      c?.call?.close();
      conns.current.delete(id);
      broadcast({ type: "audience", n: conns.current.size });
      const v = viewersRef.current[id];
      if (explicit) {
        if (v) postChat({ from: v.ticket.viewer, system: true, text: `${short(v.ticket.viewer)} left` });
        return settleViewer(id);
      }
      // Network blip or refresh: give them a moment to come back before closing their ticket.
      patch(id, { state: "away" });
      clearTimeout(awayTimers.current.get(id));
      awayTimers.current.set(id, setTimeout(() => {
        awayTimers.current.delete(id);
        if (conns.current.has(id) || stopRef.current) return;
        if (v) postChat({ from: v.ticket.viewer, system: true, text: `${short(v.ticket.viewer)} left` });
        settleViewer(id);
      }, AWAY_GRACE_MS));
    },
    [settleViewer, postChat, broadcast, patch]
  );

  function teardown() {
    awayTimers.current.forEach(clearTimeout);
    awayTimers.current.clear();
    peerRef.current?.destroy();
    peerRef.current = null;
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    mediaRef.current = null;
    conns.current.clear();
  }

  async function goLive() {
    setErr(undefined);
    setStarting(true);
    teardown(); // a previous failed attempt may still hold the camera or the peer id
    stopRef.current = false;
    seenTips.current ??= loadSeenTips(stream.id);
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (!mounted.current || stopRef.current) { media.getTracks().forEach((t) => t.stop()); return; }
      mediaRef.current = media;
      if (videoRef.current) { videoRef.current.srcObject = media; videoRef.current.play().catch(() => {}); }
      if (!hostRef.current) {
        const key = generatePrivateKey();
        const eph = privateKeyToAccount(key).address;
        const binding = await w.signMessage(hostBindingMessage(stream.id, eph));
        if (!mounted.current || stopRef.current) { media.getTracks().forEach((t) => t.stop()); return; }
        hostRef.current = { key, eph, binding };
      }
      const peer = await createPeer(channelPeerId(stream.id));
      if (!mounted.current || stopRef.current) { peer.destroy(); media.getTracks().forEach((t) => t.stop()); return; }
      peerRef.current = peer;
      peer.on("open", () => { if (peerRef.current === peer) { setLive(true); setStarting(false); setErr(undefined); } });
      peer.on("error", (e) => {
        if (peerRef.current !== peer) return;
        if (e.type === "unavailable-id") {
          // Someone (another tab of yours, or anyone squatting this public id) already holds the channel.
          setErr("This stream's channel is already in use — close other tabs broadcasting it and try again.");
          teardown();
          setLive(false);
          setStarting(false);
        } else if (e.type === "network" || e.type === "server-error" || e.type === "socket-error") setErr("Signaling network issue — retrying…");
      });
      peer.on("disconnected", () => { if (!stopRef.current && !peer.destroyed && peerRef.current === peer) setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500); });
      peer.on("connection", (c) => onConnection(peer, c));
    } catch (e) {
      teardown();
      setStarting(false);
      setErr((e as Error).name === "NotAllowedError" ? "Camera permission denied." : (e as Error).message);
    }
  }

  function onConnection(peer: NonNullable<typeof peerRef.current>, c: DataConnection) {
    const meta = (c.metadata ?? {}) as { probe?: unknown; ticketId?: unknown };
    if (meta.probe === true) {
      // Presence check from a map/join page: answer once so they know we are live, then hang up.
      if (probeCount.current >= MAX_PROBES) return void c.close();
      probeCount.current++;
      let done = false;
      const end = () => { if (done) return; done = true; probeCount.current--; c.close(); };
      c.on("open", () => { c.send({ type: "audience", n: conns.current.size } satisfies ChMsg); setTimeout(end, 1000); });
      c.on("close", end);
      c.on("error", end);
      setTimeout(end, 5000);
      return;
    }
    const id = typeof meta.ticketId === "string" && /^[1-9]\d{0,30}$/.test(meta.ticketId) ? meta.ticketId : "";
    if (!id || c.peer !== viewerPeerId(BigInt(id)) || stopRef.current || pendingCount.current >= MAX_PENDING) return void c.close();

    // Phase 1: prove ticket ownership. Nothing (video, chat, receipts) is accepted before this.
    pendingCount.current++;
    let authed = false;
    let pendingDone = false;
    const donePending = () => { if (!pendingDone) { pendingDone = true; pendingCount.current--; } };
    const nonce = randomNonce();
    const ticketP = fetchTicket(BigInt(id)).catch(() => null);
    const authTimer = setTimeout(() => { if (!authed) { donePending(); c.close(); } }, AUTH_TIMEOUT_MS);
    const host = hostRef.current;
    if (!host) { donePending(); clearTimeout(authTimer); return void c.close(); }
    const sendChallenge = () => c.send({ type: "challenge", nonce, eph: host.eph, binding: host.binding } satisfies ChMsg);
    if (c.open) sendChallenge();
    else c.on("open", sendChallenge);

    let t: Ticket | null = null;
    let windowStart = Date.now();
    let windowCount = 0;

    const admit = (tk: Ticket) => {
      t = tk;
      authed = true;
      clearTimeout(authTimer);
      donePending();
      clearTimeout(awayTimers.current.get(id));
      awayTimers.current.delete(id);
      const prev = conns.current.get(id);
      if (prev && prev.data !== c) { conns.current.delete(id); prev.call?.close(); prev.data.close(); }
      if (!prev && conns.current.size >= MAX_VIEWERS) {
        // Full: refund them right away (0 s settled = whole deposit back) instead of leaving them stuck.
        c.send({ type: "full" } satisfies ChMsg);
        setTimeout(() => c.close(), 300);
        setViewers((all) => ({ ...all, [id]: { ticket: tk, state: "settling", seconds: 0 } }));
        return settleViewer(id);
      }
      const saved = receipts.current.get(id) ?? loadViewReceipt(tk.id);
      if (saved) receipts.current.set(id, saved);
      const media = mediaRef.current;
      if (!media) return void c.close();
      const call = peer.call(c.peer, media);
      conns.current.set(id, { data: c, call });
      setViewers((all) => ({ ...all, [id]: { ticket: tk, state: "watching", seconds: saved?.seconds ?? 0 } }));
      broadcast({ type: "audience", n: conns.current.size });
      c.send({ type: "chathistory", lines: chatRef.current.slice(-20) } satisfies ChMsg);
      postChat({ from: tk.viewer, system: true, text: `${short(tk.viewer)} joined` });
    };

    c.on("data", async (raw) => {
      const now = Date.now();
      if (now - windowStart > MSG_WINDOW_MS) { windowStart = now; windowCount = 0; }
      if (++windowCount > MSG_BUDGET) { if (windowCount > MSG_BUDGET * 5) c.close(); return; } // flood: ignore, then hang up
      const m = parseViewerMsg(raw);
      if (!m) return;

      if (!authed) {
        if (m.type !== "auth") return;
        const tk = await ticketP;
        if (authed || !c.open || stopRef.current || !mounted.current) return;
        const ok = !!tk && tk.streamId === stream.id && !tk.closed && !settling.current.has(id) && (await verifyAuth(tk.sessionKey, tk.id, nonce, m.sig));
        if (!ok || authed || !c.open || stopRef.current) { clearTimeout(authTimer); donePending(); return void c.close(); }
        // Answer the viewer's own nonce so they know this is the real broadcaster, then let them in.
        c.send({ type: "hostproof", sig: await privateKeyToAccount(host.key).signMessage({ message: { raw: hostProofDigest(stream.id, m.nonce) } }) } satisfies ChMsg);
        return admit(tk!);
      }
      const tk = t!;
      if (conns.current.get(id)?.data !== c) return; // superseded by a newer connection
      if (m.type === "receipt") {
        const last = receipts.current.get(id)?.seconds ?? 0;
        if (m.seconds <= last || m.seconds > tk.maxSeconds) return;
        if (!(await verifyView(tk.sessionKey, tk.id, m.seconds, m.sig))) return;
        if (m.seconds <= (receipts.current.get(id)?.seconds ?? 0)) return; // a newer one landed while verifying
        receipts.current.set(id, { seconds: m.seconds, sig: m.sig });
        saveViewReceipt(tk.id, { seconds: m.seconds, sig: m.sig });
        patch(id, { seconds: m.seconds });
      } else if (m.type === "cmd") {
        if (now - (lastCmd.current.get(id) ?? 0) < 800) return;
        lastCmd.current.set(id, now);
        setCommand({ cmd: m.cmd, at: now });
        navigator.vibrate?.(120);
      } else if (m.type === "leave") {
        viewerGone(id, true);
      } else if (m.type === "chat") {
        if (policyViolation(m.text) || now - (lastChat.current.get(id) ?? 0) < 700) return; // moderation + flood guard
        lastChat.current.set(id, now);
        postChat({ from: tk.viewer, text: m.text });
      } else if (m.type === "tip") {
        const h = m.hash.toLowerCase();
        const seen = (seenTips.current ??= loadSeenTips(stream.id));
        if (seen.has(h) || tipsInFlight.current.has(h)) return;
        tipsInFlight.current.add(h);
        try {
          const value = await verifyTip(tk.viewer, stream.broadcaster, m.hash, stream.startedBlock); // only real on-chain transfers to me, during this stream
          if (!value || seen.has(h)) return;
          seen.add(h);
          saveSeenTips(stream.id, seen);
          postChat({ from: tk.viewer, text: policyViolation(m.text) ? "" : m.text, tip: { wei: value.toString(), hash: m.hash, ms: m.ms } });
        } finally {
          tipsInFlight.current.delete(h);
        }
      }
    });
    c.on("close", () => {
      clearTimeout(authTimer);
      donePending();
      if (authed && conns.current.get(id)?.data === c) viewerGone(id, false);
    });
    c.on("error", () => c.close());
  }

  async function flip() {
    const next = facing === "environment" ? "user" : "environment";
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: next } }, audio: false });
      if (!mounted.current || !mediaRef.current) { s.getTracks().forEach((t) => t.stop()); return; }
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

  /** Settle a batch; if the batch reverts (e.g. a viewer reclaimed meanwhile on an older contract), fall back to one by one. */
  async function settleBatch(open: Ticket[]) {
    const failures: string[] = [];
    for (let i = 0; i < open.length; i += SETTLE_CHUNK) {
      const chunk = open.slice(i, i + SETTLE_CHUNK);
      const rs = chunk.map((t) => bestReceipt(t.id.toString()));
      const markPaid = (t: Ticket, hash: Hex | undefined, seconds: number) => {
        const id = t.id.toString();
        const c = conns.current.get(id)?.data;
        if (hash && c?.open) c.send({ type: "settled", hash } satisfies ChMsg);
        if (mounted.current) setViewers((all) => ({ ...all, [id]: { ...(all[id] ?? { ticket: t }), state: "paid", tx: hash, seconds } }));
      };
      try {
        const hash = await chWrite("settleMany", [chunk.map((t) => t.id), rs.map((r) => r?.seconds ?? 0), rs.map((r) => r?.sig ?? "0x")]);
        chunk.forEach((t, k) => markPaid(t, hash, rs[k]?.seconds ?? 0));
      } catch {
        for (let k = 0; k < chunk.length; k++) {
          const t = chunk[k];
          try {
            const fresh = await fetchTicket(t.id);
            if (fresh.closed) { markPaid(fresh, undefined, fresh.seconds); continue; }
            const hash = await chWrite("settle", [t.id, rs[k]?.seconds ?? 0, rs[k]?.sig ?? "0x"]);
            markPaid(t, hash, rs[k]?.seconds ?? 0);
          } catch (e) {
            failures.push(`#${t.id}: ${errMsg(e)}`);
          }
        }
      }
    }
    if (failures.length) throw new Error(`Could not settle ${failures.length} viewer${failures.length === 1 ? "" : "s"} — ${failures[0]}`);
  }

  /** Close the stream on-chain (no new viewers), then settle every open ticket. Runs in the same queue as single settles. */
  async function endStream() {
    if (ending) return;
    setEnding(true);
    setErr(undefined);
    stopRef.current = true;
    awayTimers.current.forEach(clearTimeout);
    awayTimers.current.clear();
    broadcast({ type: "end" });
    conns.current.forEach((c) => c.call?.close());
    mediaRef.current?.getTracks().forEach((t) => t.stop());
    setLive(false);
    const job = queue.current.then(async () => {
      const fresh = await fetchStream(stream.id); // the prop may be stale (e.g. retry after a partial failure)
      if (fresh.live) await chWrite("endStream", [stream.id]);
      const open = (await fetchStreamTickets(stream.id)).filter((t) => !t.closed);
      if (open.length) await settleBatch(open);
    });
    queue.current = job.catch(() => {});
    try {
      await job;
      teardown();
    } catch (e) {
      if (mounted.current) setErr(errMsg(e));
    } finally {
      if (mounted.current) setEnding(false);
      reload();
    }
  }

  useEffect(() => {
    mounted.current = true;
    const timers = awayTimers.current;
    return () => {
      mounted.current = false;
      stopRef.current = true;
      timers.forEach(clearTimeout);
      peerRef.current?.destroy();
      mediaRef.current?.getTracks().forEach((t) => t.stop());
    };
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
        <div className="mt-1 line-clamp-2 text-sm">{maskProfanity(stream.description)}</div>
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
                    {v.state === "watching" ? `watching · ${v.seconds}s` : v.state === "connecting" ? "connecting…" : v.state === "away" ? `reconnecting… · ${v.seconds}s` : v.state === "settling" ? `left · settling ${v.seconds}s` : v.state === "paid" ? `paid · ${v.seconds}s` : v.err}
                  </div>
                </div>
                <span className="font-mono text-xs tabular text-mint">+{(v.seconds * rate).toFixed(4)}</span>
                {v.state === "watching" && <span className="live-dot" />}
                {(v.state === "settling" || v.state === "away") && <Loader2 className="size-3.5 animate-spin text-muted" />}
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
      <h1 className="mt-1 text-2xl font-semibold">{maskProfanity(stream.description)}</h1>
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
