"use client";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Hand, Loader2, Minus, Plus, RotateCw, Square, Wifi, WifiOff } from "lucide-react";
import type { DataConnection, MediaConnection } from "peerjs";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatEther, isAddress, type Address, type Hex } from "viem";
import { asMsg, CMD_LABEL, createPeer, providerPeerId, requesterPeerId, type Cmd, type Msg } from "@/lib/rtc";
import { hasSessionKey, isNonce, loadReceipt, newNonce, providerBindingMessage, providerChallengeMessage, saveReceipt, signedBy, signReceipt, signRequesterChallenge, signStart } from "@/lib/session-key";
import type { Task } from "@/lib/tasks";
import { errMsg, useWallet } from "@/lib/wallet";
import { Button, Counter, ErrorNote, TestnetBadge } from "./ui";

type Conn = "waiting" | "connecting" | "live" | "stalled" | "ended";

/** Frames the requester's browser actually decoded, from WebRTC stats (fallback where requestVideoFrameCallback is missing). */
async function decodedFrames(call: MediaConnection | null): Promise<number | null> {
  const pc = call?.peerConnection;
  if (!pc) return null;
  try {
    let n: number | null = null;
    (await pc.getStats()).forEach((r) => {
      if (r.type === "inbound-rtp" && r.kind === "video" && typeof r.framesDecoded === "number") n = r.framesDecoded;
    });
    return n;
  } catch {
    return null;
  }
}

