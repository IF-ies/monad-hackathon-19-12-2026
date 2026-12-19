"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, ArrowUpRight, Eye, Loader2, LogOut, Users, Wifi, WifiOff } from "lucide-react";
import type { DataConnection, MediaConnection } from "peerjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { encodeFunctionData, formatEther, type Hex } from "viem";
import { lensChannelsAbi } from "@/lib/channels-abi";
import { fmtMON, short, txUrl } from "@/lib/chain";
import {
  CH_SETTLE_WINDOW, CHANNELS_ADDRESS, channelPeerId, fetchTicket, loadMyTicket, loadViewReceipt, parseHostMsg, saveMyTicket, saveViewReceipt, settledTx, signAuth, signView, randomNonce, verifyHostBinding, verifyHostProof, ticketFromTx, verifyTip, viewerPeerId,
  type ChatLine, type ChMsg, type Stream, type Ticket,
} from "@/lib/channels";
import { useNow } from "@/lib/hooks";
import { createPeer, type Cmd } from "@/lib/rtc";
import { useBroadcasterPresence } from "@/lib/presence";
import { maskProfanity } from "@/lib/profanity";
import { createSessionKey, hasSessionKey } from "@/lib/session-key";
import { confirmMs, errMsg, useWallet } from "@/lib/wallet";
import { Avatar } from "./avatar";
import { DirectionPad } from "./live-viewer";
import { MonadPulse } from "./monad-pulse";
import { ChatInput, ChatList, ChatOverlay, TipAlert } from "./stream-chat";
import { Button, Chip, Counter, ErrorNote, TestnetBadge } from "./ui";
import { ConnectDialog } from "./wallet-button";

const DURATIONS = [30, 60, 120, 300];
type Conn = "connecting" | "live" | "stalled" | "left";