/** Requester side: receives video, meters seconds of actually-arriving frames, signs a receipt per second. */
export function LiveViewer({ task, onSettled }: { task: Task; onSettled: (hash?: Hex) => void }) {
  const w = useWallet();
  const videoRef = useRef<HTMLVideoElement>(null);
  const dataRef = useRef<DataConnection | null>(null);
  const callRef = useRef<MediaConnection | null>(null);
  /** The data connection that completed the handshake (proved to be this task's on-chain provider). */
  const verifiedRef = useRef<DataConnection | null>(null);
  const presented = useRef(0); // frames painted on screen (requestVideoFrameCallback)
  const lastFrames = useRef(-1);
  const startSent = useRef<DataConnection | null>(null);
  const ticking = useRef(false);
  const [seconds, setSeconds] = useState(() => loadReceipt(task.id)?.seconds ?? 0);
  const secondsRef = useRef(seconds);
  const endedRef = useRef(false);
  const [conn, setConn] = useState<Conn>("waiting");
  const [settling, setSettling] = useState(false);
  const [err, setErr] = useState<string>();
  const [receipts, setReceipts] = useState<{ seconds: number; sig: Hex }[]>([]);
  const [sentCmd, setSentCmd] = useState<{ cmd: Cmd; at: number } | null>(null);
  const keyOk = hasSessionKey(task.sessionKey);
  useEffect(() => {
    if (!sentCmd) return;
    const t = setTimeout(() => setSentCmd(null), 1500);
    return () => clearTimeout(t);
  }, [sentCmd]);
  const cmdSeq = useRef(0);

  const rate = Number(formatEther(task.ratePerSecond));
  const budget = Number(formatEther(task.budget));
  const spent = seconds * rate;

  // Only the verified provider ever receives anything (receipts above all).
  const send = useCallback((m: Msg) => {
    const c = dataRef.current;
    if (c?.open && verifiedRef.current === c) c.send(m);
  }, []);
  const sendCmd = (cmd: Cmd) => { send({ type: "cmd", cmd }); setSentCmd({ cmd, at: ++cmdSeq.current }); };

  const settle = useCallback(async () => {
    if (endedRef.current) return;
    endedRef.current = true;
    setConn("ended");
    setSettling(true);
    setErr(undefined);
    const s = secondsRef.current;
    try {
      const sig = s > 0 ? await signReceipt(task.sessionKey, task.id, s) : "0x";
      // The provider finalizes with this receipt right away; our own call only records a claim
      // (the contract gives the provider CLAIM_WINDOW to answer so we can't under-report).
      send({ type: "end", by: "requester", seconds: s, sig });
      const hash = await w.write("settleSession", [task.id, s, sig]);
      localStorage.setItem(`lens.tx.settled.${task.id}`, hash);
      send({ type: "settled", hash });
      callRef.current?.close();
      onSettled(hash);
    } catch (e) {
      // The provider may have settled first (then our claim reverts): re-read the chain either way.
      onSettled();
      setErr(errMsg(e));
      endedRef.current = false;
      setSettling(false);
    }
  }, [task.id, task.sessionKey, w, onSettled, send]);

  // Peer setup + mutual authentication (peer ids are guessable, so the id alone proves nothing).
  useEffect(() => {
    if (!keyOk) return;
    let peer: Awaited<ReturnType<typeof createPeer>> | null = null;
    let closed = false;
    let pendingCall: MediaConnection | null = null;
    const expected = providerPeerId(task.id);

    const answer = (call: MediaConnection) => {
      callRef.current?.close();
      callRef.current = call;
      setConn("connecting");
      call.answer();
      call.on("stream", (stream) => {
        if (closed || callRef.current !== call) return;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
      call.on("close", () => { if (callRef.current === call) setConn((s) => (s === "ended" ? s : "stalled")); });
    };

    (async () => {
      const p = await createPeer(requesterPeerId(task.id));
      peer = p;
      if (closed) return p.destroy();
      p.on("connection", (c) => {
        if (c.peer !== expected) return c.close();
        if (dataRef.current && dataRef.current !== c) dataRef.current.close();
        dataRef.current = c;
        let eph: Address | null = null;
        let myNonce: string | null = null;
        c.on("data", async (raw) => {
          const m = asMsg(raw);
          if (!m || closed || dataRef.current !== c) return;
          if (verifiedRef.current !== c) {
            if (m.type === "hello" && m.role === "provider" && !eph && typeof m.eph === "string" && isAddress(m.eph) && isNonce(m.nonce)) {
              // The provider's wallet (as recorded on-chain at accept) must have bound this ephemeral key.
              if (!(await signedBy(providerBindingMessage(task.id, m.eph), m.binding, task.provider))) return c.close();
              eph = m.eph;
              myNonce = newNonce();
              c.send({ type: "auth", sig: await signRequesterChallenge(task.sessionKey, task.id, m.nonce), nonce: myNonce } satisfies Msg);
            } else if (m.type === "proof" && eph && myNonce) {
              if (!(await signedBy(providerChallengeMessage(task.id, myNonce), m.sig, eph))) return c.close();
              verifiedRef.current = c;
              if (pendingCall) { const pc = pendingCall; pendingCall = null; answer(pc); }
            }
            return;
          }
          if (m.type === "end" && m.by === "provider") setConn("ended");
        });
        c.on("close", () => {
          if (verifiedRef.current === c) verifiedRef.current = null;
          if (dataRef.current === c) setConn((s) => (s === "ended" ? s : "stalled"));
        });
      });
      p.on("call", (call) => {
        if (call.peer !== expected) return call.close();
        // Answer only once the data channel proved this is the on-chain provider.
        if (verifiedRef.current && verifiedRef.current === dataRef.current) answer(call);
        else { pendingCall?.close(); pendingCall = call; }
      });
      p.on("error", (e) => { if (e.type === "unavailable-id") setErr("This request is already open in another tab (or its channel id is taken)."); });
      p.on("disconnected", () => { if (!closed && !p.destroyed) p.reconnect(); });
    })();
    return () => {
      closed = true;
      pendingCall?.close();
      callRef.current?.close();
      dataRef.current?.close();
      verifiedRef.current = null;
      peer?.destroy();
    };
  }, [task.id, task.provider, task.sessionKey, keyOk]);

  // Count frames actually painted on screen. Doesn't fire for frozen video, a muted track or a hidden tab.
  useEffect(() => {
    const v = videoRef.current;
    if (!keyOk || !v || !("requestVideoFrameCallback" in v)) return;
    let h = 0;
    let alive = true;
    const cb = () => { presented.current++; if (alive) h = v.requestVideoFrameCallback(cb); };
    h = v.requestVideoFrameCallback(cb);
    return () => { alive = false; v.cancelVideoFrameCallback(h); };
  }, [keyOk]);

  // Metering: one second is billed only if new video frames arrived (and were shown) during it.
  useEffect(() => {
    const t = setInterval(async () => {
      if (endedRef.current || ticking.current) return;
      ticking.current = true;
      try {
        const v = videoRef.current;
        const c = dataRef.current;
        const track = v?.srcObject instanceof MediaStream ? v.srcObject.getVideoTracks()[0] : undefined;
        const frames = v && "requestVideoFrameCallback" in v ? presented.current : await decodedFrames(callRef.current);
        const advancing =
          !!v && !!track && track.readyState === "live" && !track.muted && v.readyState >= 2 && !v.paused && v.videoWidth > 0 &&
          document.visibilityState === "visible" && frames !== null && lastFrames.current >= 0 && frames > lastFrames.current;
        lastFrames.current = frames ?? -1;
        if (!advancing || !c?.open || verifiedRef.current !== c) {
          setConn((s) => (s === "live" ? "stalled" : s));
          return;
        }
        setConn("live");
        const next = secondsRef.current + 1;
        if (next > task.maxDuration) return void settle();
        const sig = await signReceipt(task.sessionKey, task.id, next);
        if (endedRef.current) return; // settle started while signing: it uses secondsRef, keep them in step
        secondsRef.current = next;
        setSeconds(next);
        saveReceipt(task.id, { seconds: next, sig });
        if (startSent.current !== c && task.status === "Accepted") {
          startSent.current = c;
          send({ type: "start", sig: await signStart(task.sessionKey, task.id) });
        }
        send({ type: "receipt", seconds: next, sig });
        setReceipts((r) => [{ seconds: next, sig }, ...r].slice(0, 5));
        if (next === task.maxDuration) void settle();
      } finally {
        ticking.current = false;
      }
    }, 1000);
    return () => clearInterval(t);
  }, [task.id, task.sessionKey, task.maxDuration, task.status, settle, send]);

  if (!keyOk)
    return <div className="p-6"><ErrorNote>The session key for this request is not in this browser. Open it on the device that created it.</ErrorNote></div>;

  const pct = Math.min(100, (seconds / task.maxDuration) * 100);
  const mm = (s: number) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  return (
    <div className="flex h-dvh flex-col bg-ink md:flex-row">
      <div className="relative flex-1 bg-black">
        <video ref={videoRef} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-contain" />
        {conn !== "live" && conn !== "ended" && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-muted">
            {conn === "stalled" ? <WifiOff className="size-6 text-warn" /> : <Loader2 className="size-6 animate-spin text-mint" />}
            <div className="text-sm">{conn === "waiting" ? "Waiting for the provider's camera…" : conn === "connecting" ? "Connecting video…" : "Connection interrupted — billing paused"}</div>
          </div>
        )}
        {conn === "live" && <DirectionPad onCmd={sendCmd} sent={sentCmd} />}
        <div className="absolute left-4 right-4 top-[max(16px,env(safe-area-inset-top))] flex items-center gap-2">
          {conn === "live" ? (
            <span className="flex items-center gap-1.5 rounded-lg bg-live px-2 py-1 text-xs font-semibold text-white"><span className="size-1.5 rounded-full bg-white" />LIVE</span>
          ) : (
            <span className="rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">{conn === "ended" ? "ENDED" : "STANDBY"}</span>
          )}
          <span className="rounded-lg bg-panel/80 px-2 py-1 font-mono text-xs tabular">{mm(seconds)} / {mm(task.maxDuration)}</span>
          <span className="ml-auto flex items-center gap-1 rounded-lg bg-panel/80 px-2 py-1 text-xs text-muted">
            {conn === "live" ? <Wifi className="size-3.5 text-mint" /> : <WifiOff className="size-3.5" />}{conn === "live" ? "P2P" : "—"}
          </span>
        </div>
      </div>

      <motion.aside initial={{ y: 30, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="border-t border-line bg-panel p-5 pb-[max(20px,env(safe-area-inset-bottom))] md:w-[380px] md:border-l md:border-t-0">
        <div className="flex items-center justify-between">
          <span className="text-xs uppercase tracking-wider text-muted">You are watching</span>
          <TestnetBadge />
        </div>
        <div className="mt-1 line-clamp-2 text-sm">{task.description}</div>

        <div className="mt-5 grid grid-cols-2 gap-4">
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Spent</div>
            <div className="mt-1 text-3xl font-semibold"><Counter value={spent} /></div>
            <div className="text-xs text-dim">MON · estimate</div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-muted">Budget left</div>
            <div className="mt-1 text-3xl font-semibold text-mint"><Counter value={budget - spent} /></div>
            <div className="text-xs text-dim">of {budget.toFixed(4)} MON</div>
          </div>
        </div>
        <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-panel-2">
          <motion.div className="h-full bg-mint" animate={{ width: `${100 - pct}%` }} transition={{ duration: 0.6 }} />
        </div>
        <div className="mt-2 flex justify-between text-xs text-muted tabular">
          <span>{rate} MON / sec</span>
          <span>{seconds}s signed receipts</span>
        </div>

        <div className="mt-4 rounded-xl border border-line bg-ink/60 p-3">
          <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-wider text-muted">
            <span>Payment stream</span>
            <span className="normal-case tracking-normal text-dim">off-chain · signed every second</span>
          </div>
          <div className="h-[118px] overflow-hidden font-mono text-[11.5px]">
            {receipts.length === 0 && <div className="pt-8 text-center text-dim">Receipts start when video arrives</div>}
            <AnimatePresence initial={false}>
              {receipts.map((r, i) => (
                <motion.div key={r.seconds} layout initial={{ opacity: 0, y: -14 }} animate={{ opacity: 1 - i * 0.17, y: 0 }} exit={{ opacity: 0 }} className="flex items-center gap-2 py-[3px]">
                  <span className={i === 0 ? "text-mint" : "text-muted"}>✓</span>
                  <span className="w-9 text-muted">#{r.seconds}</span>
                  <span className="tabular">{(r.seconds * rate).toFixed(4)} MON</span>
                  <span className="ml-auto text-dim">{r.sig.slice(0, 8)}…{r.sig.slice(-4)}</span>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </div>

        <div className="mt-4"><ErrorNote>{err}</ErrorNote></div>
        <Button variant="danger" size="lg" className="mt-4 w-full" loading={settling} onClick={settle}>
          {!settling && <Square className="size-4 fill-current" />}
          {settling ? "Settling on Monad…" : "End Session & Settle"}
        </Button>
        <p className="mt-2 text-center text-[11px] text-dim">Billing stops automatically if video stops arriving.</p>
      </motion.aside>
    </div>
  );
}

const PAD: { cmd: Cmd; icon: typeof ArrowUp; area: string }[] = [
  { cmd: "up", icon: ArrowUp, area: "col-start-2" },
  { cmd: "left", icon: ArrowLeft, area: "col-start-1 row-start-2" },
  { cmd: "hold", icon: Hand, area: "col-start-2 row-start-2" },
  { cmd: "right", icon: ArrowRight, area: "col-start-3 row-start-2" },
  { cmd: "down", icon: ArrowDown, area: "col-start-2 row-start-3" },
];

/** "Human drone": the viewer steers the provider in real time over the data channel. */
export function DirectionPad({ onCmd, sent }: { onCmd: (c: Cmd) => void; sent: { cmd: Cmd; at: number } | null }) {
  return (
    <div className="absolute bottom-4 right-4 flex flex-col items-end gap-2">
      <AnimatePresence>
        {sent && (
          <motion.div key={sent.at} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} className="rounded-lg bg-mint px-2.5 py-1 text-xs font-medium text-ink">
            Sent: {CMD_LABEL[sent.cmd]}
          </motion.div>
        )}
      </AnimatePresence>
      <div className="flex items-end gap-2">
        <div className="flex flex-col gap-1.5">
          <PadBtn onClick={() => onCmd("closer")} label="Get closer"><Plus className="size-4" /></PadBtn>
          <PadBtn onClick={() => onCmd("back")} label="Step back"><Minus className="size-4" /></PadBtn>
          <PadBtn onClick={() => onCmd("pan")} label="Pan around"><RotateCw className="size-4" /></PadBtn>
        </div>
        <div className="grid grid-cols-3 grid-rows-3 gap-1.5">
          {PAD.map(({ cmd, icon: Icon, area }) => (
            <PadBtn key={cmd} onClick={() => onCmd(cmd)} label={CMD_LABEL[cmd]} className={area}><Icon className="size-4" /></PadBtn>
          ))}
        </div>
      </div>
    </div>
  );
}

function PadBtn({ children, onClick, label, className = "" }: { children: React.ReactNode; onClick: () => void; label: string; className?: string }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className={`flex size-11 items-center justify-center rounded-xl border border-white/10 bg-black/55 text-white backdrop-blur-md transition hover:bg-black/75 active:scale-90 active:bg-mint active:text-ink ${className}`}>
      {children}
    </button>
  );
}