/** Viewer side of a public stream: join with a deposit, pay by the second while video arrives. */
export function ChannelViewer({ stream }: { stream: Stream }) {
  const w = useWallet();
  const [ticket, setTicket] = useState<Ticket | null>(null);
  const [checked, setChecked] = useState(false);
  const [secs, setSecs] = useState(60);
  const [joining, setJoining] = useState(false);
  const [connect, setConnect] = useState(false);
  const [err, setErr] = useState<string>();
  const presence = useBroadcasterPresence(stream.live ? [stream.id] : [])[stream.id.toString()] ?? "checking";

  // Restore this browser's ticket for the stream (refresh-safe).
  useEffect(() => {
    const id = loadMyTicket(stream.id);
    if (!id) { setChecked(true); return; }
    fetchTicket(id).then((t) => { if (t.streamId === stream.id) setTicket(t); }).catch(() => {}).finally(() => setChecked(true));
  }, [stream.id]);

  async function join() {
    if (!w.address) return setConnect(true);
    setJoining(true);
    setErr(undefined);
    try {
      const sk = createSessionKey();
      const hash = await w.sendRaw({
        to: CHANNELS_ADDRESS,
        data: encodeFunctionData({ abi: lensChannelsAbi, functionName: "join", args: [stream.id, sk] }),
        value: stream.ratePerSecond * BigInt(secs),
      });
      // The deposit is already locked: keep trying to read the ticket id rather than letting the user pay twice.
      let id: bigint | null = null;
      for (let i = 0; i < 5 && id === null; i++) id = await ticketFromTx(hash).catch(() => new Promise<null>((r) => setTimeout(() => r(null), 1000)));
      if (id === null) throw new Error(`Joined on-chain (tx ${short(hash, 6)}) but could not read the ticket yet — refresh the page in a moment.`);
      saveMyTicket(stream.id, id);
      setTicket(await fetchTicket(id));
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setJoining(false);
    }
  }

  if (!checked) return <div className="flex h-dvh items-center justify-center"><Loader2 className="size-6 animate-spin text-mint" /></div>;
  if (ticket && !ticket.closed && hasSessionKey(ticket.sessionKey)) return <Watch stream={stream} ticket={ticket} onClosed={setTicket} />;
  if (ticket && ticket.closed) return <ViewReceipt stream={stream} ticket={ticket} onAgain={() => setTicket(null)} />;

  const rate = Number(formatEther(stream.ratePerSecond));
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-8 pt-6">
      <a href="/app" className="mb-6 flex w-fit items-center gap-1.5 text-sm text-muted hover:text-fg"><ArrowLeft className="size-4" />Map</a>
      <div className="flex items-center justify-between">
        <span className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold ${stream.live ? "bg-live text-white" : "bg-panel-2 text-muted"}`}>
          {stream.live && <span className="size-1.5 rounded-full bg-white" />}{stream.live ? "LIVE" : "ENDED"}
        </span>
        <TestnetBadge />
      </div>
      <h1 className="mt-3 text-2xl font-semibold leading-tight">{maskProfanity(stream.description)}</h1>
      <a href={`/u/${stream.broadcaster}`} className="mt-3 flex items-center gap-2 text-sm text-muted hover:text-fg"><Avatar address={stream.broadcaster} size={24} /><span className="font-mono">{short(stream.broadcaster)}</span></a>
      <div className="mt-5 grid grid-cols-3 gap-3 rounded-2xl border border-line bg-panel p-4 text-center">
        <div><div className="text-lg font-semibold tabular">{stream.activeViewers}</div><div className="text-[11px] text-muted">watching</div></div>
        <div><div className="text-lg font-semibold tabular">{stream.viewers}</div><div className="text-[11px] text-muted">joined</div></div>
        <div><div className="text-lg font-semibold tabular text-mint">{fmtMON(stream.totalEarned)}</div><div className="text-[11px] text-muted">MON earned</div></div>
      </div>

      {stream.live ? (
        <>
          <div className="mt-6 text-sm text-muted">Watch for up to</div>
          <div className="mt-2 flex flex-wrap gap-2">
            {DURATIONS.map((d) => <Chip key={d} active={secs === d} onClick={() => setSecs(d)}>{d < 60 ? `${d}s` : `${d / 60} min`}</Chip>)}
          </div>
          <div className="mt-4 rounded-2xl border border-line bg-panel p-4 text-sm">
            <div className="flex justify-between"><span className="text-muted">Price</span><span className="tabular">{rate} MON / sec</span></div>
            <div className="mt-1.5 flex justify-between"><span className="text-muted">Locked in escrow</span><span className="font-semibold tabular">{(rate * secs).toFixed(4)} MON</span></div>
            <p className="mt-3 text-xs text-dim">You only pay for seconds where video actually reaches you. Leave anytime; the rest is refunded on-chain.</p>
          </div>
          <div className="mt-3"><ErrorNote>{err}</ErrorNote></div>
          {presence === "offline" && <div className="mt-3"><ErrorNote>The broadcaster is offline right now. Nothing was charged — try again when they are back.</ErrorNote></div>}
          <Button size="lg" className="mt-4 w-full" loading={joining || presence === "checking"} disabled={presence !== "online"} onClick={join}>
            <Eye className="size-4" />{presence === "checking" ? "Checking broadcaster…" : presence === "offline" ? "Broadcaster offline" : w.address ? "Join & Watch" : "Connect wallet to watch"}
          </Button>
        </>
      ) : (
        <div className="mt-6 rounded-2xl border border-dashed border-line p-6 text-center text-sm text-muted">This stream has ended.</div>
      )}
      <ConnectDialog open={connect} onClose={() => setConnect(false)} />
    </div>
  );
}

function Watch({ stream, ticket, onClosed }: { stream: Stream; ticket: Ticket; onClosed: (t: Ticket) => void }) {
  const w = useWallet();
  const [tipAlert, setTipAlert] = useState<ChatLine | null>(null);
  useEffect(() => {
    if (!tipAlert) return;
    const t = setTimeout(() => setTipAlert(null), 5000);
    return () => clearTimeout(t);
  }, [tipAlert]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const dataRef = useRef<DataConnection | null>(null);
  const callRef = useRef<MediaConnection | null>(null);
  const lastTime = useRef(0);
  const [initialSeconds] = useState(() => loadViewReceipt(ticket.id)?.seconds ?? 0);
  const exhausted = initialSeconds >= ticket.maxSeconds; // budget already used up before a refresh
  const leftRef = useRef(exhausted || !stream.live);
  const [seconds, setSeconds] = useState(initialSeconds);
  const secondsRef = useRef(initialSeconds);
  const [conn, setConn] = useState<Conn>(exhausted || !stream.live ? "left" : "connecting");
  const [audience, setAudience] = useState(stream.activeViewers);
  const [chat, setChat] = useState<ChatLine[]>([]);
  const [receipts, setReceipts] = useState<{ seconds: number; sig: Hex }[]>([]);
  const [sentCmd, setSentCmd] = useState<{ cmd: Cmd; at: number } | null>(null);
  const [full, setFull] = useState(false);
  const cmdSeq = useRef(0);
  const hostOk = useRef(false); // the peer proved it is the stream's real broadcaster
  const pendingCall = useRef<MediaConnection | null>(null);
  const admitted = useRef(false); // broadcaster accepted our ticket proof on the current connection
  const pendingTips = useRef<ChMsg[]>([]); // tips paid on-chain while the channel was briefly down; re-sent on reconnect
  const rate = Number(formatEther(stream.ratePerSecond));
  const send = useCallback((m: ChMsg) => { if (dataRef.current?.open) { dataRef.current.send(m); return true; } return false; }, []);
  // Tips are verified by the broadcaster against the ticket's wallet; a different connected account would pay for nothing.
  const canTip = !!w.address && w.address.toLowerCase() === ticket.viewer.toLowerCase();
  /** Super Chat: a real MON transfer to the broadcaster, then the message + tx hash for them to verify on-chain. */
  const sendTip = async (text: string, wei: bigint) => {
    let hash: Hex;
    try {
      hash = await w.sendRaw({ to: stream.broadcaster, data: "0x", value: wei });
    } catch (e) {
      throw new Error(errMsg(e));
    }
    const m: ChMsg = { type: "tip", hash, text, ms: confirmMs(hash) };
    if (!admitted.current || !send(m)) pendingTips.current.push(m);
  };

  useEffect(() => {
    if (!sentCmd) return;
    const t = setTimeout(() => setSentCmd(null), 1500);
    return () => clearTimeout(t);
  }, [sentCmd]);

  const leave = useCallback(() => {
    if (leftRef.current) return;
    leftRef.current = true;
    setConn("left");
    if (dataRef.current?.open) dataRef.current.send({ type: "leave", seconds: secondsRef.current } satisfies ChMsg);
    setTimeout(() => callRef.current?.close(), 300);
  }, []);

  // The stream ended on-chain (maybe while we were disconnected): stop and wait for settlement.
  useEffect(() => { if (!stream.live) leave(); }, [stream.live, leave]);

  // Verify a Super Chat on-chain before showing an amount: the broadcaster's peer id is public, so whoever
  // answers on it could invent tips. Unverified tips are shown as plain chat.
  const verifiedTips = useRef(new Map<string, string | null>());
  const checkTip = useCallback(async (line: ChatLine): Promise<ChatLine> => {
    if (!line.tip) return line;
    const h = line.tip.hash.toLowerCase();
    if (!verifiedTips.current.has(h)) {
      const v = await verifyTip(line.from, stream.broadcaster, line.tip.hash, stream.startedBlock);
      verifiedTips.current.set(h, v ? v.toString() : null);
    }
    const wei = verifiedTips.current.get(h);
    return wei ? { ...line, tip: { ...line.tip, wei } } : { ...line, tip: undefined };
  }, [stream.broadcaster, stream.startedBlock]);

  // Connect to the broadcaster and keep retrying while we are watching.
  useEffect(() => {
    let peer: Awaited<ReturnType<typeof createPeer>> | null = null;
    let closed = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const mask = (l: ChatLine) => ({ ...l, text: l.system ? l.text : maskProfanity(l.text) });
    const addLine = (l: ChatLine) => { if (!closed && (l.text || l.tip)) setChat((c) => (c.some((x) => x.id === l.id) ? c : [...c, l].slice(-50))); };
    const answerCall = (call: MediaConnection) => {
      if (closed || leftRef.current) return call.close();
      callRef.current?.close();
      callRef.current = call;
      call.answer();
      call.on("stream", (ms) => { if (videoRef.current && callRef.current === call) { videoRef.current.srcObject = ms; videoRef.current.play().catch(() => {}); } });
    };
    const retry = () => { if (!timer && !closed && !leftRef.current) timer = setTimeout(() => { timer = null; dial(); }, 3000); };
    const dial = () => {
      if (!peer || peer.destroyed || closed || leftRef.current || dataRef.current?.open) return;
      const c = peer.connect(channelPeerId(stream.id), { reliable: true, metadata: { ticketId: ticket.id.toString() } });
      if (!c) return retry();
      dataRef.current = c;
      admitted.current = false;
      hostOk.current = false;
      let host: { eph: Hex; nonce: Hex } | null = null;
      let count = 0;
      let windowStart = Date.now();
      c.on("data", async (raw) => {
        if (closed || dataRef.current !== c) return;
        const now = Date.now();
        if (now - windowStart > 2000) { windowStart = now; count = 0; }
        if (++count > 60) return; // flood from whoever holds the broadcaster id
        const m = parseHostMsg(raw);
        if (!m) return;
        if (m.type === "challenge") {
          if (host) return;
          // The broadcaster's wallet must have bound this key; otherwise someone is squatting the id.
          if (!(await verifyHostBinding(stream.broadcaster, stream.id, m.eph, m.binding))) return void c.close();
          host = { eph: m.eph, nonce: randomNonce() };
          // Prove we hold this ticket's session key, and ask the host to prove itself in return.
          try { c.send({ type: "auth", sig: await signAuth(ticket.sessionKey, ticket.id, m.nonce), nonce: host.nonce } satisfies ChMsg); } catch { c.close(); }
          return;
        }
        if (m.type === "hostproof") {
          if (!host || hostOk.current) return;
          if (!(await verifyHostProof(host.eph, stream.id, host.nonce, m.sig))) return void c.close();
          hostOk.current = true;
          const pc = pendingCall.current;
          pendingCall.current = null;
          if (pc) answerCall(pc);
          return;
        }
        if (!hostOk.current) return; // nothing from an unproven peer is trusted
        if (m.type === "audience") setAudience(m.n);
        else if (m.type === "chatmsg") {
          const line = mask(m.line);
          if (!line.tip) return addLine(line);
          const checked = await checkTip(line);
          if (closed) return;
          addLine(checked);
          if (checked.tip) setTipAlert(checked);
        } else if (m.type === "chathistory") {
          const lines = m.lines.map(mask);
          setChat(lines.map((l) => ({ ...l, tip: undefined })));
          // Tips in history: upgrade the ones that check out on-chain.
          lines.filter((l) => l.tip).forEach((l) => checkTip(l).then((v) => { if (!closed && v.tip) setChat((cur) => cur.map((x) => (x.id === v.id ? v : x))); }));
          // History arrives right after we're admitted: deliver tips paid while we were reconnecting.
          admitted.current = true;
          const queued = pendingTips.current.splice(0);
          queued.forEach((t) => c.send(t));
        } else if (m.type === "full") { setFull(true); leave(); }
        else if (m.type === "end") leave();
        // "settled" is informational only: settlement is confirmed by polling the ticket on-chain.
      });
      c.on("close", () => { if (dataRef.current === c && !leftRef.current && !closed) { setConn("stalled"); retry(); } });
      c.on("error", () => c.close());
    };
    (async () => {
      try {
        peer = await createPeer(viewerPeerId(ticket.id));
      } catch {
        return;
      }
      if (closed) return peer.destroy();
      peer.on("open", dial);
      peer.on("error", (e) => {
        if (e.type === "peer-unavailable") { setConn((s) => (s === "left" ? s : "stalled")); retry(); }
        else if (e.type === "unavailable-id") setConn((s) => (s === "left" ? s : "stalled")); // this ticket is open in another tab
      });
      peer.on("disconnected", () => { if (!closed && peer && !peer.destroyed) setTimeout(() => { if (!closed && peer && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 1500); });
      peer.on("call", (call) => {
        if (call.peer !== channelPeerId(stream.id) || leftRef.current) return call.close();
        if (!hostOk.current) { pendingCall.current?.close(); pendingCall.current = call; return; } // answer once the host is proven
        answerCall(call);
      });
    })();
    return () => {
      closed = true;
      if (timer) clearTimeout(timer);
      callRef.current?.close();
      pendingCall.current?.close();
      pendingCall.current = null;
      dataRef.current = null;
      peer?.destroy();
    };
  }, [stream.id, stream.broadcaster, ticket.id, ticket.sessionKey, leave, checkTip]);

  // Metering: a second is billed only if new frames arrived during it.
  useEffect(() => {
    let busy = false;
    const t = setInterval(async () => {
      if (leftRef.current || busy) return;
      const v = videoRef.current;
      const advancing = !!v && v.readyState >= 2 && !v.paused && v.currentTime - lastTime.current > 0.4;
      if (v) lastTime.current = v.currentTime;
      if (!advancing || !dataRef.current?.open) { setConn((s) => (s === "live" ? "stalled" : s)); return; }
      setConn("live");
      const next = secondsRef.current + 1;
      if (next > ticket.maxSeconds) return leave();
      busy = true;
      try {
        const sig = await signView(ticket.sessionKey, ticket.id, next);
        if (leftRef.current) return;
        secondsRef.current = next;
        setSeconds(next);
        saveViewReceipt(ticket.id, { seconds: next, sig });
        send({ type: "receipt", seconds: next, sig });
        setReceipts((r) => [{ seconds: next, sig }, ...r].slice(0, 4));
        if (next === ticket.maxSeconds) leave();
      } catch {
        leave(); // session key missing (storage cleared): stop rather than watch unmetered
      } finally {
        busy = false;
      }
    }, 1000);
    return () => clearInterval(t);
  }, [ticket.id, ticket.sessionKey, ticket.maxSeconds, leave, send]);

  // The ticket's on-chain state is the only truth: it may be settled (or reclaimed) at any time.
  useEffect(() => {
    let alive = true;
    const t = setInterval(async () => {
      const fresh = await fetchTicket(ticket.id).catch(() => null);
      if (alive && fresh?.closed) { leftRef.current = true; onClosed(fresh); }
    }, conn === "left" ? 2000 : 5000);
    return () => { alive = false; clearInterval(t); };
  }, [conn, ticket.id, onClosed]);

  const spent = seconds * rate;
  const deposit = Number(formatEther(ticket.deposit));
  if (conn === "left") return <AwaitSettlement stream={stream} ticket={ticket} seconds={seconds} full={full} onClosed={onClosed} />;

  return (
    <div className="flex h-dvh flex-col bg-ink md:flex-row">
      <div className="relative flex-1 bg-black">
        <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-contain" />
        {conn !== "live" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center text-muted">
            {conn === "stalled" ? <WifiOff className="size-6 text-warn" /> : <Loader2 className="size-6 animate-spin text-mint" />}
            <div className="text-sm">{conn === "connecting" ? "Connecting to the broadcaster…" : "Broadcaster offline — billing paused"}</div>
            {conn === "stalled" && <div className="max-w-xs text-xs text-dim">You only pay for seconds you actually saw. If they don&apos;t come back, leave: the rest of your deposit is returned on-chain.</div>}
          </div>
        )}
        <ChatOverlay lines={chat} me={ticket.viewer} className="md:hidden" />
        <TipAlert line={tipAlert} me={ticket.viewer} />
        {conn === "live" && <DirectionPad onCmd={(cmd) => { send({ type: "cmd", cmd }); setSentCmd({ cmd, at: ++cmdSeq.current }); }} sent={sentCmd} />}
        <div className="absolute left-4 right-4 top-[max(16px,env(safe-area-inset-top))] flex items-center gap-2">
          {conn === "live" ? <span className="flex items-center gap-1.5 rounded-lg bg-live px-2 py-1 text-xs font-semibold text-white"><span className="size-1.5 rounded-full bg-white" />LIVE</span> : <span className="rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">STANDBY</span>}
          <span className="flex items-center gap-1 rounded-lg bg-panel/80 px-2 py-1 text-xs tabular"><Users className="size-3.5" />{audience}</span>
          <span className="ml-auto flex items-center gap-1 rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">{conn === "live" ? <Wifi className="size-3.5 text-mint" /> : <WifiOff className="size-3.5" />}</span>
        </div>
      </div>
      <motion.aside initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="border-t border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:flex md:w-[380px] md:flex-col md:border-l md:border-t-0">
        <div className="flex items-center justify-between"><span className="text-xs uppercase tracking-wider text-muted">Public stream</span><TestnetBadge /></div>
        <div className="mt-1 line-clamp-2 text-sm">{maskProfanity(stream.description)}</div>
        <div className="mt-4 grid grid-cols-2 gap-4">
          <div><div className="text-[11px] uppercase tracking-wider text-muted">Spent</div><div className="mt-1 text-3xl font-semibold"><Counter value={spent} /></div><div className="text-xs text-dim">MON · {seconds}s</div></div>
          <div><div className="text-[11px] uppercase tracking-wider text-muted">Left</div><div className="mt-1 text-3xl font-semibold text-mint"><Counter value={deposit - spent} /></div><div className="text-xs text-dim">of {deposit.toFixed(4)} MON</div></div>
        </div>
        <div className="mt-4 h-[92px] shrink-0 overflow-hidden rounded-xl border border-line bg-ink/60 p-3 font-mono text-[11.5px]">
          {receipts.length === 0 && <div className="pt-5 text-center text-dim">Signed receipts start when video arrives</div>}
          <AnimatePresence initial={false}>
            {receipts.map((r, i) => (
              <motion.div key={r.seconds} layout initial={{ opacity: 0, y: -12 }} animate={{ opacity: 1 - i * 0.2, y: 0 }} className="flex gap-2 py-[2px]">
                <span className={i === 0 ? "text-mint" : "text-muted"}>✓</span><span className="w-9 text-muted">#{r.seconds}</span><span className="tabular">{(r.seconds * rate).toFixed(4)} MON</span><span className="ml-auto text-dim">{r.sig.slice(0, 8)}…</span>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <MonadPulse receipts={seconds} className="mt-3 hidden shrink-0 md:block" />
        <ChatList lines={chat} me={ticket.viewer} className="mt-3 hidden min-h-0 flex-1 md:flex" />
        <div className="mt-4"><ChatInput disabled={conn !== "live"} onSend={(text) => send({ type: "chat", text })} onTip={canTip ? sendTip : undefined} /></div>
        <Button variant="danger" size="lg" className="mt-3 w-full" onClick={leave}><LogOut className="size-4" />Leave Stream</Button>
        <p className="mt-2 text-center text-[11px] text-dim">The broadcaster settles your seconds on Monad when you leave.</p>
      </motion.aside>
    </div>
  );
}

function AwaitSettlement({ stream, ticket, seconds, full, onClosed }: { stream: Stream; ticket: Ticket; seconds: number; full?: boolean; onClosed: (t: Ticket) => void }) {
  const w = useWallet();
  const now = useNow(1000) / 1000;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const deadline = Math.min(ticket.joinedAt + ticket.maxSeconds + CH_SETTLE_WINDOW, stream.endedAt ? stream.endedAt + CH_SETTLE_WINDOW : Infinity);
  const canReclaim = now > deadline;
  async function reclaim() {
    setBusy(true);
    setErr(undefined);
    try {
      await w.sendRaw({ to: CHANNELS_ADDRESS, data: encodeFunctionData({ abi: lensChannelsAbi, functionName: "reclaim", args: [ticket.id] }), value: 0n });
      onClosed(await fetchTicket(ticket.id));
    } catch (e) {
      setErr(errMsg(e));
      setBusy(false);
    }
  }
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
      <Loader2 className="size-8 animate-spin text-mint" />
      <div className="text-lg font-semibold">{full ? "The stream is full" : `Settling your ${seconds}s on Monad…`}</div>
      <p className="text-sm text-muted">{full ? "The broadcaster is refunding your whole deposit on-chain." : "The broadcaster submits your last signed receipt. Unused deposit comes back to you automatically."} This page updates when Monad confirms it.</p>
      {canReclaim ? (
        <Button variant="ghost" loading={busy} onClick={reclaim}>Reclaim full deposit</Button>
      ) : (
        <p className="text-xs text-dim">If they never settle, you can reclaim everything in {Math.max(0, Math.ceil((deadline - now) / 60))} min.</p>
      )}
      <ErrorNote>{err}</ErrorNote>
    </div>
  );
}

function ViewReceipt({ stream, ticket, onAgain }: { stream: Stream; ticket: Ticket; onAgain: () => void }) {
  const [tx, setTx] = useState<Hex | null>(null);
  useEffect(() => { settledTx(ticket).then(setTx).catch(() => {}); }, [ticket]);
  const row = (k: string, v: React.ReactNode, accent = false) => (
    <div className="flex justify-between py-2"><span className="text-muted">{k}</span><span className={`tabular ${accent ? "font-semibold text-mint" : ""}`}>{v}</span></div>
  );
  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pb-8 pt-16">
      <div className="text-xs uppercase tracking-wider text-muted">{ticket.paid === 0n && ticket.refunded === ticket.deposit ? "Fully refunded" : "Payment complete"}</div>
      <h1 className="mt-1 text-2xl font-semibold">{maskProfanity(stream.description)}</h1>
      <div className="mt-6 divide-y divide-line rounded-2xl border border-line bg-panel px-4 text-sm">
        {row("Watched", `${ticket.seconds}s`)}
        {row("Broadcaster earned", `${fmtMON(ticket.paid)} MON`, true)}
        {row("Platform fee", `${fmtMON(ticket.fee)} MON`)}
        {row("Refunded to you", `${fmtMON(ticket.refunded)} MON`)}
      </div>
      {tx && <a href={txUrl(tx)} target="_blank" rel="noreferrer" className="mt-4 flex items-center justify-between rounded-2xl border border-line bg-panel p-4 font-mono text-sm hover:text-mint">{short(tx, 10)}<ArrowUpRight className="size-4" /></a>}
      {stream.live && <Button className="mt-6 w-full" onClick={onAgain}><Eye className="size-4" />Watch again</Button>}
      <a href="/app" className="mt-3 text-center text-sm text-muted hover:text-fg">Back to map</a>
    </div>
  );
}
